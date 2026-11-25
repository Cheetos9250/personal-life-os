// Quick Inbox, projects + task board, bills & subscriptions, daily check-in, and their summary numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { bkkDay, addDays } from "../src/life.js";
import { nextDue, monthlyCost, checkinInsights } from "../src/plan.js";

const ME = "me@example.com";
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, {});
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const today = bkkDay();

test("nextDue keeps the day of the month; weekly adds 7 days; yearly adds a year", () => {
  assert.equal(nextDue("2026-01-31", "monthly", 31), "2026-02-28");
  assert.equal(nextDue("2026-02-28", "monthly", 31), "2026-03-31");
  assert.equal(nextDue("2026-12-15", "monthly", 15), "2027-01-15");
  assert.equal(nextDue("2026-11-25", "weekly"), "2026-12-02");
  assert.equal(nextDue("2028-02-29", "yearly", 29), "2029-02-28");
  assert.equal(monthlyCost({ cycle: "yearly", amount_satang: 120000 }), 10000);
});

test("check-in insights compare energy after 7h+ sleep with less", () => {
  const rows = [8, 8, 7.5, 5, 5, 6].map((h, i) => ({ day: `2026-11-0${i + 1}`, sleep_hours: h, energy_am: h >= 7 ? 4 : 2 }));
  const s = checkinInsights(rows);
  assert.equal(s.sleep_avg, 6.6);
  assert.match(s.notes[0], /4\/5 after 7h\+ sleep vs 2\/5/);
  assert.deepEqual(checkinInsights([]).notes, []);
});

test("inbox: add, turn into a task with a project, mark sorted, delete; empty text refused", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/plan/inbox", { text: " " })).status, 400);
  const a = await call(e, "POST", "/api/plan/inbox", { text: "Buy a new charger" });
  assert.equal(a.status, 201); assert.equal(a.body.inbox.length, 1);
  await call(e, "POST", "/api/plan/inbox", { text: "Idea: weekend trip" });
  await call(e, "POST", "/api/plan/inbox", { text: "junk" });
  const pr = await call(e, "POST", "/api/plan/projects", { name: "Portfolio site" });
  const projectId = pr.body.projects[0].id;
  const id = a.body.inbox[0].id;
  const t = await call(e, "POST", `/api/plan/inbox/${id}/task`, { project_id: projectId, due: addDays(today, 2) });
  assert.equal(t.status, 201);
  const task = t.body.tasks.find((x) => x.title === "Buy a new charger");
  assert.equal(task.column, "backlog"); assert.equal(task.project_id, projectId); assert.equal(task.due, addDays(today, 2));
  assert.equal(t.body.inbox.length, 2);
  assert.equal((await call(e, "POST", `/api/plan/inbox/${id}/task`, {})).status, 409, "already sorted");
  const idea = t.body.inbox.find((x) => x.text.startsWith("Idea")).id, junk = t.body.inbox.find((x) => x.text === "junk").id;
  assert.equal((await call(e, "POST", `/api/plan/inbox/${idea}/done`, {})).body.inbox.length, 1);
  assert.equal((await call(e, "DELETE", `/api/plan/inbox/${junk}`, {})).body.inbox.length, 0);
  assert.equal((await call(e, "POST", `/api/plan/inbox/nope/task`, { project_id: "prj_x" })).status, 404);
  // The new task shows on Today like any other task.
  assert.ok((await call(e, "GET", "/api/today")).body.tasks.some((x) => x.title === "Buy a new charger"));
});

test("board: create in a column, move Backlog → Doing → Done, link a goal, project progress, delete project keeps tasks", async () => {
  const e = env(makeD1());
  const g = await call(e, "POST", "/api/goals", { title: "Save 50,000 THB" });
  const goalId = g.body.goal.id;
  assert.equal((await call(e, "POST", "/api/plan/projects", { name: "Side gig", goal_id: "goal_nope" })).status, 400);
  const pr = await call(e, "POST", "/api/plan/projects", { name: "Side gig", goal_id: goalId });
  const projectId = pr.body.projects[0].id;
  assert.equal(pr.body.projects[0].goal_id, goalId);
  assert.equal((await call(e, "POST", "/api/plan/tasks", { title: "x", column: "later" })).status, 400);
  assert.equal((await call(e, "POST", "/api/plan/tasks", { title: "x", due: "tomorrow" })).status, 400);
  let r = await call(e, "POST", "/api/plan/tasks", { title: "Make price list", project_id: projectId });
  await call(e, "POST", "/api/plan/tasks", { title: "Post on IG", project_id: projectId, column: "doing" });
  const tid = r.body.tasks.find((x) => x.title === "Make price list").id;
  r = await call(e, "PATCH", `/api/plan/tasks/${tid}`, { column: "doing", goal_id: goalId });
  let t = r.body.tasks.find((x) => x.id === tid);
  assert.equal(t.column, "doing"); assert.equal(t.status, "in_progress"); assert.equal(t.goal_id, goalId);
  r = await call(e, "PATCH", `/api/plan/tasks/${tid}`, { column: "done" });
  t = r.body.tasks.find((x) => x.id === tid);
  assert.equal(t.column, "done"); assert.ok(t.completed_at);
  assert.equal(r.body.projects[0].tasks_total, 2); assert.equal(r.body.projects[0].progress, 50);
  r = await call(e, "PATCH", `/api/plan/tasks/${tid}`, { column: "backlog" });
  assert.equal(r.body.tasks.find((x) => x.id === tid).completed_at, null);
  // Paused tasks (old status) sit in Backlog, and moving within Backlog leaves the status alone.
  const old = await call(e, "POST", "/api/tasks", { title: "Old paused task" });
  await call(e, "POST", `/api/tasks/${old.body.id}/action`, { action: "pause" });
  r = await call(e, "PATCH", `/api/plan/tasks/${old.body.id}`, { column: "backlog", title: "Old paused task (renamed)" });
  t = r.body.tasks.find((x) => x.id === old.body.id);
  assert.equal(t.status, "paused"); assert.equal(t.column, "backlog");
  assert.equal((await call(e, "DELETE", `/api/plan/projects/${projectId}`, {})).status, 428);
  r = await call(e, "DELETE", `/api/plan/projects/${projectId}`, { confirm: true });
  assert.equal(r.body.projects.length, 0);
  assert.ok(r.body.tasks.filter((x) => x.title !== "Old paused task (renamed)").every((x) => x.project_id === null));
  assert.equal(r.body.tasks.length, 3, "tasks are kept");
});

test("other users' projects and goals cannot be linked", async () => {
  const db = makeD1();
  const other = { ...env(db), DEV_EMAIL: "other@example.com" };
  const pr = await call(other, "POST", "/api/plan/projects", { name: "Theirs" });
  const e = env(db);
  assert.equal((await call(e, "POST", "/api/plan/tasks", { title: "x", project_id: pr.body.projects[0].id })).status, 400);
  assert.equal((await call(e, "GET", "/api/plan")).body.projects.length, 0);
  assert.equal((await call(e, "PATCH", `/api/plan/projects/${pr.body.projects[0].id}`, { name: "mine" })).status, 404);
});

test("bills: add, due-soon reminder, paid saves one expense in Money and moves on, double tap refused, skip, delete", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/bills", { name: "Spotify", amount: 0, next_due: today })).status, 400);
  assert.equal((await call(e, "POST", "/api/bills", { name: "Spotify", amount: 69, next_due: "soon" })).status, 400);
  let r = await call(e, "POST", "/api/bills", { name: "Spotify", amount: 69, next_due: addDays(today, 2) });
  assert.equal(r.status, 201);
  const b = r.body.bills[0];
  assert.equal(b.state, "due_soon"); assert.equal(b.remind_days, 3); assert.equal(b.cycle, "monthly");
  assert.equal(b.category, "Other", "falls back when the user has no Bills category");
  await call(e, "POST", "/api/bills", { name: "Internet", amount: 599, next_due: addDays(today, 20) });
  r = await call(e, "POST", "/api/bills", { name: "Claude", amount: 7200, cycle: "yearly", next_due: addDays(today, -1) });
  assert.equal(r.body.bills.find((x) => x.name === "Claude").state, "overdue");
  assert.equal(r.body.due_soon, 2);
  assert.equal(r.body.monthly_total_thb, 69 + 599 + 600);

  const sum = await call(e, "GET", "/api/summary");
  assert.deepEqual(sum.body.today.bills_due.map((x) => x.name).sort(), ["Claude", "Spotify"]);

  assert.equal((await call(e, "POST", `/api/bills/${b.id}/pay`, { due: "2000-01-01" })).status, 409);
  r = await call(e, "POST", `/api/bills/${b.id}/pay`, { due: b.next_due });
  assert.equal(r.status, 200); assert.ok(r.body.transaction_id);
  const paid = r.body.bills.find((x) => x.id === b.id);
  assert.equal(paid.next_due, nextDue(b.next_due, "monthly", Number(b.next_due.slice(8))));
  assert.equal(paid.last_paid_at, today, "a bill paid before its date is recorded today");
  assert.equal((await call(e, "POST", `/api/bills/${b.id}/pay`, { due: b.next_due })).status, 409, "double tap");
  const month = await call(e, "GET", "/api/transactions");
  const spotify = month.body.transactions.filter((t) => t.description === "Spotify");
  assert.equal(spotify.length, 1); assert.equal(spotify[0].amount_thb, 69); assert.equal(spotify[0].direction, "expense");

  const claude = r.body.bills.find((x) => x.name === "Claude");
  r = await call(e, "POST", `/api/bills/${claude.id}/pay`, { due: claude.next_due, amount: 7350 });
  assert.equal((await call(e, "GET", `/api/transactions?month=${addDays(today, -1).slice(0, 7)}`)).body.transactions.find((t) => t.description === "Claude").occurred_at, addDays(today, -1), "overdue bill is dated on its due day");
  const net = r.body.bills.find((x) => x.name === "Internet");
  r = await call(e, "POST", `/api/bills/${net.id}/skip`, { due: net.next_due });
  assert.equal(r.body.bills.find((x) => x.id === net.id).next_due, nextDue(net.next_due, "monthly", Number(net.next_due.slice(8))));
  assert.equal((await call(e, "GET", "/api/transactions")).body.transactions.filter((t) => t.description === "Internet").length, 0, "skip saves no entry");
  r = await call(e, "PATCH", `/api/bills/${net.id}`, { active: false, amount: 650 });
  assert.equal(r.body.bills.find((x) => x.id === net.id).state, "paused");
  assert.equal((await call(e, "DELETE", `/api/bills/${net.id}`, {})).status, 428);
  r = await call(e, "DELETE", `/api/bills/${net.id}`, { confirm: true });
  assert.equal(r.body.bills.length, 2);
  const week = (await call(e, "GET", "/api/summary")).body.week;
  assert.equal(week.bills_paid, 1 + (addDays(today, -1) >= week.from ? 1 : 0));
});

test("check-in: morning and evening fill the same day, validation, last 7 days only, summary averages", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "PUT", "/api/checkin", { mood: 6 })).status, 400);
  assert.equal((await call(e, "PUT", "/api/checkin", { sleep_hours: 30 })).status, 400);
  assert.equal((await call(e, "PUT", "/api/checkin", { water: 2.5 })).status, 400);
  assert.equal((await call(e, "PUT", "/api/checkin", { mood: 3, day: addDays(today, -7) })).status, 400);
  assert.equal((await call(e, "PUT", "/api/checkin", { mood: 3, day: addDays(today, 1) })).status, 400);
  let r = await call(e, "PUT", "/api/checkin", { sleep_hours: 7.3, sleep_quality: 4, energy_am: 4 });
  assert.equal(r.status, 200);
  assert.equal(r.body.today_checkin.sleep_hours, 7.5, "rounded to half hours");
  r = await call(e, "PUT", "/api/checkin", { mood: 5, energy: 3, water: 6 });
  const c = r.body.today_checkin;
  assert.deepEqual([c.sleep_hours, c.sleep_quality, c.energy_am, c.mood, c.energy, c.water], [7.5, 4, 4, 5, 3, 6], "evening keeps the morning answers");
  r = await call(e, "PUT", "/api/checkin", { mood: null });
  assert.equal(r.body.today_checkin.mood, null);
  await call(e, "PUT", "/api/checkin", { day: addDays(today, -1), mood: 3, energy_am: 2, sleep_hours: 5, water: 4 });
  const s = await call(e, "GET", "/api/summary");
  assert.equal(s.body.today.checkin.water, 6);
  assert.equal(s.body.week.checkin_days, 2);
  assert.equal(s.body.week.sleep_avg, 6.3); assert.equal(s.body.week.energy_avg, 3); assert.equal(s.body.week.water_avg, 5);
  assert.equal((await call(e, "GET", "/api/checkin")).body.days.length, 2);
});

test("summary counts inbox, doing and done tasks; export includes the new tables", async () => {
  const e = env(makeD1());
  await call(e, "POST", "/api/plan/inbox", { text: "call the bank" });
  await call(e, "POST", "/api/plan/tasks", { title: "Write report", column: "doing" });
  await call(e, "POST", "/api/plan/tasks", { title: "Shipped", column: "done" });
  const s = (await call(e, "GET", "/api/summary")).body;
  assert.equal(s.today.inbox_open, 1); assert.deepEqual(s.today.doing, ["Write report"]);
  assert.equal(s.week.tasks_done, 1);
  assert.ok(s.week.mood_avg === null, "journal mood average is unchanged");
  const url = new URL("http://localhost/api/export");
  const res = await handleApi(new Request(url), e, url, {});
  const out = JSON.parse(await res.text());
  for (const t of ["inbox_notes", "projects", "bills", "checkins"]) assert.ok(Array.isArray(out[t]), t);
  assert.equal(out.inbox_notes.length, 1);
});

test("migration 0012 only adds tables and columns", () => {
  const sql = readFileSync(new URL("../migrations/0012_plan.sql", import.meta.url), "utf8").replace(/--.*$/gm, "");
  assert.doesNotMatch(sql, /\b(DROP|DELETE|UPDATE)\b/i);
  assert.match(sql, /ALTER TABLE tasks ADD COLUMN project_id/);
});
