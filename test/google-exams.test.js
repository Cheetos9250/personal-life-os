// Exams -> Google Calendar ("middle way"): Life OS hands back upcoming Study OS exams after each Google push;
// the Apps Script copies them into its own calendar only, idempotently, and only when switched on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { examsForCalendar } from "../src/googlefeed.js";
import { bkkDay, addDays } from "../src/life.js";

const ME = "me@example.com", TOKEN = "g".repeat(40), today = bkkDay();
const mk = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", GOOGLE_SYNC_TOKEN: TOKEN });
const feed = (db, exams) => db.prepare("INSERT INTO study_feed (user_email,json,fetched_at) VALUES (?,?,?) ON CONFLICT(user_email) DO UPDATE SET json=excluded.json")
  .bind(ME, JSON.stringify({ tasks: [], exams, classes: [] }), new Date().toISOString()).run();
const push = async (env) => (await worker.fetch(new Request("http://localhost/api/google-sync", { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: '{"events":[],"mail":[]}' }), env, { waitUntil() {} })).json();

test("google-sync answers with upcoming exams from the cached Study feed; none without a feed", async () => {
  const db = makeD1();
  assert.deepEqual((await push(mk(db))).exams, []);
  await feed(db, [
    { title: "Math for Life final", date: addDays(today, 4), course: "math" },
    { title: "Accounting final", date: addDays(today, -1), course: "acc" }, // past: dropped
    { title: "Economics  final", date: addDays(today, 1), course: "eco" },
    { title: "economics final", date: addDays(today, 2), course: "ECO" }, // same exam twice: kept once
  ]);
  const r = await push(mk(db));
  assert.equal(r.ok, true);
  assert.deepEqual(r.exams.map((x) => [x.title, x.date]), [["Economics  final", addDays(today, 1)], ["Math for Life final", addDays(today, 4)]]);
  for (const x of r.exams) assert.match(x.key, /^so-[0-9a-f]{16}$/);
});

test("the key ignores the date, so a moved exam keeps its key", async () => {
  const db = makeD1();
  await feed(db, [{ title: "Economics final", date: addDays(today, 3), course: "eco" }]);
  const a = (await examsForCalendar(db, ME, today))[0];
  await feed(db, [{ title: "Economics final", date: addDays(today, 5), course: "eco" }]);
  const b = (await examsForCalendar(db, ME, today))[0];
  assert.equal(a.key, b.key); assert.notEqual(a.date, b.date);
});

// ---- Apps Script, run against a fake CalendarApp ----
const GS = readFileSync(new URL("../tools/google/life-os-google-sync.gs", import.meta.url), "utf8");
function fakeGoogle() {
  const cals = [];
  const mkCal = (name) => {
    const cal = { name, events: [], getName: () => name,
      getEvents: () => cal.events.slice(),
      createAllDayEvent(title, d) {
        const ev = { title, d, tags: {}, reminders: [], getTitle: () => ev.title, setTitle: (t) => { ev.title = t; },
          getAllDayStartDate: () => ev.d, setAllDayDate: (x) => { ev.d = x; }, setTag: (k, v) => { ev.tags[k] = v; }, getTag: (k) => ev.tags[k] ?? null,
          removeAllReminders: () => { ev.reminders = []; }, addPopupReminder: (m) => ev.reminders.push(m),
          deleteEvent: () => { cal.events = cal.events.filter((x) => x !== ev); } };
        cal.events.push(ev); return ev;
      } };
    cals.push(cal); return cal;
  };
  const personal = mkCal("Personal");
  personal.createAllDayEvent("Dentist", new Date(2030, 0, 1)); // must never be touched
  const ctx = {
    console: { log() {} },
    Utilities: { formatDate: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` },
    CalendarApp: { Color: { GRAY: "gray" }, getOwnedCalendarsByName: (n) => cals.filter((c) => c.name === n), createCalendar: (n) => mkCal(n), getAllOwnCalendars: () => cals },
  };
  return { ctx, cals, personal };
}
function runSync(src, exams, g) { const c = vm.createContext({ ...g.ctx }); vm.runInContext(src, c); c.syncExams(exams); }
const key = (n) => `so-${String(n).padStart(16, "0")}`;

test("Apps Script: exams are OFF by default — nothing is written", () => {
  assert.match(GS, /const EXAMS_TO_CALENDAR = false;/);
  const g = fakeGoogle();
  runSync(GS, [{ key: key(1), title: "Eco final", course: "eco", date: "2030-02-01" }], g);
  assert.equal(g.cals.length, 1); assert.equal(g.personal.events.length, 1);
});

test("Apps Script (switched on): creates once, re-runs make no duplicates, moves on date change, removes dropped exams, leaves other calendars alone", () => {
  const ON = GS.replace("const EXAMS_TO_CALENDAR = false;", "const EXAMS_TO_CALENDAR = true;");
  const g = fakeGoogle();
  const list = [{ key: key(1), title: "Eco final", course: "eco", date: "2030-02-01" }, { key: key(2), title: "Math final", course: "", date: "2030-02-05" }];
  runSync(ON, list, g); runSync(ON, list, g); runSync(ON, list, g);
  const exams = g.cals.find((c) => c.name === "Study OS exams");
  assert.equal(exams.events.length, 2);
  assert.deepEqual(exams.events.map((e) => e.title).sort(), ["📝 Eco final (eco)", "📝 Math final"]);
  assert.deepEqual(exams.events[0].reminders, [900, 240]);
  runSync(ON, [{ ...list[0], date: "2030-02-03" }], g); // Eco moved, Math removed from Study OS
  assert.equal(exams.events.length, 1);
  assert.equal(g.ctx.Utilities.formatDate(exams.events[0].getAllDayStartDate()), "2030-02-03");
  // A hand-made event in the exam calendar (no tag) and the personal calendar are never touched.
  exams.createAllDayEvent("My own note", new Date(2030, 1, 10));
  runSync(ON, [], g);
  assert.deepEqual(exams.events.map((e) => e.title), ["My own note"]);
  assert.deepEqual(g.personal.events.map((e) => e.title), ["Dentist"]);
  // Bad keys or dates from the server are ignored.
  runSync(ON, [{ key: "x", title: "Bad", date: "2030-02-01" }, { key: key(3), title: "Bad", date: "soon" }], g);
  assert.equal(exams.events.length, 1);
});

test("Apps Script does not push its own exam calendar back to Life OS", () => {
  assert.match(GS, /if \(cal\.getName\(\) === EXAM_CALENDAR\) continue;/);
});
