// Google push feed: token-only, sanitised, shown on Today, used by digests and Telegram reminders.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { cleanGoogle, googleView } from "../src/googlefeed.js";
import { buildSummary, bkkDay, addDays } from "../src/life.js";
import { fallbackDigest, digestFacts } from "../src/digest.js";
import { runNotifications } from "../src/telegram.js";

const ME = "me@example.com", TOKEN = "g".repeat(40);
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", GOOGLE_SYNC_TOKEN: TOKEN, ...extra });
const push = async (env, body, auth = `Bearer ${TOKEN}`) => {
  const res = await worker.fetch(new Request("http://localhost/api/google-sync", { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: typeof body === "string" ? body : JSON.stringify(body) }), env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
};
const today = bkkDay();
const at = (day, hh, mm = 0) => new Date(Date.parse(`${day}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+07:00`)).toISOString();

test("not configured → 503; wrong/missing token → 401; nothing stored", async () => {
  const db = makeD1();
  assert.equal((await push(mk(db, { GOOGLE_SYNC_TOKEN: undefined }), {})).status, 503);
  assert.equal((await push(mk(db), {}, "Bearer nope")).status, 401);
  assert.equal((await push(mk(db), {}, null)).status, 401);
  assert.equal(await db.prepare("SELECT 1 FROM google_feed").first(), null);
});

test("push is cleaned: caps, control chars, bad times and mail without id are dropped", async () => {
  const f = cleanGoogle({ events: [{ id: "a", title: "x\u0000y", start: "bad" }, { id: "b", title: "T".repeat(500), start: at(today, 9), end: at(today, 10) }], mail: [{ subject: "no id" }, { id: "m1", from: "A", subject: "S", date: at(today, 8) }] });
  assert.equal(f.events.length, 1); assert.equal(f.events[0].title.length, 120);
  assert.equal(f.mail.length, 1);
  assert.equal((await push(mk(makeD1()), "not json")).status, 400);
});

test("pushed events/mail show up in the summary for today, tomorrow and stale flag", async () => {
  const db = makeD1(), env = mk(db);
  const r = await push(env, { events: [
    { id: "e1", title: "Lecture", start: at(today, 9), end: at(today, 11), location: "Room 3" },
    { id: "e2", title: "Holiday", start: today, end: addDays(today, 1), all_day: true },
    { id: "e3", title: "Dentist", start: at(addDays(today, 1), 14), end: at(addDays(today, 1), 15) }],
    mail: [{ id: "m1", from: "Prof", subject: "Exam room", date: at(today, 8), unread: true }, { id: "m2", from: "X", subject: "read", unread: false }] });
  assert.deepEqual(r.body, { ok: true, events: 3, mail: 2, exams: [] });
  const g = (await buildSummary(db, ME, today)).today.google;
  assert.deepEqual(g.events_today.map((e) => e.title), ["Holiday", "Lecture"]);
  assert.deepEqual(g.events_tomorrow.map((e) => e.title), ["Dentist"]);
  assert.equal(g.mail_unread, 1); assert.equal(g.mail[0].subject, "Exam room"); assert.equal(g.stale, false);
  assert.equal((await googleView(db, ME, today, Date.now() + 4 * 3600000)).stale, true);
  assert.equal((await buildSummary(makeD1(), ME, today)).today.google, null);
});

test("digest facts and plain text include calendar and mail", async () => {
  const db = makeD1(); await push(mk(db), { events: [{ id: "e1", title: "Lecture", start: at(today, 9), end: at(today, 11) }], mail: [{ id: "m1", from: "Prof", subject: "Exam room", unread: true }] });
  const s = await buildSummary(db, ME, today);
  const facts = digestFacts(s, { exams: [], tasks_due: [] }, "morning");
  assert.equal(facts.calendar_today[0].title, "Lecture"); assert.equal(facts.calendar_today[0].at, "09:00"); assert.equal(facts.unread_mail, 1);
  const text = fallbackDigest(facts);
  assert.match(text, /Calendar: Lecture \(09:00\)/); assert.match(text, /1 unread important email.*Exam room.*Prof/);
});

test("Telegram reminds once about an event starting within 45 minutes", async () => {
  const db = makeD1(); const TG = "123456789:" + "A".repeat(35); const env = { ...mk(db), TELEGRAM_BOT_TOKEN: TG };
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, "42", "x").run();
  const now = Date.parse(`${today}T10:00:00+07:00`);
  await push(env, { events: [{ id: "e1", title: "Group meeting", start: new Date(now + 30 * 60000).toISOString(), end: new Date(now + 90 * 60000).toISOString(), location: "Lab" }, { id: "e2", title: "Later", start: new Date(now + 3 * 3600000).toISOString() }] });
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push(JSON.parse(init.body).text); return new Response(JSON.stringify({ ok: true, result: {} })); };
  await runNotifications(env, ME, { now, fetchImpl });
  await runNotifications(env, ME, { now: now + 15 * 60000, fetchImpl });
  const rem = sent.filter((t) => t.startsWith("⏰"));
  assert.equal(rem.length, 1); assert.match(rem[0], /Soon: Group meeting at 10:30 \(Lab\)/); assert.ok(!rem[0].includes("Later"));
});
