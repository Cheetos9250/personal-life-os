// Money OS switch (src/moneyos.js, money-os docs/plan.md steps 5–7). Fake data and a fake Money OS service only.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { moneyOn, remoteMoneySource } from "../src/moneyos.js";
import { overview } from "../src/gemini.js";
import { dueReminders, bkkClock } from "../src/telegram.js";

const ME = "me@example.com", SVC = "m".repeat(40), TG = "123456789:" + "A".repeat(35), CHAT = 4242;
const J = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const SUMMARY = {
  today: { date: today, spend_thb: 123, spend_count: 2, money_now_thb: 4567,
    bills_due: [{ id: "bill_m1", name: "Music", amount_thb: 59, next_due: today, days_left: 0, state: "due_soon" }] },
  week: { from: today, to: today, spend_thb: 800, spend_prev_thb: 700, income_thb: 1000, top_categories: [{ category: "Food", thb: 500 }],
    bills_paid: 1, bills_paid_thb: 59, bills_next7: [{ name: "Music", amount_thb: 59, next_due: today, state: "due_soon" }], subscriptions_monthly_thb: 59 },
};

/** A small stand-in for the Money OS Worker behind the service binding. */
function fakeMoney({ down = false } = {}) {
  const txns = new Map(), calls = [];
  const fetch = async (req) => {
    const u = new URL(req.url), m = req.method, p = u.pathname;
    calls.push(`${m} ${p}`);
    if (down) throw new TypeError("network down");
    if (req.headers.get("x-money-service") !== `Bearer ${SVC}`) return J({ error: "unauthorized" }, 401);
    const body = m === "GET" ? {} : await req.json().catch(() => ({}));
    const live = () => [...txns.values()].filter((t) => !t.deleted_at);
    if (p === "/api/transactions" && m === "POST") {
      if (body.reference && live().some((t) => t.reference === body.reference)) return J({ error: "duplicate_slip", message: "This slip was already saved." }, 409);
      const id = `txn_fake${txns.size + 1}`, row = { id, direction: body.direction || "expense", amount_satang: Math.round(Number(body.amount) * 100), category: body.category || "Other",
        description: body.description || null, occurred_at: body.occurred_at || today, reference: body.reference || null, source_capture_id: body.source_capture_id || null,
        created_by: body.created_by || (body.source === "slip" ? "ai_confirmed" : "user"), created_at: new Date().toISOString(), deleted_at: null };
      txns.set(id, row);
      return J({ ...row, amount_thb: row.amount_satang / 100 }, 201);
    }
    if (p === "/api/transactions/check-duplicate" && m === "POST") {
      const r = body.reference && live().find((t) => t.reference === body.reference);
      return J({ duplicate: r ? { id: r.id, certain: true } : null });
    }
    const one = p.match(/^\/api\/transactions\/(txn_\w+)(\/undo)?$/);
    if (one) {
      const t = txns.get(one[1]);
      if (!t || t.deleted_at) return J({ error: "not_found" }, 404);
      if (one[2] && m === "POST") { t.deleted_at = new Date().toISOString(); return J({ record_id: t.id, status: "undone" }); }
      if (m === "GET") return J(t);
    }
    if (p === "/api/summary") return J(SUMMARY);
    if (p === "/api/categories") return J({ categories: ["Food", "Books", "Other"] });
    if (p === "/api/accounts" && m === "GET") return J({ accounts: [{ id: "acc_1", name: "Cash" }] });
    if (p === "/api/slips/read" && m === "POST") return J({ is_slip: true, amount: 250, direction: "expense", category: "Food", description: "Shop", reference: "SLIP1", occurred_at: today });
    if (p === "/api/overview") return J({ money: { month: u.searchParams.get("month"), spent: 321, received: 1000, left: 679, by: [["Food", 321]] },
      transactions: [{ occurred_at: today, direction: "expense", amount_satang: 32100, category: "Food", description: "groceries", reference: null, amount: 321 }],
      balances: [{ name: "Cash", kind: "cash", balance_satang: 456700, observed_at: `${today}T00:00:00Z` }],
      bills: [{ id: "bill_m1", name: "Music", amount_thb: 59, cycle: "monthly", next_due: today, state: "due_soon", monthly_thb: 59, active: true, category: "Bills" }] });
    return J({ error: "not_found" }, 404);
  };
  return { fetch, txns, calls };
}
const envOn = (db, money = fakeMoney(), extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules",
  MONEY_OS: "on", MONEY: money, MONEY_SERVICE_TOKEN: SVC, MONEY_OS_URL: "https://money.example.workers.dev", ...extra });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) },
    body: body ? JSON.stringify(body) : undefined }), e, url, {});
  return { status: res.status, body: await res.json() };
}
let n = 0;
const capture = (e, text) => call(e, "POST", "/api/captures", { text, idempotency_key: `mk-${++n}-xxxxxxxx`, client_time: new Date().toISOString() });
const lifeTxns = (db) => db.raw.prepare("SELECT COUNT(*) AS n FROM transactions").get().n;

test("switch: off unless MONEY_OS=on, the binding and a valid token are all there", () => {
  const m = fakeMoney();
  assert.equal(moneyOn({}), false);
  assert.equal(moneyOn({ MONEY_OS: "on", MONEY: m }), false);
  assert.equal(moneyOn({ MONEY_OS: "on", MONEY: m, MONEY_SERVICE_TOKEN: "short" }), false);
  assert.equal(moneyOn({ MONEY_OS: "off", MONEY: m, MONEY_SERVICE_TOKEN: SVC }), false);
  assert.equal(moneyOn({ MONEY_OS: "on", MONEY: m, MONEY_SERVICE_TOKEN: SVC }), true);
});

test("on: a money note is saved in Money OS (not Life OS) with its capture id, and Undo deletes it there", async () => {
  const db = makeD1(), money = fakeMoney(), e = envOn(db, money);
  const r = await capture(e, "กินข้าว 65");
  const it = r.body.items.find((i) => i.type === "transaction");
  assert.equal(it.status, "saved");
  assert.equal(lifeTxns(db), 0);
  const row = money.txns.get(it.record_id);
  assert.equal(row.amount_satang, 6500); assert.equal(row.created_by, "ai_auto"); assert.equal(row.source_capture_id, r.body.capture_id);
  const u = await call(e, "POST", "/api/undo", { record_id: it.record_id });
  assert.equal(u.status, 200);
  assert.ok(money.txns.get(it.record_id).deleted_at);
  assert.ok(money.calls.includes("GET /api/categories"), "notes use the Money OS category list");
});

test("on: if Money OS is down the note is not lost silently: the item fails, nothing is written to Life OS money tables", async () => {
  const db = makeD1(), e = envOn(db, fakeMoney({ down: true }));
  const r = await capture(e, "กินข้าว 65");
  assert.equal(r.status, 200);
  assert.notEqual(r.body.items.find((i) => i.type === "transaction")?.status, "saved");
  assert.equal(lifeTxns(db), 0);
});

test("on: old money API answers 410 with the Money OS link; tasks still work", async () => {
  const db = makeD1(), e = envOn(db);
  for (const [m, path, body] of [["GET", "/api/transactions"], ["POST", "/api/transactions", { amount: 5 }], ["GET", "/api/accounts"],
    ["GET", "/api/bills"], ["POST", "/api/slips/read", { image: "x" }], ["DELETE", "/api/records/txn_abc", { confirm: true }]]) {
    const r = await call(e, m, path, body);
    assert.equal(r.status, 410, `${m} ${path}`);
    assert.equal(r.body.url, "https://money.example.workers.dev");
  }
  assert.equal((await call(e, "POST", "/api/tasks", { title: "Read" })).status, 201);
  assert.equal(lifeTxns(db), 0);
});

test("on: Today, summary, reminders and the digest read money from Money OS; down → unavailable, not broken", async () => {
  const db = makeD1(), e = envOn(db);
  const t = await call(e, "GET", "/api/today");
  assert.equal(t.status, 200); assert.equal(t.body.spend_today_thb, 123); assert.deepEqual(t.body.money_os, { url: "https://money.example.workers.dev", unavailable: false });
  const s = (await call(e, "GET", "/api/summary")).body;
  assert.equal(s.today.money_now_thb, 4567); assert.equal(s.week.spend_thb, 800); assert.equal(s.week.subscriptions_monthly_thb, 59);
  assert.deepEqual(s.today.bills_due.map((b) => b.id), ["bill_m1"]);
  assert.deepEqual(s.today.money_os, { url: "https://money.example.workers.dev" });
  const rem = await dueReminders(e, db, ME, bkkClock());
  assert.ok(rem.some((x) => x.key === `bill:bill_m1:${today}:today`), "same reminder key as before the move, so no repeat");
  const d = await call(e, "GET", "/api/digest?kind=evening");
  assert.equal(d.status, 200);

  const down = envOn(db, fakeMoney({ down: true }));
  const t2 = await call(down, "GET", "/api/today");
  assert.equal(t2.status, 200); assert.equal(t2.body.spend_today_thb, null); assert.equal(t2.body.money_os.unavailable, true);
  const s2 = (await call(down, "GET", "/api/summary")).body;
  assert.equal(s2.today.money_unavailable, true); assert.equal(s2.today.spend_thb, null); assert.deepEqual(s2.today.bills_due, []);
  const d2 = await call(down, "GET", "/api/digest?kind=evening");
  assert.equal(d2.status, 200); assert.match(d2.body.text, /couldn't read Money OS/);
});

test("on: Gemini overview takes money from Money OS", async () => {
  const db = makeD1(), e = envOn(db);
  const hidden = await overview(db, ME, Date.now(), remoteMoneySource(e));
  assert.doesNotMatch(hidden, /4,567/, "balances stay private by default, from Money OS too");
  const md = await overview(db, ME, Date.now(), remoteMoneySource(e), true);
  assert.match(md, /Spent ฿321 · Received ฿1,000/);
  assert.match(md, /groceries/);
  assert.match(md, /Cash \(cash\): ฿4,567/);
  assert.match(md, /Music/);
  const down = await overview(db, ME, Date.now(), remoteMoneySource(envOn(db, fakeMoney({ down: true }))));
  assert.match(down, /Money OS is not answering right now/);
});

// ---- Telegram bot, end to end through the webhook ----
let uid = 5000;
function tgApi() {
  const calls = [];
  const f = async (url, init) => {
    const u = String(url);
    if (u.includes("/file/bot")) return new Response(new Uint8Array([255, 216, 255, 0]), { status: 200 });
    const method = u.split("/").pop(); calls.push({ method, body: init?.body ? JSON.parse(init.body) : {} });
    if (method === "getFile") return new Response(JSON.stringify({ ok: true, result: { file_path: "photos/x.jpg", file_size: 4 } }));
    return new Response(JSON.stringify({ ok: true, result: {} }));
  };
  f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text); return f;
}
async function post(env, update, f) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(env), "content-type": "application/json" }, body: JSON.stringify(update) });
  const realFetch = globalThis.fetch; globalThis.fetch = f;
  try { return await worker.fetch(req, env, { waitUntil() {} }); } finally { globalThis.fetch = realFetch; }
}
const msg = (extra) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, ...extra } });

test("on: bot slips, duplicate slips, balance accounts and /money all go to Money OS", async () => {
  const db = makeD1(), money = fakeMoney(), e = envOn(db, money, { TELEGRAM_BOT_TOKEN: TG });
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
  const f = tgApi();
  await post(e, msg({ photo: [{ file_id: "p1" }] }), f);
  await post(e, msg({ photo: [{ file_id: "p2" }] }), f);
  const sent = f.sent();
  assert.match(sent[0], /Saved: Expense ฿250/);
  assert.match(sent[1], /already saved/);
  assert.equal(money.txns.size, 1); assert.equal(lifeTxns(db), 0);
  await post(e, msg({ text: "/money" }), f);
  assert.match(f.sent().at(-1), /Money now ฿4,567.*\nSpent today ฿123 · last 7 days ฿800/s);
  await post(e, msg({ text: "balance 100" }), f);
  assert.ok(money.calls.includes("GET /api/accounts"));

  const down = envOn(db, fakeMoney({ down: true }), { TELEGRAM_BOT_TOKEN: TG });
  await post(down, msg({ text: "/money" }), f);
  assert.match(f.sent().at(-1), /Money OS isn't answering/);
});
