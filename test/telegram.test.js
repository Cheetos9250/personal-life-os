// Telegram notifications: link safety, once-only digests/reminders, retry on failure, never leaks the token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { runNotifications, tgConfigured, bkkClock } from "../src/telegram.js";
import { addDays } from "../src/life.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = "4242";
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN, ...extra });
// 2030-01-06 is a Sunday. 21:30 Bangkok = 14:30 UTC.
const at = (day, h, m = 0) => Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * 60000;
function fakeTelegram({ updates = [], failSend = false } = {}) {
  const calls = [];
  const f = async (url, init) => {
    const method = String(url).split("/").pop(); const body = JSON.parse(init.body);
    calls.push({ method, body });
    if (method === "getUpdates") return new Response(JSON.stringify({ ok: true, result: updates }));
    if (method === "sendMessage" && failSend) return new Response(JSON.stringify({ ok: false, description: "boom" }), { status: 500 });
    return new Response(JSON.stringify({ ok: true, result: {} }));
  };
  f.calls = calls; return f;
}
async function api(e, method, path, fetchImpl) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: method !== "GET" ? { "x-requested-with": "plos" } : {} }), e, url, { fetch: fetchImpl });
  return { status: res.status, body: JSON.parse(await res.text()) };
}
const priv = (id) => ({ message: { chat: { id, type: "private" } } });
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, CHAT, "x").run();

test("token format check; not configured → nothing happens", async () => {
  assert.ok(tgConfigured({ TELEGRAM_BOT_TOKEN: TOKEN })); assert.ok(!tgConfigured({ TELEGRAM_BOT_TOKEN: "nope" })); assert.ok(!tgConfigured({}));
  const f = fakeTelegram();
  assert.deepEqual(await runNotifications({ DB: makeD1() }, ME, { fetchImpl: f }), { skipped: "not_configured" });
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await runNotifications(env(makeD1()), ME, { fetchImpl: f }), { skipped: "not_linked" });
  assert.equal(f.calls.length, 0);
});

test("connect: needs the one-time code first, links the single private chat, refuses several", async () => {
  const db = makeD1();
  const first = (await api(env(db), "POST", "/api/telegram/link", fakeTelegram())).body;
  assert.equal(first.error, "send_code"); assert.match(first.code, /^\d{6}$/);
  const code = first.code, privCode = (id) => ({ message: { chat: { id, type: "private" }, text: `/start ${code}` } });
  const f = fakeTelegram({ updates: [priv(777), privCode(4242), privCode(4242)] });
  const r = await api(env(db), "POST", "/api/telegram/link", f);
  assert.equal(r.body.linked, true);
  assert.equal((await db.prepare("SELECT chat_id FROM telegram_link").first()).chat_id, "4242");
  assert.ok(f.calls.some((c) => c.method === "sendMessage" && c.body.chat_id === "4242"));
  const db2 = makeD1();
  const code2 = (await api(env(db2), "POST", "/api/telegram/link", fakeTelegram())).body.code;
  const two = await api(env(db2), "POST", "/api/telegram/link", fakeTelegram({ updates: [1, 2].map((id) => ({ message: { chat: { id, type: "private" }, text: code2 } })) }));
  assert.equal(two.status, 400); assert.equal(two.body.error, "several_chats");
  assert.equal(await db2.prepare("SELECT 1 FROM telegram_link").first(), null);
  const group = await api(env(makeD1()), "POST", "/api/telegram/link", fakeTelegram({ updates: [{ message: { chat: { id: 9, type: "group" } } }] }));
  assert.equal(group.body.error, "send_code");
});

test("status without token says not configured; disconnect removes the link", async () => {
  const db = makeD1();
  assert.deepEqual((await api({ ...env(db), TELEGRAM_BOT_TOKEN: undefined }, "GET", "/api/telegram")).body, { configured: false, linked: false, replies: false });
  assert.equal((await api({ ...env(db), TELEGRAM_BOT_TOKEN: undefined }, "POST", "/api/telegram/link")).status, 503);
  await link(db);
  assert.equal((await api(env(db), "GET", "/api/telegram")).body.linked, true);
  assert.equal((await api(env(db), "DELETE", "/api/telegram/link")).body.linked, false);
});

test("morning digest is sent once between 07:00 and 12:00, not before 07:00, not at 13:00", async () => {
  const db = makeD1(); await link(db); const e = env(db), day = "2030-01-02";
  const f = fakeTelegram();
  await runNotifications(e, ME, { now: at(day, 6, 45), fetchImpl: f });
  assert.equal(f.calls.length, 0);
  await runNotifications(e, ME, { now: at(day, 7, 0), fetchImpl: f });
  await runNotifications(e, ME, { now: at(day, 7, 15), fetchImpl: f });
  const sends = f.calls.filter((c) => c.method === "sendMessage");
  assert.equal(sends.length, 1); assert.match(sends[0].body.text, /^🌅 Morning plan\n- /); assert.equal(sends[0].body.chat_id, CHAT);
  await runNotifications(e, ME, { now: at(day, 13, 0), fetchImpl: f });
  assert.equal(f.calls.filter((c) => c.method === "sendMessage").length, 1);
});

test("evening digest from 21:00; Sunday also sends the week review", async () => {
  const db = makeD1(); await link(db); const e = env(db);
  const f = fakeTelegram();
  await runNotifications(e, ME, { now: at("2030-01-02", 21, 0), fetchImpl: f });
  assert.deepEqual(f.calls.map((c) => c.body.text.split("\n")[0]), ["🌙 Evening review"]);
  const g = fakeTelegram();
  await runNotifications(e, ME, { now: at("2030-01-06", 21, 30), fetchImpl: g });
  assert.deepEqual(g.calls.map((c) => c.body.text.split("\n")[0]), ["🌙 Evening review", "📅 Week in review"]);
  assert.equal(bkkClock(at("2030-01-06", 21, 30)).dow, 0);
});

test("a failed send is retried next tick and then sent only once", async () => {
  const db = makeD1(); await link(db); const e = env(db), day = "2030-01-02";
  const bad = fakeTelegram({ failSend: true });
  await runNotifications(e, ME, { now: at(day, 8), fetchImpl: bad });
  assert.equal(await db.prepare("SELECT 1 FROM notify_log").first(), null);
  const ok = fakeTelegram();
  await runNotifications(e, ME, { now: at(day, 8, 15), fetchImpl: ok });
  await runNotifications(e, ME, { now: at(day, 8, 30), fetchImpl: ok });
  assert.equal(ok.calls.filter((c) => c.method === "sendMessage").length, 1);
});

test("reminders: overdue bill and task due today are batched once; nothing before 07:00", async () => {
  const db = makeD1(); await link(db); const e = env(db), day = "2030-01-02";
  await db.prepare("INSERT INTO bills (id,user_email,name,amount_satang,cycle,next_due,remind_days,active,created_at,updated_at,anchor_day) VALUES ('b1',?,?,?,?,?,?,1,'x','x',?)").bind(ME, "Internet", 59900, "monthly", addDays(day, -2), 3, 1).run();
  await db.prepare("INSERT INTO tasks (id,user_email,title,status,due,created_by,created_at,updated_at) VALUES ('t1',?,?,?,?,'user','x','x')").bind(ME, "Hand in report", "todo", day).run();
  const f = fakeTelegram();
  await runNotifications(e, ME, { now: at(day, 3), fetchImpl: f });
  assert.equal(f.calls.length, 0);
  await runNotifications(e, ME, { now: at(day, 7, 0), fetchImpl: f });
  const rem = f.calls.filter((c) => c.method === "sendMessage" && c.body.text.startsWith("⏰ Reminder"));
  assert.equal(rem.length, 1);
  assert.match(rem[0].body.text, /Internet \(฿599\) is overdue/); assert.match(rem[0].body.text, /Due today: Hand in report/);
  await runNotifications(e, ME, { now: at(day, 9), fetchImpl: f });
  assert.equal(f.calls.filter((c) => c.body.text?.startsWith("⏰")).length, 1);
});

test("the bot token never appears in responses", async () => {
  const db = makeD1(); await link(db);
  const r = await api(env(db), "POST", "/api/telegram/test", fakeTelegram({ failSend: true }));
  assert.equal(r.status, 502); assert.ok(!JSON.stringify(r.body).includes(TOKEN));
});

test("housekeeping at 03:00 removes old update ids and old keys, keeps recent ones", async () => {
  const db = makeD1(); await link(db); const e = env(db), day = "2030-01-10";
  const ins = (k, iso) => db.prepare("INSERT INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(ME, k, iso).run();
  const now = at(day, 3, 0);
  await ins("upd:1", new Date(now - 5 * 86400000).toISOString());      // old update id → removed
  await ins("upd:2", new Date(now - 3600000).toISOString());           // recent update id → kept
  await ins("digest:morning:old", new Date(now - 100 * 86400000).toISOString()); // > 90 days → removed
  await ins("digest:morning:recent", new Date(now - 10 * 86400000).toISOString()); // kept
  await runNotifications(e, ME, { now, fetchImpl: fakeTelegram() });
  const keys = (await db.prepare("SELECT key FROM notify_log").all()).results.map((r) => r.key).sort();
  assert.deepEqual(keys, ["digest:morning:recent", "upd:2"]);
});
