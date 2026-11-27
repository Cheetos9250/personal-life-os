// Weekly planner, daily health check-in (app + Telegram buttons) and the extra blocks in the Sunday weekly review.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { runNotifications } from "../src/telegram.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { findConflicts, weekStart } from "../src/weekplan.js";
import { checkinStep } from "../src/checkin-chat.js";
import { addDays, bkkDay } from "../src/life.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = 4242;
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN });
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
const at = (day, h, m = 0) => Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * 60000;
async function api(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined }), e, url, {});
  return { status: res.status, body: JSON.parse(await res.text()) };
}
const fakeTg = () => { const calls = []; const f = async (u, init = {}) => { calls.push({ method: String(u).split("/").pop(), body: init.body ? JSON.parse(init.body) : {} }); return new Response(JSON.stringify({ ok: true, result: {} })); }; f.calls = calls; f.sent = () => calls.filter((c) => c.method === "sendMessage"); return f; };
const today = bkkDay();

test("weekStart is Monday; overlapping blocks are found, free vs free is not", () => {
  assert.equal(weekStart("2030-01-06"), "2029-12-31");
  assert.equal(weekStart("2030-01-07"), "2030-01-07");
  const d = "2030-01-07";
  const c = findConflicts([
    { day: d, start: "09:00", end: "12:00", title: "Class", kind: "class" },
    { day: d, start: "11:00", end: "13:00", title: "Case work", kind: "case" },
    { day: d, start: "13:00", end: "14:00", title: "Study", kind: "study" },
    { day: d, start: "10:00", end: "11:00", title: "Free", kind: "free" },
    { day: d, start: "10:30", end: "11:30", title: "Free 2", kind: "free" },
    { day: d, start: null, end: null, title: "Deadline", kind: "deadline" }]);
  assert.deepEqual(c.map((x) => [x.a, x.b]).sort(), [["Class", "Case work"], ["Class", "Free"], ["Class", "Free 2"], ["Case work", "Free 2"]].sort());
});

test("week API: add, validate, warn on overlap, list, edit, delete", async () => {
  const e = env(makeD1()), day = addDays(weekStart(today), 2);
  assert.equal((await api(e, "POST", "/api/week/blocks", { title: "", day })).status, 400);
  assert.equal((await api(e, "POST", "/api/week/blocks", { title: "x", day, start: "10:00", end: "09:00" })).status, 400);
  assert.equal((await api(e, "POST", "/api/week/blocks", { title: "x", day: "nope" })).status, 400);
  const a = await api(e, "POST", "/api/week/blocks", { title: "Accounting class", day, start: "09:00", end: "12:00", kind: "class" });
  assert.equal(a.status, 201); assert.deepEqual(a.body.warnings, []);
  const b = await api(e, "POST", "/api/week/blocks", { title: "Case research", day, start: "11:00", end: "13:00", kind: "case" });
  assert.equal(b.body.warnings.length, 1);
  assert.equal(b.body.conflicts.length, 1);
  await api(e, "POST", "/api/week/blocks", { title: "Report due", day, kind: "deadline" });
  const w = await api(e, "GET", `/api/week?start=${weekStart(today)}`);
  assert.equal(w.body.days.length, 7);
  assert.deepEqual(w.body.days.find((x) => x.day === day).items.map((i) => i.title), ["Report due", "Accounting class", "Case research"]);
  const p = await api(e, "PATCH", `/api/week/blocks/${b.body.id}`, { start: "13:00", end: "15:00" });
  assert.equal(p.status, 200); assert.deepEqual(p.body.conflicts, []);
  const d = await api(e, "DELETE", `/api/week/blocks/${b.body.id}`);
  assert.equal(d.body.days.find((x) => x.day === day).items.length, 2);
  assert.equal((await api(e, "DELETE", `/api/week/blocks/${b.body.id}`)).status, 404);
});

test("week view merges open tasks due that week", async () => {
  const e = env(makeD1()), day = addDays(weekStart(today), 3);
  await api(e, "POST", "/api/plan/tasks", { title: "Hand in report", due: day });
  const w = await api(e, "GET", `/api/week?start=${weekStart(today)}`);
  assert.ok(w.body.days.find((x) => x.day === day).items.some((i) => i.kind === "task" && i.title === "Hand in report"));
});

test("reminders: deadline tomorrow and today are sent once; case work only the day before", async () => {
  const db = makeD1(); await link(db); const e = env(db), f = fakeTg();
  const d = "2030-01-10";
  await db.prepare("INSERT INTO week_blocks (id,user_email,day,title,kind,created_at,updated_at) VALUES ('a',?,?,?,?,?,?),('b',?,?,?,?,?,?)").bind(ME, d, "Quiz 4", "deadline", "x", "x", ME, d, "CMCC kickoff", "case", "x", "x").run();
  await runNotifications(e, ME, { now: at("2030-01-09", 8), fetchImpl: f });
  await runNotifications(e, ME, { now: at("2030-01-09", 9), fetchImpl: f });
  const t = f.sent().map((c) => c.body.text).join("\n");
  assert.match(t, /Deadline tomorrow: Quiz 4/); assert.match(t, /Case work tomorrow: CMCC kickoff/);
  assert.equal((t.match(/Quiz 4/g) || []).length, 1);
  const g = fakeTg();
  await runNotifications(e, ME, { now: at(d, 8), fetchImpl: g });
  const u = g.sent().map((c) => c.body.text).join("\n");
  assert.match(u, /Deadline today: Quiz 4/); assert.doesNotMatch(u, /CMCC/);
});

test("check-in API stores exercise and validates it; insights count exercise days", async () => {
  const e = env(makeD1());
  assert.equal((await api(e, "PUT", "/api/checkin", { exercise: "maybe" })).status, 400);
  const r = await api(e, "PUT", "/api/checkin", { exercise: true, mood: 4, sleep_hours: 7 });
  assert.equal(r.body.today_checkin.exercise, 1);
  assert.equal(r.body.insights.exercise_days, 1);
  assert.equal((await api(e, "PUT", "/api/checkin", { exercise: false })).body.today_checkin.exercise, 0);
  assert.equal((await api(e, "PUT", "/api/checkin", { mood: 3 })).body.today_checkin.exercise, 0); // other fields keep it
  assert.equal((await api(e, "PUT", "/api/checkin", { exercise: null })).body.today_checkin.exercise, null);
});

test("check-in prompt: from 20:00, once a day, not when mood is already filled in", async () => {
  const db = makeD1(); await link(db); const e = env(db), day = "2030-01-03", f = fakeTg();
  await runNotifications(e, ME, { now: at(day, 19, 45), fetchImpl: f });
  assert.ok(!f.sent().some((c) => /check-in/i.test(c.body.text)));
  await runNotifications(e, ME, { now: at(day, 20, 0), fetchImpl: f });
  await runNotifications(e, ME, { now: at(day, 20, 15), fetchImpl: f });
  const p = f.sent().filter((c) => /Daily check-in/.test(c.body.text));
  assert.equal(p.length, 1);
  assert.deepEqual(p[0].body.reply_markup.inline_keyboard[0].map((b) => b.callback_data), ["h:m:1", "h:m:2", "h:m:3", "h:m:4", "h:m:5"]);
  const db2 = makeD1(); await link(db2); const g = fakeTg();
  await db2.prepare("INSERT INTO checkins (user_email,day,mood,created_at,updated_at) VALUES (?,?,?,?,?)").bind(ME, day, 4, "x", "x").run();
  await runNotifications(env(db2), ME, { now: at(day, 20, 0), fetchImpl: g });
  assert.ok(!g.sent().some((c) => /Daily check-in/.test(c.body.text)));
});

test("check-in buttons save mood, exercise and sleep step by step", async () => {
  assert.equal(checkinStep("h:m:6"), null); assert.equal(checkinStep("h:s:3"), null); assert.equal(checkinStep("h:e:2"), null);
  const db = makeD1(); await link(db); const e = env(db), f = fakeTg();
  let uid = 9000;
  const tap = async (data) => {
    const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(e), "content-type": "application/json" },
      body: JSON.stringify({ update_id: ++uid, callback_query: { id: `cb${uid}`, data, message: { message_id: 7, date: Math.floor(Date.now() / 1000), chat: { id: CHAT, type: "private" } } } }) });
    const real = globalThis.fetch; globalThis.fetch = f;
    try { return await worker.fetch(req, e, { waitUntil() {} }); } finally { globalThis.fetch = real; }
  };
  await tap("h:m:4"); await tap("h:e:1"); await tap("h:s:8");
  const row = await db.prepare("SELECT mood, exercise, sleep_hours FROM checkins WHERE user_email=? AND day=?").bind(ME, today).first();
  assert.deepEqual({ ...row }, { mood: 4, exercise: 1, sleep_hours: 8 });
  const edits = f.calls.filter((c) => c.method === "editMessageText").map((c) => c.body.text);
  assert.match(edits[0], /^2\/3/); assert.match(edits[1], /^3\/3/); assert.match(edits[2], /Check-in saved: mood 4\/5 · exercise yes · sleep 8h/);
});

test("Sunday review: budgets (when set), next 7 days and check-in trend; works with no budget table data", async () => {
  const db = makeD1(); await link(db); const e = env(db), sun = "2030-01-06", f = fakeTg();
  await runNotifications(e, ME, { now: at(sun, 21, 30), fetchImpl: f });
  const plain = f.sent().map((c) => c.body.text).find((t) => t.startsWith("📅 Week in review"));
  assert.match(plain, /Next 7 days/); assert.match(plain, /Nothing due in the next 7 days/); assert.match(plain, /No check-ins this week/); assert.doesNotMatch(plain, /Budgets/);

  const db2 = makeD1(); await link(db2); const e2 = env(db2), g = fakeTg();
  await db2.exec?.("SELECT 1");
  await db2.prepare("CREATE TABLE IF NOT EXISTS budgets (user_email TEXT NOT NULL, category TEXT NOT NULL, limit_satang INTEGER NOT NULL, created_at TEXT, updated_at TEXT, PRIMARY KEY (user_email, category))").run();
  await db2.prepare("INSERT INTO budgets VALUES (?,?,?,?,?)").bind(ME, "Food", 100000, "x", "x").run();
  const tx = (id, amt) => db2.prepare("INSERT INTO transactions (id,user_email,direction,amount_satang,category,occurred_at,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(id, ME, "expense", amt, "Food", "2030-01-04", "user", "x", "x").run();
  await tx("t1", 85000);
  await db2.prepare("INSERT INTO week_blocks (id,user_email,day,title,kind,created_at,updated_at) VALUES ('d',?,?,?,?,?,?)").bind(ME, "2030-01-09", "Case draft", "deadline", "x", "x").run();
  for (const [d, mood, ex, sl] of [["2030-01-01", 3, 1, 6], ["2030-01-03", 4, 0, 7], ["2030-01-05", 5, 1, 8]])
    await db2.prepare("INSERT INTO checkins (user_email,day,mood,sleep_hours,exercise,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").bind(ME, d, mood, sl, ex, "x", "x").run();
  await runNotifications(e2, ME, { now: at(sun, 21, 30), fetchImpl: g });
  const t = g.sent().map((c) => c.body.text).find((x) => x.startsWith("📅 Week in review"));
  assert.match(t, /฿850 of ฿1,000 budgeted \(85%\)/); assert.match(t, /🟠 Food: ฿850 of ฿1,000 \(85%\)/);
  assert.match(t, /⏳ 01-09 Case draft/); assert.match(t, /Checked in 3 of 7 days/); assert.match(t, /Exercise on 2 days/); assert.match(t, /Sleep 7h a night/);
});
