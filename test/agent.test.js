import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { makeD1 } from "./d1shim.js";
import { chatKey, recall, remember, fixArgs, moneyTotals, capTool, NOT_A_QUESTION } from "../src/agent.js";

const email = "test@example.com", day = "2027-01-01";
const tool = (name, args = {}) => ({ name, arguments: args });
const question = tool("get_transactions");
async function bot({ failOn, route = [question], answer = "No entries today.", limit, failSend = false } = {}) {
  const db = makeD1({ failOn }), calls = [], sent = [];
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(email, "42", day).run();
  const env = { DB: db, AUTH_MODE: "dev", DEV_EMAIL: email, TELEGRAM_BOT_TOKEN: "123456789:" + "A".repeat(35), DAILY_CAPTURE_LIMIT: limit,
    AI: { async run(model, input) {
      calls.push(input);
      if (input.tools) {
        if (route instanceof Error) throw route;
        return { tool_calls: route };
      }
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
  assert.match(calls[1].messages[1].content, /<data>[\s\S]*Spent today .*฿0/);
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
  await send("lunch 65");
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM captures").get().n, 1);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM transactions").get().n, 1);
  assert.match(sent[0].reply_markup.inline_keyboard[0][0].callback_data, /^u:/);
  const extraction = calls.find((c) => c.response_format);
  assert.equal(extraction.messages[1].content, "lunch 65");
  assert.doesNotMatch(JSON.stringify(extraction), /prior question|prior answer/);
  if (!options.failOn) assert.equal((await recall(db, email, "42:0")).at(-1).content, sent[0].text);
});

test("failed delivery follows the existing error path without saving or remembering the question", async () => {
  const { db, send, sent } = await bot({ failSend: true });
  await send("Today?");
  assert.match(sent[1].text, /Something went wrong/);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM captures").get().n, 0);
  assert.deepEqual(await recall(db, email, "42:0"), []);
});

test("history keeps the explicit year, user settings filter entries and only two distinct tools run", async () => {
  const route = [tool("get_transactions", { month: "2023-11", category: "books" }), question, tool("get_tasks"), tool("get_plan")];
  const { db, calls, send } = await bot({ route });
  await db.prepare("INSERT INTO settings (user_email,json,updated_at) VALUES (?,?,?)").bind(email, '{"categories":["Books"]}', day).run();
  for (const category of ["Books", "Food"]) {
    await db.prepare("INSERT INTO transactions (id,user_email,direction,amount_satang,category,description,occurred_at,created_by,created_at,updated_at) VALUES (?,?,'expense',100,?,?,'2023-11-01','user',?,?)")
      .bind(category, email, category, "entry-" + category, day, day).run();
  }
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
  assert.deepEqual(fix("2569-11"), { month: "2026-11" });
  assert.deepEqual(fix("2027-02"), { month: "2026-02" });
  assert.deepEqual(fix("2026-13"), {});
  assert.deepEqual(fixArgs("get_transactions", { category: "books" }, "", day, ["Books"]), { category: "Books" });
  assert.deepEqual(fixArgs("get_clips", { q: "x".repeat(120), status: "bad", limit: 1 }, "", day), { q: "x".repeat(100), limit: 30 });
  assert.deepEqual(fixArgs("get_plan", { q: "test" }, "", day), {});
});

test("totals use the seven inclusive days across New Year and the requested month", async () => {
  const months = [];
  const ms = {
    money: async (month) => ({ spent: 9, received: 12, by: [["Food", 9]] }),
    transactions: async ({ month, limit }) => {
      months.push(month);
      assert.equal(limit, 500);
      return (month === "2027-01" ? [[day, 1], ["2027-01-02", 100]] : [["2026-12-31", 2], ["2026-12-26", 3], ["2026-12-25", 4]])
        .map(([occurred_at, amount]) => ({ occurred_at, amount, direction: "expense" }));
    },
  };
  const totals = await moneyTotals(ms, day, "2026-12");
  assert.deepEqual(months, ["2027-01", "2026-12"]);
  assert.match(totals, /today .*฿1\nSpent yesterday .*฿2\nSpent last 7 days .*฿6\n2026-12: Spent ฿9, received ฿12\n2026-12 spent on Food: ฿9/);
  assert.equal(await moneyTotals({ money: async () => ({ unavailable: true }) }, day), "Money data is not available right now.");
});

test("large inbox leaves room for bills and check-ins", () => {
  const result = capTool("## Inbox\n" + "long note\n".repeat(4000) + "## Bills\nDue\n## Check-ins\nToday");
  assert.match(result, /\(more not shown\)\n## Bills\nDue\n## Check-ins\nToday$/);
  assert.ok(result.length < 2600);
  assert.ok(capTool(result.repeat(10)).length <= 12000);
});

test("daily limit counts questions and captures, then delegates to captures", async () => {
  const { db, calls, send } = await bot({ limit: 2 });
  await send("Today?");
  await db.prepare("INSERT INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, "ask:old", "2000-01-01").run();
  await send("Again?");
  await send("lunch 65");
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
