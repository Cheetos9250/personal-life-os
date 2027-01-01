// A date must be on the calendar. JavaScript turns 2027-02-31 into 3 March, so every door is checked here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { isRealBkkTime, isRealDay, resolveDate } from "../src/core/dateResolver.js";
import { validateExtraction } from "../src/core/validate.js";
import { memoryStore, processExtraction } from "../src/core/pipeline.js";
import { cleanClassroom } from "../src/classroom.js";
import { cleanGoogle } from "../src/googlefeed.js";
import { slipDate } from "../src/slip.js";

const BAD = ["2027-02-31", "2027-02-29", "2027-04-31", "2027-13-01", "2027-00-10", "2027-01-00", "27-02-10", "2027-2-3", "hello"];
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: "me@example.com", EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "x-requested-with": "plos", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), e, url);
  return { status: res.status, body: await res.json() };
}
let n = 0;
const capture = (e, text) => call(e, "POST", "/api/captures", { text, idempotency_key: `k-${++n}-${"x".repeat(20)}`, client_time: "2027-01-01T05:00:00Z", source: "quick_capture" });
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

test("isRealDay and isRealBkkTime: leap years, impossible days and times, other types", () => {
  for (const d of ["2027-02-28", "2028-02-29", "2027-12-31"]) assert.equal(isRealDay(d), true, d);
  for (const d of [...BAD, "", null, undefined, 20270210, {}, "2027-02-10T10:00:00+07:00", "2027-02-10\n"]) assert.equal(isRealDay(d), false, String(d));
  assert.equal(isRealBkkTime("2027-02-28T23:59:00+07:00"), true);
  for (const d of ["2027-02-31T10:00:00+07:00", "2027-02-10T24:00:00+07:00", "2027-02-10T27:00:00+07:00", "2027-02-10T10:60:00+07:00", "2027-02-10T10:00:00Z", "2027-02-10", null]) assert.equal(isRealBkkTime(d), false, String(d));
});

test("a typed 31/2 is not resolved; real dates and Buddhist years still are", () => {
  const now = "2027-01-01T05:00:00Z";
  for (const s of ["31/2/2027", "29/2/2570", "10/13/2027", "0/1/2027"]) assert.equal(resolveDate(s, now), null, s);
  assert.deepEqual(resolveDate("10/2/2570", now).dates, ["2027-02-10"]);
  assert.deepEqual(resolveDate("29/2/2028", now).dates, ["2028-02-29"]);
});

test("AI output with an impossible date: dropped and asked for, never saved or crashed on", async () => {
  const items = [
    { type: "task", confidence: 0.95, evidence_span: "x", data: { title: "a", due: "2027-02-31" } },
    { type: "event", confidence: 0.95, evidence_span: "x", data: { title: "b", start: "2027-02-31T10:00:00+07:00" } },
    { type: "event", confidence: 0.95, evidence_span: "x", data: { title: "c", start: "2027-02-10T27:00:00+07:00" } },
    { type: "event", confidence: 0.95, evidence_span: "x", data: { title: "d", start: "nonsense" } },
    { type: "transaction", confidence: 0.95, evidence_span: "65", data: { direction: "expense", amount: 65, occurred_at: "2027-02-31" } }];
  const v = validateExtraction({ schema_version: "cap.v1", items }, "x 65");
  assert.deepEqual(v.items.map((i) => i.missing_fields), [["due"], ["start"], ["start"], ["start"], ["occurred_at"]]);
  const store = memoryStore();
  const r = await processExtraction({ capture_id: "c1", text: "x 65" }, { schema_version: "cap.v1", items }, { store });
  assert.ok(r.items.every((i) => i.status === "needs_info"), JSON.stringify(r.items));
  assert.equal(store.rows.size, 0);
});

test("tasks: bad due date refused on create and edit, good ones and clearing it still work", async () => {
  const e = env(makeD1());
  for (const due of [...BAD, "2027-02-31T10:00:00+07:00"]) assert.equal((await call(e, "POST", "/api/tasks", { title: "x", due })).status, 400, due);
  const t = (await call(e, "POST", "/api/tasks", { title: "x", due: "2027-02-10" })).body;
  assert.equal(t.due, "2027-02-10");
  assert.equal((await call(e, "PATCH", `/api/tasks/${t.id}`, { due: "2027-02-31" })).status, 400);
  assert.equal((await call(e, "PATCH", `/api/tasks/${t.id}`, { title: "y" })).body.due, "2027-02-10", "kept when not sent");
  assert.equal((await call(e, "PATCH", `/api/tasks/${t.id}`, { due: "2027-02-11T23:59:00+07:00" })).status, 200);
  assert.equal((await call(e, "PATCH", `/api/tasks/${t.id}`, { due: "" })).body.due, null, "cleared");
});

test("a task saved earlier with a bad date can still be renamed and repaired", async () => {
  const db = makeD1(), e = env(db);
  const t = (await call(e, "POST", "/api/tasks", { title: "old" })).body;
  await db.prepare("UPDATE tasks SET due='2027-02-31' WHERE id=?").bind(t.id).run();
  assert.equal((await call(e, "PATCH", `/api/tasks/${t.id}`, { title: "renamed" })).status, 200);
  assert.equal((await call(e, "PATCH", `/api/tasks/${t.id}`, { due: "2027-02-28" })).body.due, "2027-02-28");
});

test("board, bills, money, goals, journal, products, habits, check-in and Today refuse 31 February", async () => {
  const e = env(makeD1()), bad = "2027-02-31", past = "2026-02-31";
  const refused = async (method, path, body) => assert.equal((await call(e, method, path, body)).status, 400, `${method} ${path}`);
  await refused("POST", "/api/plan/tasks", { title: "x", due: bad });
  await refused("POST", "/api/bills", { name: "Net", amount: 100, next_due: bad });
  await refused("POST", "/api/transactions", { amount: 65, direction: "expense", occurred_at: past });
  await refused("POST", "/api/goals", { title: "x", target_date: bad });
  await refused("POST", "/api/journal", { text: "x", day: past });
  await refused("POST", "/api/skin/products", { name: "x", opened_at: past });
  await refused("PUT", "/api/checkin", { mood: 3, day: past });
  await refused("GET", "/api/today?date=" + bad);
  await refused("GET", "/api/today?date=hello");
  assert.equal((await call(e, "GET", "/api/transactions?month=2027-13")).status, 200, "a bad month shows the current one");
  // the same doors stay open for real dates
  assert.equal((await call(e, "POST", "/api/plan/tasks", { title: "x", due: "2027-02-28" })).status, 201);
  assert.equal((await call(e, "POST", "/api/bills", { name: "Net", amount: 100, next_due: "2028-02-29" })).status, 201);
  assert.equal((await call(e, "POST", "/api/goals", { title: "x", target_date: "2027-02-28" })).status, 201);
  assert.equal((await call(e, "GET", `/api/today?date=${today()}`)).status, 200);
});

test("capture box: an expense on 31/2 waits for a date, refuses a bad one, then saves the corrected one", async () => {
  const e = env(makeD1());
  const it = (await capture(e, "กาแฟ 65 31/2/2026")).body.items[0];
  assert.deepEqual([it.type, it.status, it.proposed.amount, it.missing_fields], ["transaction", "needs_info", 65, ["occurred_at"]]);
  const confirm = (data) => call(e, "POST", `/api/inbox/${it.pending_id}`, { action: "confirm", data });
  assert.equal((await confirm({ occurred_at: "2026-02-31" })).status, 422);
  assert.equal((await confirm({ occurred_at: "2026-02-28" })).status, 200);
  const ok = (await capture(e, "ค่าหนังสือ 450.50 28/2/2569")).body.items[0];
  assert.deepEqual([ok.status, ok.data.amount, ok.data.occurred_at, ok.data.description], ["saved", 450.5, "2026-02-28", "ค่าหนังสือ"]);
});

test("a bill on the 31st moves to the last real day of short months and can still be paid", async () => {
  const e = env(makeD1());
  await call(e, "POST", "/api/bills", { name: "Rent", amount: 100, next_due: "2026-01-31" });
  const bill = async () => (await call(e, "GET", "/api/bills")).body.bills[0];
  for (const next of ["2026-02-28", "2026-03-31", "2026-04-30"]) {
    const b = await bill(), r = await call(e, "POST", `/api/bills/${b.id}/pay`, { due: b.next_due });
    assert.ok(r.status < 300, JSON.stringify(r.body)); assert.equal((await bill()).next_due, next);
  }
});

test("confirming an entry needs a real date", async () => {
  const db = makeD1(), e = env(db);
  const t = new Date().toISOString();
  await db.prepare("INSERT INTO captures (id,idempotency_key,user_email,source,text,created_at) VALUES ('c1','k','me@example.com','quick_capture','coffee 65 31/2/2026',?)").bind(t).run();
  await db.prepare("INSERT INTO capture_items (id,capture_id,user_email,item_index,type,status,reasons,missing_json,proposed_json,created_at,updated_at) VALUES ('p1','c1','me@example.com',0,'transaction','needs_info','[]','[\"occurred_at\"]',?,?,?)")
    .bind(JSON.stringify({ data: { direction: "expense", amount: 65, category: "Food" } }), t, t).run();
  const confirm = (data) => call(e, "POST", "/api/inbox/p1", { action: "confirm", data });
  assert.equal((await confirm({})).status, 422, "no date");
  assert.equal((await confirm({ occurred_at: "2026-02-31" })).status, 422, "impossible date");
  const ok = await confirm({ occurred_at: "2026-02-28" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await db.prepare("SELECT occurred_at FROM transactions").first()).occurred_at, "2026-02-28");
});

test("pushed feeds: an impossible date is left out, the item is kept where it makes sense", () => {
  const due = (d) => cleanClassroom({ tasks: [{ id: "1", title: "HW", due: d }] })[0].due;
  assert.equal(due("2027-02-31"), null); assert.equal(due("2027-02-31T10:00:00+07:00"), null); assert.equal(due("2027-02-10T99:00"), null);
  assert.equal(due("2027-02-10"), "2027-02-10"); assert.equal(due("2027-02-10T23:59"), "2027-02-10T23:59"); assert.equal(due("2027-02-10T16:59:00Z"), "2027-02-10T16:59:00Z");
  const starts = cleanGoogle({ events: ["2027-02-31", "2027-02-31T10:00:00Z", "2027-02-10", "2027-02-10T10:00:00Z"].map((start) => ({ title: "e", start })) }).events.map((x) => x.start);
  assert.deepEqual(starts, ["2027-02-10", "2027-02-10T10:00:00Z"]);
});

test("backup reader: a typed date is the day, not the amount; a half kilo is not a date", async () => {
  const e = env(makeD1());
  const item = async (text) => { const i = (await capture(e, text)).body.items[0]; return [i.status, (i.data ?? i.proposed).amount, (i.data ?? i.proposed).occurred_at ?? null]; };
  assert.deepEqual(await item("coffee 65 2026-02-28"), ["saved", 65, "2026-02-28"]);
  assert.deepEqual(await item("coffee 66 2026-02-31"), ["needs_info", 66, null]);
  assert.deepEqual(await item("coffee 67 31/2"), ["needs_info", 67, null]);
  assert.deepEqual(await item("หมู 1/2 กิโล 68"), ["saved", 68, "2027-01-01"]);
  const due = async (text) => { const i = (await capture(e, text)).body.items[0]; return [i.status, (i.data ?? i.proposed).due ?? null]; };
  assert.deepEqual(await due("ส่งงาน 28/2/2027"), ["saved", "2027-02-28T23:59:00+07:00"]);
  assert.deepEqual(await due("ส่งงาน 31/2/2027"), ["needs_info", null]);
  assert.deepEqual(await due("อ่านบท 1/2"), ["saved", null]);
});

test("a bad device clock does not break the capture box; a slip without a year is this year", async () => {
  for (const client_time of ["2027-13-01T05:00:00Z", "2027-02-31T05:00:00Z", "soon", 5]) {
    const r = await call(env(makeD1()), "POST", "/api/captures", { text: "coffee 65", idempotency_key: `clock-${"x".repeat(20)}`, client_time });
    assert.equal(r.status, 200, `${client_time}: ${JSON.stringify(r.body)}`); assert.equal(r.body.items[0].data.occurred_at, today());
  }
  for (const year of [null, "", undefined]) assert.equal(slipDate({ day: 28, month: 2, year }, new Date("2027-03-01T00:00:00Z")), "2027-02-28");
  assert.deepEqual(cleanGoogle({ events: [{ title: "e", start: "2027-2-31" }] }).events, []);
});
