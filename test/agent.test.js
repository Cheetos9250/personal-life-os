import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { makeD1 } from "./d1shim.js";
import { chatKey, recall, remember, fixArgs, mayBeNote, moneyTotals, capTool, MONEY_DOWN, MONEY_OFF, NOT_A_QUESTION } from "../src/agent.js";

const email = "test@example.com", day = "2027-01-01";
const tool = (name, args = {}) => ({ name, arguments: args });
const question = tool("get_transactions");
const SVC = "m".repeat(40);
/** Money OS stand-in. `down` = paths that fail. Entries: [day, amount, category, description]. */
function fakeMoney({ down = [], broken, entries = [] } = {}) {
  return { async fetch(req) {
    const u = new URL(req.url), q = u.searchParams, day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    if (broken && u.search.includes(broken)) return new Response("{bad");
    if (down.some((d) => (u.pathname + u.search).includes(d))) throw new TypeError("network down");
    if (u.pathname === "/api/categories") return Response.json({ categories: ["Books", "Food"] });
    if (u.pathname === "/api/summary") return Response.json({ today: { date: day, spend_thb: 12.5 }, week: { from: day, to: day, spend_thb: 1234.5 } });
    const rows = entries.filter(([d, , c]) => d.startsWith(q.get("transactions_month") || "") && (!q.get("category") || c === q.get("category")));
    return Response.json({ money: { month: q.get("month"), spent: 9, received: 0, left: -9, by: [["Books", 9]] }, balances: [], bills: [],
      transactions: rows.map(([occurred_at, amount, category, description]) => ({ occurred_at, amount, category, description, direction: "expense" })) });
  } };
}
async function bot({ failOn, route = [question], answer = "No entries today.", limit, failSend = false, money = {}, item } = {}) {
  const db = makeD1({ failOn }), calls = [], sent = [];
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(email, "42", day).run();
  const env = { DB: db, AUTH_MODE: "dev", DEV_EMAIL: email, TELEGRAM_BOT_TOKEN: "123456789:" + "A".repeat(35), DAILY_CAPTURE_LIMIT: limit,
    ...(money ? { MONEY_OS: "on", MONEY_SERVICE_TOKEN: SVC, MONEY: fakeMoney(money) } : {}),
    AI: { async run(model, input) {
      calls.push(input);
      if (input.tools) {
        if (route instanceof Error) throw route;
        return { tool_calls: route };
      }
      if (input.response_format && item) return { response: { items: [item] } };
      if (input.response_format && !input.messages[1].content.includes("65")) return { response: { items: [{ type: "task", confidence: 0.99, evidence_span: "call mom", data: { title: "call mom" } }] } };
      if (input.response_format) return { response: { items: [{ type: "transaction", confidence: 0.99, evidence_span: "lunch 65", data: { direction: "expense", amount: 65, category: "Food", description: "lunch" } }] } };
      return { response: answer };
    } } };
  const secret = await webhookSecret(env);
  let id = 0;
  async function send(text, extra = {}) {
    const body = JSON.stringify({ update_id: ++id, message: { message_id: id, chat: { id: 42, type: "private" }, text, ...extra } });
    const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body });
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (url.endsWith("/sendMessage")) {
        if (failSend && !sent.length) { sent.push(null); return Response.json({ ok: false }, { status: 500 }); }
        sent.push(JSON.parse(init.body));
      }
      return Response.json({ ok: true, result: {} });
    };
    try { assert.equal((await worker.fetch(req, env, { waitUntil() {} })).status, 200); }
    finally { globalThis.fetch = original; }
  }
  return { db, calls, sent, send };
}

test("question reads data, writes only memory and notify_log, follow-up gets both roles", async () => {
  const { db, calls, sent, send } = await bot();
  const tables = db.raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('chat_messages','notify_log','sqlite_sequence')").all();
  const snapshot = () => tables.map(({ name }) => db.raw.prepare(`SELECT * FROM "${name}"`).all());
  const before = snapshot();
  await send("How much today?");
  assert.deepEqual(snapshot(), before);
  assert.equal(sent[0].text, "No entries today.");
  assert.equal(calls[0].max_tokens, 256);
  assert.equal(calls[1].max_tokens, 600);
  assert.match(calls[1].messages[1].content, /<data>[\s\S]*Spent today .*฿12.5\n[\s\S]*last 7 days .*฿1,234.5\n/);
  assert.ok(db.raw.prepare("SELECT 1 FROM notify_log WHERE key='ask:1'").get());
  const history = [{ role: "user", content: "How much today?" }, { role: "assistant", content: sent[0].text }];
  assert.deepEqual(await recall(db, email, "42:0"), history);
  await send("And yesterday?");
  assert.deepEqual(calls[2].messages.slice(1, -1), history);
  assert.match(calls[3].messages[1].content, /<earlier_messages>\nuser: How much today\?\nassistant: No entries today\./);
});

for (const [label, options] of Object.entries({
  note: { route: [question, tool(NOT_A_QUESTION)] },
  error: { route: new Error("router") },
  unknown: { route: [question, tool("unknown")] },
  garbage: { route: [tool("get_transactions", "{bad")] },
  empty: { answer: "  " },
  memory: { failOn: /chat_messages/ },
})) test(`${label}: saves with Undo and sends only the new text to extraction`, async () => {
  const { db, calls, sent, send } = await bot(options);
  if (!options.failOn) await remember(db, email, "42:0", "prior question", "prior answer");
  await send("call mom");
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM captures").get().n, 1);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM tasks").get().n, 1);
  assert.match(sent[0].reply_markup.inline_keyboard[0][0].callback_data, /^u:/);
  const extraction = calls.find((c) => c.response_format);
  assert.equal(extraction.messages[1].content, "call mom");
  assert.doesNotMatch(JSON.stringify(extraction), /prior question|prior answer/);
  if (!options.failOn) assert.equal((await recall(db, email, "42:0")).at(-1).content, sent[0].text);
});

test("an amount is saved without asking the router, even next to a question", async () => {
  const { db, calls, send } = await bot({ money: null });
  await send("lunch 65 and how much this month?");
  assert.ok(!calls.some((c) => c.tools));
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM transactions").get().n, 1);
  for (const note of ["???", "👍", "กาแฟ 45 แล้วเดือนนี้ใช้ไปเท่าไหร่แล้ว", "กาแฟ ๔๕", "จ่าย 2500", "พ.ย. 2026 จ่าย 300", "invoice 2000", "โอนให้แม่ห้าร้อย", "กาแฟสี่สิบห้าบาท", "market 2015", "ปี 1500", "paid membership fee for the year 2560 baht"]) assert.equal(mayBeNote(note), true, note);
  for (const q of ["เดือนนี้ใช้ไปเท่าไหร่", "พ.ย. 2026 ใช้ไปเท่าไร", "มี.ค. 2026 ใช้ไปเท่าไร", "พฤศจิกายน 2569 ใช้ไปเท่าไร", "ปี 2023 ล่ะ", "spending in Nov 2026?", "and in 2025?", "กุมภาพันธ์ใช้ไปเท่าไร", "งานไหนเรียบร้อยแล้วบ้าง"]) assert.equal(mayBeNote(q), false, q);
});

test("money questions are never answered from the old Life OS tables or a failed read", async () => {
  const off = await bot({ money: null });
  await off.send("How much today?");
  assert.equal(off.sent[0].text, MONEY_OFF);
  for (const money of [null, { down: ["/api/overview"] }]) {
    const old = await bot({ money, item: { type: "question", confidence: 0.99, evidence_span: "7 days", data: {} } });
    await old.send("How much in the last 7 days?");
    assert.match(old.calls.at(-1).messages[1].content, /"spending_this_month_by_category_thb":"Not available here/);
  }
  const life = await bot({ money: null, route: [tool("get_life")] });
  await life.send("How was my week?");
  assert.match(life.calls[1].messages[1].content, /Spending and bills are kept in Money OS[\s\S]*Money: not available/);
  for (const down of [["/api/"], ["/api/summary"], ["transactions_month"]]) {
    const b = await bot({ money: { down } });
    await b.send("How much today?");
    assert.equal(b.sent[0].text, MONEY_DOWN, down[0]);
    assert.equal(b.calls.length, 1);
  }
  const bad = await bot({ money: { broken: "transactions_month" } });
  await bad.send("How much today?");
  assert.equal(bad.sent[0].text, MONEY_DOWN);
  const plan = await bot({ money: { down: ["/api/overview"] }, route: [tool("get_plan")] });
  await plan.send("How did I sleep?");
  assert.match(plan.calls[1].messages[1].content, /bills below are missing, not zero/);
});

test("failed delivery follows the existing error path without saving or remembering the question", async () => {
  const { db, send, sent } = await bot({ failSend: true });
  await send("Today?");
  assert.match(sent[1].text, /Something went wrong/);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM captures").get().n, 0);
  assert.deepEqual(await recall(db, email, "42:0"), []);
});

test("a year the owner wrote earlier is kept, Money OS categories filter entries and only two distinct tools run", async () => {
  const route = [tool("get_transactions", { month: "2023-11", category: "books" }), question, tool("get_tasks"), tool("get_plan")];
  const { db, calls, send } = await bot({ route, money: { entries: [["2023-11-01", 1, "Books", "entry-Books"], ["2023-11-01", 1, "Food", "entry-Food"]] } });
  await remember(db, email, "42:0", "ปี 2023", "a".repeat(500));
  await send("And November?");
  assert.equal(calls[0].messages[2].content.length, 300);
  const prompt = calls[1].messages[1].content;
  assert.match(prompt, /2023-11: Spent/);
  assert.match(prompt, /entry-Books/);
  assert.doesNotMatch(prompt, /entry-Food/);
  assert.match(prompt, /## Open tasks/);
  assert.doesNotMatch(prompt, /## Quick Inbox|Spent today [\s\S]*Spent today/);
});

test("a year in Sophia's own reply does not stop the month fix", async () => {
  const { db, calls, send } = await bot({ route: [tool("get_transactions", { month: "2020-11" })] });
  await remember(db, email, "42:0", "How much today?", "On 2027-01-01 you spent ฿2,020. Since 2020-11 nothing.");
  await send("And last November?");
  assert.doesNotMatch(calls[1].messages[1].content, /2020-11: Spent/);
  assert.match(calls[1].messages[1].content, /20\d\d-11: Spent/);
});

test("memory keeps the newest 20 in order, per owner, chat and topic", async () => {
  const db = makeD1(), key = chatKey({ chat_id: 42 });
  assert.equal(key, "42:0");
  for (let i = 0; i < 12; i++) await remember(db, email, key, String(i), "a".repeat(600));
  const history = await recall(db, email, key);
  assert.equal(history.length, 20);
  assert.equal(history[0].content, "2");
  assert.equal(history.at(-1).content.length, 500);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM chat_messages").get().n, 20);
  for (const other of [chatKey({ chat_id: 43 }), chatKey({ chat_id: 42, message_thread_id: 7 })]) {
    assert.deepEqual(await recall(db, email, other), []);
    await remember(db, email, other, "other", "reply");
    assert.equal((await recall(db, email, other)).length, 2);
  }
  assert.deepEqual(await recall(db, "other@example.com", key), []);
  assert.deepEqual(await recall(db, email, key), history);
});

test("month, category and clip filters are constrained", () => {
  const fix = (month, text = "") => fixArgs("get_transactions", { month, category: "imaginary", limit: 1 }, text, day);
  assert.deepEqual(fix("2023-11"), { month: "2026-11" });
  assert.deepEqual(fix("2023-11", "ปี 2023"), { month: "2023-11" });
  assert.deepEqual(fix("2566-11", "พ.ย. 2566"), { month: "2023-11" });
  assert.deepEqual(fix("2023-11", "จ่าย 1500"), { month: "2026-11" });
  assert.deepEqual(fix("2569-11"), { month: "2026-11" });
  assert.deepEqual(fix("2025-11", "พ.ย. ปีก่อนโน้นใช้ไปเท่าไร"), { month: "2025-11" });
  assert.deepEqual(fix("2027-02"), { month: "2026-02" });
  assert.deepEqual(fix("2026-13"), {});
  assert.deepEqual(fixArgs("get_transactions", { category: "books" }, "", day, ["Books"]), { category: "Books" });
  assert.deepEqual(fixArgs("get_clips", { q: "x".repeat(120), status: "bad", limit: 1 }, "", day), { q: "x".repeat(100), limit: 30 });
  assert.deepEqual(fixArgs("get_plan", { q: "test" }, "", day), {});
});

test("totals come from Money OS; yesterday crosses New Year and skips moves between own accounts", async () => {
  const ms = {
    money: async () => ({ spent: 0.1 + 0.2, received: 12, by: [["Food", 9]] }),
    summary: async () => ({ today: { spend_thb: 1 }, week: { from: "2026-12-26", to: day, spend_thb: 6 } }),
    transactions: async ({ month }) => {
      assert.equal(month, "2026-12");
      return [["2026-12-31", 2, "Food"], ["2026-12-31", 500, "Own transfer"], ["2026-12-30", 3, "Food"]]
        .map(([occurred_at, amount, category]) => ({ occurred_at, amount, category, direction: "expense" }));
    },
  };
  const totals = await moneyTotals(ms, day, "2026-12");
  assert.match(totals, /today .*฿1\nSpent yesterday .*฿2\nSpent last 7 days \(2026-12-26 to 2027-01-01\): ฿6\n2026-12: Spent ฿0.3, received ฿12\n2026-12 spent on Food: ฿9/);
  assert.equal(await moneyTotals({ ...ms, money: async () => ({ unavailable: true }) }, day), null);
  assert.equal(await moneyTotals({ ...ms, summary: async () => ({ unavailable: true }) }, day), null);
});

test("large inbox leaves room for bills and check-ins", () => {
  const result = capTool("## Inbox\n" + "long note\n".repeat(4000) + "## Bills\nDue\n## Check-ins\nToday");
  assert.match(result, /\(more not shown\)\n## Bills\nDue\n## Check-ins\nToday$/);
  assert.ok(result.length < 2600);
  assert.ok(capTool(result.repeat(10)).length <= 12000);
  const list = "- entry\n".repeat(1000);
  assert.ok(capTool(list, 6000).length > 5900 && capTool(list, 6000).length <= 6000);
});

test("daily limit counts questions and captures, then delegates to captures", async () => {
  const { db, calls, send } = await bot({ limit: 2 });
  await send("Today?");
  await db.prepare("INSERT INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, "ask:old", "2000-01-01").run();
  await send("Again?");
  await send("call mom");
  assert.equal(calls.filter((c) => c.tools).length, 2);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM captures").get().n, 1);
  await send("Is there more?");
  assert.equal(calls.filter((c) => c.tools).length, 2);
});

test("commands and photos skip router and memory", async () => {
  const { db, calls, send } = await bot();
  await send("/start");
  await send("Photo?", { photo: [{ file_id: "photo" }] });
  assert.ok(!calls.some((c) => c.tools));
  assert.deepEqual(await recall(db, email, "42:0"), []);
});
