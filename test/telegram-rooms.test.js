// Rooms (topics) in one Telegram group: each kind of message goes to its own topic, and to the private chat when a room is not set.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { runNotifications, roomTarget } from "../src/telegram.js";
import { runNews } from "../src/news.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { REVIEW_TAG } from "../src/digest.js";
import { moneyOn } from "../src/moneyos.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), OWNER = 4242, GROUP = "-1001";
const ROOMS = JSON.stringify({ group: GROUP, payments: 2, plan: 3, news: 4, other: 5 });
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_ROOMS: ROOMS, NEWS_PUSH_TOKEN: "p".repeat(40), NOTION_RETIRED: "true", ...extra });
const at = (day, h, m = 0) => Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * 60000;
const day = "2030-01-02";
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(OWNER), "x").run();
/** refuse(body) → an HTTP status to fail that send with. */
function net(refuse = () => 0) {
  const sent = [];
  const f = async (url, init) => {
    if (!String(url).includes("api.telegram.org")) throw new Error("offline");
    const body = JSON.parse(init.body), bad = String(url).endsWith("/sendMessage") && refuse(body);
    if (bad) return new Response(JSON.stringify({ ok: false, description: "refused" }), { status: bad });
    if (String(url).endsWith("/sendMessage")) sent.push(body);
    return new Response(JSON.stringify({ ok: true, result: {} }));
  };
  f.sent = sent; f.where = (start) => sent.filter((b) => b.text.startsWith(start)).map((b) => [b.chat_id, b.message_thread_id]); return f;
}
async function seed(db) {
  await link(db);
  await db.prepare("INSERT INTO bills (id,user_email,name,amount_satang,cycle,next_due,remind_days,active,created_at,updated_at,anchor_day) VALUES ('b1',?,'Internet',59900,'monthly',?,3,1,'x','x',2)").bind(ME, day).run();
  await db.prepare("INSERT INTO tasks (id,user_email,title,status,due,created_by,created_at,updated_at) VALUES ('tsk_aaaaaaaaaaaaaaaaaaaaaaaa',?,'Hand in report','todo',?,'user','x','x')").bind(ME, day).run();
  await db.prepare("INSERT INTO digest_cache (user_email,kind,day,text,created_at) VALUES (?,'news',?,?,'x')").bind(ME, day, JSON.stringify({ title: "T", headlines: "• one" })).run();
}
const run = async (env, f, h = 7, m = 0) => { const now = at(day, h, m); await runNotifications(env, ME, { now, fetchImpl: f }); await runNews(env, ME, { now, fetchImpl: f }); };
async function post(env, update, f) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(env) }, body: JSON.stringify(update) });
  const real = globalThis.fetch; globalThis.fetch = f;
  try { return await worker.fetch(req, env, { waitUntil() {} }); } finally { globalThis.fetch = real; }
}
let uid = 1;
const inTopic = (text, topic, extra = {}) => ({ update_id: ++uid, message: { message_id: uid, from: { id: OWNER }, chat: { id: Number(GROUP), type: "supergroup" }, is_topic_message: true, message_thread_id: topic,
  reply_to_message: { message_id: topic, from: { id: 123456789, is_bot: true }, forum_topic_created: { name: "x" } }, text, ...extra } });
const count = async (db, sql) => (await db.prepare(sql).first()).n;

test("room settings: bad or missing values mean no room; General has no thread id", () => {
  for (const v of [undefined, "", "nope", "null", "[]", "{}", '{"group":"1","plan":3}', '{"group":"-1","plan":"3"}', '{"group":"-1","plan":-3}', '{"group":"-1","news":3}']) assert.equal(roomTarget({ TELEGRAM_ROOMS: v }, "plan"), null, v);
  assert.deepEqual(roomTarget({ TELEGRAM_ROOMS: ROOMS }, "plan"), { chat_id: GROUP, message_thread_id: 3 });
  for (const general of [0, 1]) assert.deepEqual(roomTarget({ TELEGRAM_ROOMS: JSON.stringify({ group: GROUP, plan: general }) }, "plan"), { chat_id: GROUP });
});

test("every kind goes to its own room, once; each room gets one hello", async () => {
  const db = makeD1(); await seed(db); const e = mk(db), f = net();
  await run(e, f); await run(e, f, 7, 15);
  assert.deepEqual(f.where("🌅 Morning plan"), [[GROUP, 3]]);
  assert.deepEqual(f.where("📰"), [[GROUP, 4]]);
  const rem = f.sent.filter((b) => b.text.startsWith("⏰ Reminder"));
  assert.deepEqual(rem.map((b) => [b.message_thread_id, /Internet/.test(b.text), /Hand in report/.test(b.text)]), [[2, true, false], [5, false, true]]);
  assert.deepEqual(f.where("✅ This room gets").map((x) => x[1]), [2, 3, 4, 5]);
  const g = net(); await run(e, g, 21);
  assert.deepEqual(g.where("🌙 Evening review"), [[GROUP, 3]]);
  const later = net(); await runNotifications(e, ME, { now: at("2030-06-01", 3), fetchImpl: later }); // housekeeping 5 months later
  assert.equal(await count(db, "SELECT COUNT(*) AS n FROM notify_log WHERE key LIKE 'digest:%'"), 0);
  assert.equal(later.sent.length, 0); // no second hello
});

test("nothing set: everything still goes to the private chat and reminders stay one message", async () => {
  const db = makeD1(); await seed(db); const f = net();
  await run(mk(db, { TELEGRAM_ROOMS: undefined }), f);
  assert.equal(f.sent.length, 3); // plan, one reminder, news
  assert.ok(f.sent.every((b) => b.chat_id === String(OWNER) && !("message_thread_id" in b)));
});

test("a refused room falls back to the private chat; a Telegram outage is retried in the room", async (t) => {
  t.mock.method(console, "error", () => {});
  const db = makeD1(); await seed(db); const e = mk(db);
  const down = net(() => 500); await runNotifications(e, ME, { now: at(day, 7), fetchImpl: down });
  assert.equal(down.sent.length, 0);
  const f = net((b) => (b.message_thread_id === 2 ? 400 : 0));
  await run(e, f, 7, 15);
  assert.deepEqual(f.sent.filter((b) => /Internet/.test(b.text) && b.text.startsWith("⏰")).map((b) => b.chat_id), [String(OWNER)]);
  assert.deepEqual(f.where("🌅 Morning plan"), [[GROUP, 3]]);
  assert.deepEqual(f.where("✅ This room gets").map((x) => x[1]), [3, 4, 5]); // no hello for the broken room, and none in the private chat
});

test("one failing reminder message does not repeat the other one", async (t) => {
  t.mock.method(console, "error", () => {});
  const db = makeD1(); await seed(db); const e = mk(db);
  const f = net((b) => (b.message_thread_id === 2 ? 500 : 0)); await run(e, f);
  const g = net(); await run(e, g, 7, 15);
  assert.equal(f.where("⏰ Reminder").length, 1); assert.deepEqual(g.where("⏰ Reminder"), [[GROUP, 2]]);
});

test("finding the ids: with no room set, what the owner types in a topic is kept, nobody else's, and nothing is saved or answered", async () => {
  const db = makeD1(); await link(db); const e = mk(db, { TELEGRAM_ROOMS: undefined }), f = net();
  await post(e, inTopic("ข่าว", 4), f);
  await post(e, inTopic("lunch 65", 2), f);
  await post(e, inTopic(undefined, 3, { forum_topic_created: { name: "Plan" } }), f);
  await post(e, inTopic("stranger", 9, { from: { id: 7 } }), f);
  const keys = (await db.prepare("SELECT key FROM notify_log WHERE key LIKE 'tgroom:%' ORDER BY key").all()).results.map((r) => r.key);
  assert.deepEqual(keys, ["tgroom:-1001:2:lunch 65", "tgroom:-1001:3:Plan", "tgroom:-1001:4:ข่าว"]);
  assert.equal(f.sent.length, 0); assert.equal(await count(db, "SELECT COUNT(*) AS n FROM transactions"), 0);
});

test("/rooms makes the three topics once, names the missing switch, and is only for the owner while no room is set", async () => {
  const db = makeD1(); await link(db); const e = mk(db, { TELEGRAM_ROOMS: undefined });
  const made = []; let refuse = "Bad Request: the chat is not a forum";
  const f = net(), tg = async (url, init) => {
    if (!String(url).endsWith("/createForumTopic")) return f(url, init);
    const b = JSON.parse(init.body);
    if (refuse && b.name !== "Payments") return new Response(JSON.stringify({ ok: false, description: refuse }), { status: 400 });
    made.push(b.name); return new Response(JSON.stringify({ ok: true, result: { message_thread_id: 10 + made.length, name: b.name } }));
  };
  const general = (text, extra) => inTopic(text, undefined, { is_topic_message: undefined, reply_to_message: undefined, ...extra });
  await post(e, general("Payments"), tg); // typed in General: not a room
  await post(e, general("/rooms", { from: { id: 7 } }), tg);
  assert.equal(f.sent.length, 0);
  await post(e, general("/rooms"), tg); assert.match(f.sent.at(-1).text, /Morning Plan.*Turn on Topics/);
  refuse = "Bad Request: not enough rights to create a topic";
  await post(e, general("/rooms@SomeBot"), tg); assert.match(f.sent.at(-1).text, /Manage Topics/);
  refuse = ""; const again = general("/rooms");
  await post(e, again, tg); await post(e, again, tg); // Telegram retry of the same update
  await post(e, general("/rooms"), tg);
  assert.deepEqual(made, ["Payments", "Morning Plan", "News"]);
  assert.match(f.sent.at(-1).text, /^✅/); assert.ok(f.sent.every((b) => b.chat_id === Number(GROUP)));
  const keys = (await db.prepare("SELECT key FROM notify_log WHERE key LIKE 'tgroom:%' ORDER BY key").all()).results.map((r) => r.key);
  assert.deepEqual(keys, ["tgroom:-1001:0:Payments", "tgroom:-1001:11:Payments", "tgroom:-1001:12:Morning Plan", "tgroom:-1001:13:News"]);
  const set = net(); await post(mk(db), general("/rooms"), set); // rooms already linked: just the help text
  assert.match(set.sent[0].text, /^Commands/);
});

test("in the group: commands and replies to the bot are answered in the same topic; chat, strangers and other groups are ignored", async () => {
  const db = makeD1(); await link(db); const e = mk(db), f = net();
  await post(e, inTopic("lunch 65", 5), f);
  await post(e, inTopic("/tasks", 5, { from: { id: 7 } }), f);
  await post(e, inTopic("/tasks", 5, { chat: { id: -1009, type: "supergroup" } }), f);
  assert.equal(f.sent.length, 0);
  assert.equal(await count(db, "SELECT COUNT(*) AS n FROM transactions"), 0); assert.equal(await count(db, "SELECT COUNT(*) AS n FROM notify_log"), 0);
  await post(e, inTopic("/tasks@SomeBot", 5), f);
  assert.deepEqual(f.where("🎉"), [[Number(GROUP), 5]]);
  const review = { message_id: 50, from: { id: 123456789, is_bot: true }, date: Math.floor(Date.now() / 1000) - 60, text: `📅 Week in review\n${REVIEW_TAG}` };
  await post(e, inTopic("1. copied by another bot", 3, { reply_to_message: { ...review, from: { id: 55, is_bot: true } } }), f);
  await post(e, inTopic("1. good", 3, { reply_to_message: review }), f);
  assert.equal(await count(db, "SELECT COUNT(*) AS n FROM journal_entries"), 1);
  assert.deepEqual(f.where("📓"), [[Number(GROUP), 3]]);
});

test("buttons work in the group for the owner only", async () => {
  const db = makeD1(); await seed(db); const e = mk(db);
  const press = (id) => ({ update_id: ++uid, callback_query: { id: "c", from: { id }, data: "k:tsk_aaaaaaaaaaaaaaaaaaaaaaaa", message: { message_id: 9, chat: { id: Number(GROUP), type: "supergroup" }, is_topic_message: true, message_thread_id: 5 } } });
  await post(e, press(7), net());
  assert.equal((await db.prepare("SELECT status FROM tasks").first()).status, "todo");
  await post(e, press(OWNER), net());
  assert.equal((await db.prepare("SELECT status FROM tasks").first()).status, "done");
});

test("a category button under a payment goes to Money OS; the same message then shows the new category", async () => {
  const db = makeD1(); await link(db);
  const asked = [], calls = [];
  let answer = () => Response.json({ note: "Category: Food", text: "Paid\nCategory: Food", reply_markup: { inline_keyboard: [[{ text: "✓ Food", callback_data: "m:txn_a:1" }]] } });
  const e = mk(db, { MONEY_BUTTONS: { fetch: async (req) => { asked.push(await req.json()); return answer(); } } });
  let edit = { ok: true, result: {} };
  const f = async (url, init) => { const method = String(url).split("/").pop(); calls.push({ method, ...JSON.parse(init.body) }); const r = method === "editMessageText" ? edit : { ok: true, result: {} }; return new Response(JSON.stringify(r), { status: r.ok ? 200 : 400 }); };
  const go = async (from = OWNER, chat = { id: Number(GROUP), type: "supergroup" }) => { calls.length = asked.length = 0;
    await post(e, { update_id: ++uid, callback_query: { id: "cq", from: { id: from }, data: "m:txn_a:1", message: { message_id: 9, chat, ...(chat.type === "private" ? {} : { is_topic_message: true, message_thread_id: 2 }) } } }, f); return calls.map((c) => c.method); };

  for (const chat of [undefined, { id: OWNER, type: "private" }]) {
    assert.deepEqual(await go(OWNER, chat), ["answerCallbackQuery", "editMessageText"]);
    assert.deepEqual(asked, [{ data: "m:txn_a:1" }]);
    assert.deepEqual([calls[0].text, calls[0].show_alert], ["Category: Food", false]);
    assert.deepEqual([String(calls[1].chat_id), calls[1].message_id, calls[1].text, calls[1].reply_markup.inline_keyboard[0][0].text], [String(chat?.id || GROUP), 9, "Paid\nCategory: Food", "✓ Food"]);
  }
  assert.deepEqual([await go(999), asked], [[], []], "someone else in the group");

  // "Change category" and "Cancel" come back with an empty note: the message changes, no pop-up.
  const before = answer; answer = () => Response.json({ note: "", text: "Paid", reply_markup: { inline_keyboard: [] } });
  assert.deepEqual(await go(), ["answerCallbackQuery", "editMessageText"]);
  assert.deepEqual([calls[0].text, calls[0].show_alert], ["", false]);
  answer = before;

  // The same category again: Telegram refuses an edit that changes nothing. No second message.
  edit = { ok: false, description: "Bad Request: message is not modified" };
  assert.deepEqual(await go(), ["answerCallbackQuery", "editMessageText"]);

  // Money OS says no, answers nonsense, is down, or is not connected: a pop-up, and the payment message stays as it was.
  for (const bad of [() => Response.json({ note: "This payment was deleted in Money OS." }, { status: 404 }), () => new Response("oops", { status: 500 }), () => Response.json({}), () => { throw new Error("down"); }, null]) {
    if (bad) answer = bad; else delete e.MONEY_BUTTONS;
    assert.deepEqual(await go(), ["answerCallbackQuery"]);
    assert.equal(calls[0].show_alert, true);
    assert.ok(calls[0].text);
  }
  assert.equal(moneyOn(e), false); // the buttons do not turn the Money OS switch on
});
