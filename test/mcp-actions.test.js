import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import worker, { mcpActions } from "../src/worker.js";
import { bkkDay, addDays } from "../src/life.js";
import { isNotionRetired } from "../src/classroom.js";
import { makeD1 } from "./d1shim.js";

const today = bkkDay(), yesterday = addDays(today, -1), tomorrow = addDays(today, 1);
const range = { from: yesterday, to: today };
const ledger = "Life OS (not Money OS)";
function setup(options) {
  const DB = makeD1(options), db = DB.raw, env = { DB, NOTION_RETIRED: "true" };
  const call = async (method, args = {}, idempotency_key, status = 200) => {
    const res = await mcpActions.fetch(new Request("https://life.internal/", { method: "POST",
      body: JSON.stringify({ method, args, idempotency_key }) }), env);
    const body = await res.json();
    assert.equal(res.status, status, `${method} ${body.error}`);
    assert.equal(body.ok, status === 200);
    return body;
  };
  return { db, env, call };
}

test("private POST only, JSON errors, no public action route", async () => {
  const { env, db } = setup();
  for (const [opts, status] of [[{}, 405], [{ method: "POST", body: "{" }, 400]]) {
    const r = await mcpActions.fetch(new Request("https://life.internal/", opts), env);
    assert.equal(r.status, status);
    assert.equal((await r.json()).ok, false);
    assert.equal(isNotionRetired(), true);
  }
  for (const path of ["/mcpActions", "/mcp", "/api/mcpActions", "/api/mcp"]) {
    const r = await worker.fetch(new Request("https://life.internal" + path, { method: "POST",
      body: JSON.stringify({ method: "add_task", args: { title: "test" }, idempotency_key: "test-1234" }) }), env);
    assert.ok(r.status >= 400);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM tasks").get().n, 0);
});

test("concurrent requests share a claim only within one owner", async () => {
  const { call, env, db } = setup();
  const key = "concurrent", args = { title: "Only once" };
  const send = async () => {
    const req = new Request("https://life.internal/", { method: "POST", body: JSON.stringify({ method: "add_task", args, idempotency_key: key }) });
    return (await mcpActions.fetch(req, env)).json();
  };
  const responses = await Promise.all([send(), send(), send()]);
  const saved = responses.filter((r) => r.ok && !r.duplicate);
  assert.equal(saved.length, 1);
  for (const r of responses) {
    if (!r.ok) assert.equal(r.error, "in_progress");
    else assert.deepEqual(r.data, saved[0].data);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM tasks").get().n, 1);
  Object.assign(env, { AUTH_MODE: "dev", DEV_EMAIL: "other" });
  assert.deepEqual((await call("list_tasks")).data.tasks, []);
  await call("complete_task", { id: saved[0].data.id }, "other-key", 404);
  assert.notEqual((await call("add_task", args, key)).data.id, saved[0].data.id);
});

test("safe writes are attributed, audited, and replayable with the original result", async () => {
  const { db, call } = setup();
  db.exec("INSERT INTO habits VALUES ('hab_test','owner','Test','start','start',NULL)");
  async function save(method, args, key = method) {
    const r = await call(method, args, key);
    assert.deepEqual(await call(method, args, key), { ...r, duplicate: true });
    const id = "mcp_" + createHash("sha256").update("owner\n" + key).digest("hex").slice(0, 40);
    const row = db.prepare("SELECT * FROM activity_log WHERE id=?").get(id);
    assert.equal(row.actor, "ai");
    assert.equal(row.action, "mcp_" + method);
    assert.ok(row.entity_id);
    const detail = JSON.parse(row.detail_json);
    assert.equal(detail.state, "done");
    assert.equal(detail.created_by, "mcp");
    assert.deepEqual(detail.result, r.data);
    return { ...r.data, detail };
  }
  const expense = await save("add_expense", { amount: 1.23, category: "Food", note: "a_%", date: today });
  const income = await save("add_income", { amount: 2, category: "Salary" });
  const task = await save("add_task", { title: "test", due: tomorrow, priority: "high" });
  await save("add_inbox_note", { text: "test" });
  for (const table of ["transactions", "tasks", "inbox_notes"]) {
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table} WHERE created_by='mcp'`).get().n, table === "transactions" ? 2 : 1);
  }
  await save("complete_task", { id: task.id });
  assert.equal((await call("list_tasks", { status: "done" })).data.tasks[0].id, task.id);
  const meal = await save("log_meal", { slot: "order", text: "sample" });
  assert.equal(meal.detail.text, "sample");
  await save("log_checkin", { energy: 2, sleep_hours: 7.5, mood: 4, water: 0 });
  assert.equal((await save("log_checkin", { energy: 4 }, "checkin-2")).detail.before.energy, 2);
  await save("log_skincare", { am: true, concerns: ["dryness"] });
  assert.equal((await save("log_skincare", { pm: true }, "skincare-2")).detail.before.am, 1);
  await save("check_habit", { id: "hab_test" });
  const recat = await save("recategorize", { ids: [expense.id, income.id], category: "Other" });
  assert.deepEqual(recat.detail.before.map((r) => r.category), ["Food", "Salary"]);
  const summary = (await call("money_summary")).data;
  const tx = (await call("list_transactions", { ...range, q: "_%", category: "Other" })).data;
  for (const r of [expense, income, recat, summary, tx]) assert.equal(r.ledger, ledger);
  assert.equal(summary.expense_thb, 1.23);
  assert.equal(tx.total, 1);
  assert.equal(tx.transactions[0].id, expense.id);
  assert.equal((await call("health", range)).data.food_log.length, 1);
  assert.equal((await call("health", range)).data.checkins[0].energy, 4);
  assert.equal((await call("skincare", range)).data.logs[0].am, true);
  assert.deepEqual((await call("habits")).data.habits[0].days, [today]);
  // The streak counts ticks older than the requested window.
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  db.prepare("INSERT INTO habit_checks (user_email,habit_id,day,created_at) VALUES ('owner','hab_test',?,'a')").run(yesterday);
  const habit = (await call("habits", { days: 1 })).data.habits[0];
  assert.deepEqual([habit.days, habit.streak, habit.best], [[today], 2, 2]);
  assert.deepEqual((await call("today")).data.habits, { done: 1, total: 1 });
});

test("retry on refusal, conflict on reuse, uncertain outcome stays claimed", async () => {
  const { call, db } = setup();
  const key = "client.123";
  await call("complete_task", { id: "tsk_missing" }, key, 404);
  assert.equal(db.prepare("SELECT count(*) AS n FROM activity_log").get().n, 0);
  const r = await call("add_task", { title: "test", due: today }, key);
  assert.deepEqual(await call("add_task", { due: today, title: "test" }, key), { ...r, duplicate: true });
  assert.equal((await call("add_task", { title: "other" }, key, 409)).error, "key_reused");
  assert.equal((await call("add_income", { amount: 1 }, key, 409)).error, "key_reused");
  const fail = setup({ failOn: /UPDATE activity_log/ });
  const err = await fail.call("add_task", { title: "test" }, key, 500);
  assert.equal(err.error, "server_error");
  assert.doesNotMatch(JSON.stringify(err), /D1_ERROR|simulated/);
  assert.equal((await fail.call("add_task", { title: "test" }, key, 409)).error, "in_progress");
  assert.equal(fail.db.prepare("SELECT count(*) AS n FROM tasks").get().n, 1);
  const interrupted = setup({ failOn: /UPDATE activity_log SET entity_id/ });
  interrupted.db.prepare("INSERT INTO checkins (user_email,day,mood,created_at,updated_at) VALUES ('owner',?,1,'a','a')").run(today);
  await interrupted.call("log_checkin", { mood: 2 }, key, 500);
  const detail = JSON.parse(interrupted.db.prepare("SELECT detail_json FROM activity_log WHERE action='mcp_log_checkin'").get().detail_json);
  assert.equal(detail.state, "started");
  assert.equal(detail.before.mood, 1);
  assert.equal(interrupted.db.prepare("SELECT mood FROM checkins").get().mood, 2);
});

test("safe writes reject confirmation keys", async () => {
  const { call, db } = setup();
  assert.equal((await call("add_task", { title: "test" }, "mcp-confirm:" + crypto.randomUUID(), 400)).error, "invalid_key");
  assert.equal(db.prepare("SELECT count(*) AS n FROM activity_log").get().n, 0);
});

test("sleep hours require half-hour steps", async () => {
  const { call, db } = setup();
  assert.equal((await call("log_checkin", { sleep_hours: 6.2 }, "test-key", 400)).error, "invalid_args");
  assert.equal(db.prepare("SELECT count(*) AS n FROM checkins").get().n, 0);
  await call("log_checkin", { sleep_hours: 6.5 }, "test-key");
  assert.equal(db.prepare("SELECT sleep_hours FROM checkins").get().sleep_hours, 6.5);
});

test("strict args and calendar validation before mutation", async () => {
  const { call, db } = setup();
  for (const [name, args] of [
    ["today", { extra: true }], ["constructor", {}], ["list_tasks", { status: "paused" }],
    ["money_summary", { month: "2026-13" }], ["assignments_due", { days: 61 }], ["habits", { days: 0 }],
    ["health", { from: tomorrow, to: today }], ["list_events", { from: "2024-01-01", to: "2025-01-01" }],
    ["add_task", { title: "x", due: "2026-02-31" }], ["add_task", { title: "x".repeat(201) }],
    ["complete_task", { id: "txn_1" }], ["delete_task", { id: "txn_1" }], ["delete_transaction", { id: "tsk_1" }],
    ["delete_health_entry", { id: "skp_1" }], ["delete_skincare_product", { id: "hlt_1" }],
    ["edit_transaction_amount", { id: "tsk_1", amount: 1 }], ["recategorize", { ids: ["txn_1", "txn_1"], category: "Food" }],
    ["add_inbox_note", { text: "x".repeat(1001) }], ["add_expense", { amount: 1, date: tomorrow }],
    ["log_meal", { day: tomorrow, text: "x", slot: "order" }], ["log_meal", { slot: "noon", text: "x".repeat(301) }],
    ["log_checkin", { day: today }], ["log_checkin", { mood: null }], ["log_checkin", { energy: "3" }],
    ["log_skincare", {}], ["log_skincare", { rating: null }], ["log_skincare", { concerns: ["bad"] }],
    ["check_habit", { id: "hab_1", done: false }], ["check_habit", { id: "txn_1" }], ["search_clips", { q: "" }],
    ["search_clips", { q: "x".repeat(101) }], ["log_checkin", { note: "a".repeat(301) }],
    ["log_skincare", { note: "a".repeat(501) }], ["add_income", { amount: 1, note: "a".repeat(201) }],
  ]) await call(name, args, "test-key", 400);
  for (const amount of ["1", 0, -2, 0.001, 1.000000001, 1e6, Infinity]) await call("add_income", { amount }, "test-key", 400);
  assert.match((await call("add_income", { amount: 1, category: "unknown" }, "test-key", 400)).message, /Food.*Other/);
  await call("add_task", { title: "test" }, "short", 400);
  assert.equal(db.prepare("SELECT count(*) AS n FROM activity_log").get().n, 0);
});

test("reads merge cached sources, exclude mail and photo details, and cap large lists", async () => {
  const { db, call } = setup();
  db.prepare("INSERT INTO skin_photos VALUES ('photo_marker','owner',?,'image_marker','note_marker','start',NULL)").run(today);
  db.prepare("INSERT INTO google_feed VALUES ('owner',?,'start')").run(JSON.stringify({
    events: [{ title: "Overlap", start: yesterday, end: tomorrow }, { title: "Outside", start: tomorrow }],
    mail: [{ id: "a", subject: "subject_marker", from: "sender_marker" }] }));
  db.prepare("INSERT INTO events (id,user_email,title,start,end,created_by,created_at,updated_at) VALUES ('evt_a','owner','Event',?,?,'user','start','start')").run(today, tomorrow);
  db.prepare("INSERT INTO study_feed (user_email,json) VALUES ('owner',?)").run(JSON.stringify({
    exams: [{ title: "Exam", date: tomorrow }], tasks: [{ title: "Task", date: today }, { title: "Done", date: today, done: true }, { title: "Later", date: addDays(today, 8) }] }));
  db.prepare("INSERT INTO external_tasks (id,user_email,source,source_id,title,due,synced_at) VALUES ('ex','owner','classroom','a','Late',?,'start')").run(yesterday);
  for (let i = 0; i < 102; i++) {
    db.prepare("INSERT INTO transactions (id,user_email,direction,amount_satang,occurred_at,created_by,created_at,updated_at) VALUES (?,'owner','expense',1,?,'user','start','start')").run("txn_" + i, today);
    db.prepare("INSERT INTO clips (id,user_email,url,platform,title,created_at,updated_at) VALUES (?,'owner',?,'other','Clip',?,?)").run("clip_" + i, "test-" + i, today, today);
  }
  const results = {};
  for (const [method, args] of Object.entries({ today: {}, list_events: { from: today, to: today }, list_transactions: range, money_summary: {},
    list_tasks: {}, get_plan: {}, assignments_due: {}, habits: {}, health: range, skincare: range, search_clips: { q: "clip" } })) {
    results[method] = (await call(method, args)).data;
    assert.doesNotMatch(JSON.stringify(results[method]), /_marker|user_email/);
  }
  assert.deepEqual(results.skincare.photos, { count: 1, days: [today] });
  assert.deepEqual(results.list_events.events.map((e) => e.title), ["Overlap", "Event"]);
  assert.deepEqual(results.today.events, results.list_events.events);
  assert.equal(results.today.next_exam.title, "Exam");
  assert.deepEqual(results.assignments_due.assignments.map((t) => [t.title, t.overdue]), [["Late", true], ["Task", false], ["Exam", false]]);
  assert.equal(results.list_transactions.total, 102);
  assert.equal(results.list_transactions.transactions.length, 100);
  assert.equal(results.list_transactions.truncated, true);
  assert.equal(results.search_clips.clips.length, 20);
  assert.equal(results.search_clips.truncated, true);
});

test("Money OS switch closes all local money operations", async () => {
  const { env, call } = setup();
  Object.assign(env, { MONEY_OS: "on", MONEY_SERVICE_TOKEN: "m".repeat(32), MONEY: { fetch: () => assert.fail() } });
  for (const method of ["money_summary", "list_transactions", "add_expense", "add_income", "recategorize", "delete_transaction", "edit_transaction_amount"])
    assert.equal((await call(method, {}, "test-key", 409)).error, "moved_to_money_os");
  await call("prepare", { method: "delete_transaction", args: { id: "txn_1" } }, undefined, 409);
});
