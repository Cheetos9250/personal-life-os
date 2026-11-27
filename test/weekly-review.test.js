// Sunday weekly review: the week message has study + money + habits, then 3 questions; a reply saves to Journal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { runNotifications } from "../src/telegram.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { REVIEW_TAG, REVIEW_QUESTIONS } from "../src/digest.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = 4242;
const FIX = JSON.parse(readFileSync(new URL("./fixtures/ecosystem-v1.json", import.meta.url), "utf8"));
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN, ...extra });
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
const at = (day, h, m = 0) => Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * 60000;

/** Telegram + Study OS in one fake fetch. Study OS answers only GET /plan and /digest. */
function fakeNet() {
  const calls = [], study = [];
  const f = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.telegram.org/")) {
      calls.push({ method: u.split("/").pop(), body: init.body ? JSON.parse(init.body) : {} });
      return new Response(JSON.stringify({ ok: true, result: {} }));
    }
    study.push({ path: new URL(u).pathname, method: init.method || "GET" });
    const path = new URL(u).pathname;
    if (path.endsWith("/digest")) return new Response(JSON.stringify(FIX.digest));
    if (path.endsWith("/plan")) return new Response(JSON.stringify(FIX.plan));
    return new Response("{}", { status: 404 });
  };
  f.calls = calls; f.study = study; f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text);
  return f;
}
let uid = 5000;
async function post(e, update, fetchImpl) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(e), "content-type": "application/json" }, body: JSON.stringify(update) });
  const realFetch = globalThis.fetch; globalThis.fetch = fetchImpl;
  try { return await worker.fetch(req, e, { waitUntil() {} }); } finally { globalThis.fetch = realFetch; }
}
const reply = (text, reTo) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, text, reply_to_message: reTo } });
const journal = (db) => db.prepare("SELECT day, text FROM journal_entries WHERE user_email=? AND deleted_at IS NULL").bind(ME).all().then((r) => r.results);

test("Sunday 21:30: week message has the Study OS block and the 3 questions, sent once", async () => {
  const db = makeD1(); await link(db);
  const e = env(db, { STUDY_OS_TOKEN: "t".repeat(40), STUDY_OS_URL: "https://study.example" }), f = fakeNet();
  await runNotifications(e, ME, { now: at("2030-01-06", 21, 30), fetchImpl: f });
  await runNotifications(e, ME, { now: at("2030-01-06", 21, 45), fetchImpl: f });
  const week = f.sent().filter((t) => t.startsWith("📅 Week in review"));
  assert.equal(week.length, 1);
  assert.match(week[0], /\n- /); // money/habits lines from the digest
  assert.match(week[0], /📚 Study OS\n- 1\d+ cards and \d+ review questions due/);
  assert.ok(week[0].includes(REVIEW_TAG));
  for (const q of REVIEW_QUESTIONS) assert.ok(week[0].includes(q));
  assert.ok(week[0].indexOf("📚 Study OS") < week[0].indexOf(REVIEW_TAG));
  assert.ok(f.study.every((s) => s.method === "GET"));
  // The evening message stays without the Study block or the questions.
  const evening = f.sent().find((t) => t.startsWith("🌙 Evening review"));
  assert.ok(evening && !evening.includes(REVIEW_TAG) && !evening.includes("📚 Study OS"));
});

test("week message without Study OS still asks the questions", async () => {
  const db = makeD1(); await link(db); const f = fakeNet();
  await runNotifications(env(db), ME, { now: at("2030-01-06", 21, 30), fetchImpl: f });
  const week = f.sent().find((t) => t.startsWith("📅 Week in review"));
  assert.ok(week.includes(REVIEW_TAG) && !week.includes("📚 Study OS"));
  assert.equal(f.study.length, 0);
});

test("replying to the weekly review saves one Journal entry on the review's day", async () => {
  const db = makeD1(); await link(db); const e = env(db), f = fakeNet();
  const sentAt = Math.floor(Date.now() / 1000) - 3600; // an hour ago
  const review = { message_id: 1, from: { id: 1, is_bot: true }, date: sentAt, text: `📅 Week in review\n- x\n\n${REVIEW_TAG}\n1. ...` };
  const u = reply("1. Finished the accounting final\n2. Slept late\n3. Start revision earlier", review);
  await post(e, u, f);
  await post(e, u, f); // Telegram retry of the same update: no second entry
  const rows = await journal(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].day, new Date(sentAt * 1000 + 7 * 3600000).toISOString().slice(0, 10));
  assert.ok(rows[0].text.startsWith(REVIEW_TAG));
  for (const q of REVIEW_QUESTIONS) assert.ok(rows[0].text.includes(q));
  assert.ok(rows[0].text.endsWith("3. Start revision earlier"));
  assert.match(f.sent().at(-1), /^📓 Saved your weekly review to Journal/);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, 0);
});

test("other replies are handled as normal notes, not Journal", async () => {
  const db = makeD1(); await link(db); const e = env(db), f = fakeNet();
  await post(e, reply("lunch 65", { message_id: 2, from: { id: 1, is_bot: true }, text: "🌅 Morning plan\n- hi" }), f);
  await post(e, reply(`note ${REVIEW_TAG}`, { message_id: 3, from: { id: 9, is_bot: false }, text: `${REVIEW_TAG} copied by me` }), f);
  assert.equal((await journal(db)).length, 0);
  assert.ok(!f.sent().some((t) => t.startsWith("📓")));
});
