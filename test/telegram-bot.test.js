// Telegram bot receiving side: secret check, only the linked chat, auto-save with Undo, slips, no duplicates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { webhookSecret } from "../src/telegram-bot.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = 4242;
const mkEnv = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN, ...extra });
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
let uid = 1000;
function tgApi({ slip } = {}) {
  const calls = [];
  const f = async (url, init) => {
    const u = String(url);
    if (u.includes("/file/bot")) return new Response(new Uint8Array([255, 216, 255, 0]), { status: 200 });
    const method = u.split("/").pop(); const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ method, body });
    if (method === "getFile") return new Response(JSON.stringify({ ok: true, result: { file_path: "photos/x.jpg", file_size: 4 } }));
    return new Response(JSON.stringify({ ok: true, result: {} }));
  };
  f.calls = calls; f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body); return f;
}
async function post(env, update, { secret, fetchImpl } = {}) {
  const url = new URL("http://localhost/telegram/webhook");
  const s = secret === undefined ? await webhookSecret(env) : secret;
  const req = new Request(url, { method: "POST", headers: { "x-telegram-bot-api-secret-token": s, "content-type": "application/json" }, body: JSON.stringify(update) });
  const realFetch = globalThis.fetch; globalThis.fetch = fetchImpl;
  try { return await worker.fetch(req, env, { waitUntil() {} }); } finally { globalThis.fetch = realFetch; }
}
const msg = (text, chat = CHAT, extra = {}) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: chat, type: "private" }, text, ...extra } });

test("wrong or missing secret → 403, nothing happens", async () => {
  const db = makeD1(); await link(db); const f = tgApi();
  assert.equal((await post(mkEnv(db), msg("lunch 65"), { secret: "nope", fetchImpl: f })).status, 403);
  assert.equal((await post(mkEnv(db), msg("lunch 65"), { secret: "", fetchImpl: f })).status, 403);
  assert.equal(f.calls.length, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, 0);
});

test("another chat is ignored silently", async () => {
  const db = makeD1(); await link(db); const f = tgApi();
  const r = await post(mkEnv(db), msg("lunch 65", 999), { fetchImpl: f });
  assert.equal(r.status, 200); assert.equal(f.calls.length, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, 0);
});

test("\"lunch 65\" is saved right away with an Undo button; Undo removes it", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db), f = tgApi();
  await post(env, msg("lunch 65"), { fetchImpl: f });
  const sent = f.sent();
  assert.equal(sent.length, 1); assert.match(sent[0].text, /^✅ Saved: Expense ฿65/);
  const btn = sent[0].reply_markup.inline_keyboard[0][0]; assert.match(btn.callback_data, /^u:/);
  const row = await db.prepare("SELECT id,amount_satang,deleted_at FROM transactions").first();
  assert.equal(row.amount_satang, 6500); assert.equal(row.deleted_at, null);
  const g = tgApi();
  await post(env, { update_id: ++uid, callback_query: { id: "cb1", data: btn.callback_data, message: { message_id: 5, chat: { id: CHAT, type: "private" } } } }, { fetchImpl: g });
  assert.ok((await db.prepare("SELECT deleted_at FROM transactions WHERE id=?").bind(row.id).first()).deleted_at);
  assert.ok(g.calls.some((c) => c.method === "editMessageText" && /Undone/.test(c.body.text)));
});

test("the same Telegram update twice is handled once", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db), f = tgApi(), u = msg("coffee 45");
  await post(env, u, { fetchImpl: f }); await post(env, u, { fetchImpl: f });
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, 1);
  assert.equal(f.sent().length, 1);
});

test("/start shows help and saves nothing; empty extraction explains itself", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db), f = tgApi();
  await post(env, msg("/start"), { fetchImpl: f });
  assert.match(f.sent()[0].text, /lunch 65/);
  await post(env, msg("zzzz qqqq"), { fetchImpl: f });
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, 0);
  assert.ok(f.sent().length >= 2);
});

test("unclear items still wait for Save / Discard (task without details is proposed or saved by the app's own rules)", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db), f = tgApi();
  await post(env, msg("transfer 99999"), { fetchImpl: f });
  const m = f.sent()[0];
  assert.ok(m, "bot answered");
  const rows = (await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n;
  if (rows === 0) { // proposed: buttons must be Save / Discard of a pending item
    assert.match(JSON.stringify(m.reply_markup), /"c:/); assert.match(JSON.stringify(m.reply_markup), /"d:/);
    const pend = await db.prepare("SELECT id FROM capture_items WHERE status!='confirmed'").first();
    const g = tgApi();
    await post(env, { update_id: ++uid, callback_query: { id: "cb2", data: `c:${pend.id}`, message: { message_id: 6, chat: { id: CHAT, type: "private" } } } }, { fetchImpl: g });
    assert.ok(g.calls.some((c) => c.method === "editMessageText"));
  }
});

test("webhook secret is stable, derived from the token, and never equals the token", async () => {
  const a = await webhookSecret({ TELEGRAM_BOT_TOKEN: TOKEN }), b = await webhookSecret({ TELEGRAM_BOT_TOKEN: TOKEN }), c = await webhookSecret({ TELEGRAM_BOT_TOKEN: "987654321:" + "B".repeat(35) });
  assert.equal(a, b); assert.notEqual(a, c); assert.match(a, /^[0-9a-f]{48}$/); assert.ok(!a.includes("AAAA"));
});

test("settings API: enable and disable bot replies, status shows it", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db); const calls = [];
  const f = async (url, init) => { const m = String(url).split("/").pop(); calls.push({ m, b: init?.body ? JSON.parse(init.body) : {} }); return new Response(JSON.stringify({ ok: true, result: m === "getWebhookInfo" ? { url: "http://localhost/telegram/webhook" } : true })); };
  const call = async (method, path) => { const url = new URL(`http://localhost${path}`); const res = await handleApi(new Request(url, { method, headers: method !== "GET" ? { "x-requested-with": "plos" } : {} }), env, url, { fetch: f }); return res.json(); };
  assert.equal((await call("POST", "/api/telegram/webhook")).replies, true);
  const set = calls.find((c) => c.m === "setWebhook");
  assert.equal(set.b.url, "http://localhost/telegram/webhook"); assert.equal(set.b.secret_token, await webhookSecret(env));
  assert.deepEqual(set.b.allowed_updates, ["message", "callback_query"]);
  assert.equal((await call("GET", "/api/telegram")).replies, true);
  assert.equal((await call("DELETE", "/api/telegram/webhook")).replies, false);
});

test("wrangler sends /telegram/* to the Worker first (otherwise the static assets answer 405 and the bot never hears Telegram)", async () => {
  const { readFileSync } = await import("node:fs");
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const prod = toml.split("[env.staging]")[0];
  assert.match(prod, /run_worker_first = \[[^\]]*"\/telegram\/\*"/);
});

test("\"balance 56.61\" is proposed, never saved by itself; pressing the button records it (no accounts → creates Cash)", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db), f = tgApi();
  await post(env, msg("balance 56.61"), { fetchImpl: f });
  const m = f.sent()[0];
  assert.match(m.text, /Record ฿56\.61/); assert.match(JSON.stringify(m.reply_markup), /"n:5661"/);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM account_balance_snapshots").first()).n, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, 0);
  const press = (data, id) => post(env, { update_id: ++uid, callback_query: { id, data, message: { message_id: 7, chat: { id: CHAT, type: "private" } } } }, { fetchImpl: tgApi() });
  await press("n:5661", "cbA");
  const snap = await db.prepare("SELECT balance_satang, account_id FROM account_balance_snapshots").first();
  assert.equal(snap.balance_satang, 5661);
  assert.equal((await db.prepare("SELECT name FROM balance_accounts WHERE id=?").bind(snap.account_id).first()).name, "Cash");
  // with an account now: buttons name the account
  const g = tgApi(); await post(env, msg("balance 70"), { fetchImpl: g });
  assert.match(JSON.stringify(g.sent()[0].reply_markup), /✅ Cash/);
});

test("Money now: summary reports the last recorded total, null when none", async () => {
  const { buildSummary } = await import("../src/life.js");
  const db = makeD1();
  assert.equal((await buildSummary(db, ME)).today.money_now_thb, null);
  await db.prepare("INSERT INTO balance_accounts (id,user_email,name,kind,currency,created_at,updated_at) VALUES ('acc_aaaaaaaaaaaaaaaaaaaaaaaa',?,?,?,?,?,?)").bind(ME, "Cash", "cash", "THB", "x", "x").run();
  await db.prepare("INSERT INTO account_balance_snapshots (id,user_email,account_id,balance_satang,currency,observed_at,created_at,source,idempotency_key) VALUES ('bal_aaaaaaaaaaaaaaaaaaaaaaaa',?,?,?,?,?,?,?,?)").bind(ME, "acc_aaaaaaaaaaaaaaaaaaaaaaaa", 5661, "THB", "2030-01-01T00:00:00Z", "x", "manual", "k-12345678").run();
  assert.equal((await buildSummary(db, ME)).today.money_now_thb, 56.61);
});

test("/today, /week and /money answer from your data and write nothing", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db);
  const before = async () => [(await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, (await db.prepare("SELECT COUNT(*) AS n FROM captures").first()).n].join();
  const b0 = await before();
  const f = tgApi();
  await post(env, msg("/today"), { fetchImpl: f });
  await post(env, msg("/week"), { fetchImpl: f });
  await post(env, msg("/money"), { fetchImpl: f });
  const t = f.sent().map((m) => m.text);
  assert.match(t[0], /^(🌅 Morning plan|🌙 Evening review)\n- /);
  assert.match(t[1], /^📅 Week in review\n- /);
  assert.match(t[2], /No balance recorded yet/);
  assert.equal(await before(), b0);
  // with a balance and spending
  await post(env, msg("lunch 50"), { fetchImpl: tgApi() });
  await db.prepare("INSERT INTO balance_accounts (id,user_email,name,kind,currency,created_at,updated_at) VALUES ('acc_bbbbbbbbbbbbbbbbbbbbbbbb',?,?,?,?,?,?)").bind(ME, "Cash", "cash", "THB", "x", "x").run();
  await db.prepare("INSERT INTO account_balance_snapshots (id,user_email,account_id,balance_satang,currency,observed_at,created_at,source,idempotency_key) VALUES ('bal_bbbbbbbbbbbbbbbbbbbbbbbb',?,?,?,?,?,?,?,?)").bind(ME, "acc_bbbbbbbbbbbbbbbbbbbbbbbb", 5661, "THB", "2030-01-01T00:00:00Z", "x", "manual", "k-87654321").run();
  const g = tgApi(); await post(env, msg("/money"), { fetchImpl: g });
  assert.match(g.sent()[0].text, /Money now ฿56\.61 \(last recorded\)\nSpent today ฿50/);
});

test("/help lists the commands", async () => {
  const db = makeD1(); await link(db); const f = tgApi();
  await post(mkEnv(db), msg("/help"), { fetchImpl: f });
  assert.match(f.sent()[0].text, /\/today.*\/week.*\/money/s);
});

const press = (env, data, id = `cb${++uid}`) => { const f = tgApi(); return post(env, { update_id: ++uid, callback_query: { id, data, message: { message_id: 9, chat: { id: CHAT, type: "private" } } } }, { fetchImpl: f }).then(() => f); };

test("/tasks lists open tasks and a button marks one done", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db);
  const add = (id, title, status, due) => db.prepare("INSERT INTO tasks (id,user_email,title,status,due,created_by,created_at,updated_at) VALUES (?,?,?,?,?,'user','x','x')").bind(id, ME, title, status, due).run();
  await add("tsk_aaaaaaaaaaaaaaaaaaaaaaaa", "Read chapter 7", "todo", "2030-01-05"); await add("tsk_bbbbbbbbbbbbbbbbbbbbbbbb", "Finished one", "done", null);
  const f = tgApi(); await post(env, msg("/tasks"), { fetchImpl: f });
  const m = f.sent()[0]; assert.match(m.text, /1\. Read chapter 7 · due 2030-01-05/); assert.ok(!m.text.includes("Finished one"));
  const g = await press(env, "k:tsk_aaaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal((await db.prepare("SELECT status FROM tasks WHERE id='tsk_aaaaaaaaaaaaaaaaaaaaaaaa'").first()).status, "done");
  assert.ok(g.calls.some((c) => c.method === "editMessageText" && /Done: Read chapter 7/.test(c.body.text)));
  const h = tgApi(); await post(env, msg("/tasks"), { fetchImpl: h });
  assert.match(h.sent()[0].text, /No open tasks/);
});

test("/inbox shows notes with buttons: to task, sorted, delete (once each)", async () => {
  const db = makeD1(); await link(db); const env = mkEnv(db);
  const note = (id, t) => db.prepare("INSERT INTO inbox_notes (id,user_email,text,created_at) VALUES (?,?,?,?)").bind(id, ME, t, new Date().toISOString()).run();
  await note("ibx_aaaaaaaaaaaaaaaaaaaaaaaa", "buy milk"); await note("ibx_bbbbbbbbbbbbbbbbbbbbbbbb", "idea"); await note("ibx_cccccccccccccccccccccccc", "junk");
  const f = tgApi(); await post(env, msg("/inbox"), { fetchImpl: f });
  assert.equal(f.sent().length, 3); assert.match(JSON.stringify(f.sent()[0].reply_markup), /"i:ibx_/);
  await press(env, "i:ibx_aaaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal((await db.prepare("SELECT title,status FROM tasks WHERE title='buy milk'").first()).status, "todo");
  const again = await press(env, "i:ibx_aaaaaaaaaaaaaaaaaaaaaaaa");
  assert.ok(again.calls.some((c) => c.method === "editMessageText" && /Already handled/.test(c.body.text)));
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE title='buy milk'").first()).n, 1);
  await press(env, "o:ibx_bbbbbbbbbbbbbbbbbbbbbbbb");
  assert.ok((await db.prepare("SELECT processed_at FROM inbox_notes WHERE id='ibx_bbbbbbbbbbbbbbbbbbbbbbbb'").first()).processed_at);
  await press(env, "r:ibx_cccccccccccccccccccccccc");
  assert.ok((await db.prepare("SELECT deleted_at FROM inbox_notes WHERE id='ibx_cccccccccccccccccccccccc'").first()).deleted_at);
  const e = tgApi(); await post(env, msg("/inbox"), { fetchImpl: e });
  assert.match(e.sent()[0].text, /Inbox is empty/);
});
