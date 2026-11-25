// Habits, journal, long-term goals, skincare and the daily/weekly summary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { streaks, bkkDay, addDays } from "../src/life.js";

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

test("streaks: current streak ends today or yesterday; best is the longest run", () => {
  const t = "2026-11-24";
  assert.deepEqual(streaks(["2026-11-22", "2026-11-23", "2026-11-24"], t), { streak: 3, best: 3 });
  assert.deepEqual(streaks(["2026-11-22", "2026-11-23"], t), { streak: 2, best: 2 });
  assert.deepEqual(streaks(["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-22"], t), { streak: 0, best: 4 });
  assert.deepEqual(streaks([], t), { streak: 0, best: 0 });
});

test("habits: create, tick today and yesterday, untick, streak, last-7-days only, archive needs confirm", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/habits", { name: "  " })).status, 400);
  const c = await call(e, "POST", "/api/habits", { name: "Drink 2L water" });
  assert.equal(c.status, 201);
  const id = c.body.habits[0].id;
  await call(e, "POST", `/api/habits/${id}/check`, { day: addDays(today, -1) });
  let r = await call(e, "POST", `/api/habits/${id}/check`, { day: today });
  assert.equal(r.body.habits[0].streak, 2);
  assert.deepEqual(r.body.habits[0].done, [addDays(today, -1), today]);
  assert.equal(r.body.week.length, 7);
  r = await call(e, "POST", `/api/habits/${id}/check`, { day: today, done: false });
  assert.equal(r.body.habits[0].streak, 1, "yesterday still counts until today ends");
  assert.equal((await call(e, "POST", `/api/habits/${id}/check`, { day: addDays(today, -7) })).status, 400);
  assert.equal((await call(e, "POST", `/api/habits/${id}/check`, { day: addDays(today, 1) })).status, 400);
  assert.equal((await call(e, "DELETE", `/api/habits/${id}`, {})).status, 428);
  r = await call(e, "DELETE", `/api/habits/${id}`, { confirm: true });
  assert.equal(r.body.habits.length, 0);
});

test("journal: write with mood, search, edit, validate, soft delete", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/journal", { text: "" })).status, 400);
  assert.equal((await call(e, "POST", "/api/journal", { text: "x", mood: 9 })).status, 400);
  assert.equal((await call(e, "POST", "/api/journal", { text: "x", day: addDays(today, 1) })).status, 400);
  const a = await call(e, "POST", "/api/journal", { text: "Good day, finished the accounting review", mood: 4 });
  assert.equal(a.status, 201); assert.equal(a.body.entry.day, today); assert.equal(a.body.entry.mood, 4);
  await call(e, "POST", "/api/journal", { text: "Tired 100%_ok", day: addDays(today, -2) });
  assert.equal((await call(e, "GET", "/api/journal?q=accounting")).body.entries.length, 1);
  assert.equal((await call(e, "GET", "/api/journal?q=%25")).body.entries.length, 1, "LIKE wildcards are escaped");
  const ed = await call(e, "PATCH", `/api/journal/${a.body.entry.id}`, { text: "Edited", mood: null });
  assert.equal(ed.body.entry.text, "Edited"); assert.equal(ed.body.entry.mood, null);
  assert.equal((await call(e, "DELETE", `/api/journal/${a.body.entry.id}`, {})).status, 428);
  await call(e, "DELETE", `/api/journal/${a.body.entry.id}`, { confirm: true });
  assert.equal((await call(e, "GET", "/api/journal")).body.entries.length, 1);
});

test("goals: steps drive progress, manual progress without steps, status changes, delete", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/goals", { title: "" })).status, 400);
  assert.equal((await call(e, "POST", "/api/goals", { title: "x", target_date: "2026-13-40" })).status, 400);
  const g = await call(e, "POST", "/api/goals", { title: "Save 50,000 THB", why: "Emergency fund", target_date: "2027-06-30", steps: [{ text: "Open savings" }, { text: "Save 5,000/month" }] });
  assert.equal(g.status, 201); assert.equal(g.body.goal.progress, 0);
  const id = g.body.goal.id;
  let r = await call(e, "PATCH", `/api/goals/${id}`, { steps: [{ text: "Open savings", done: true }, { text: "Save 5,000/month" }] });
  assert.equal(r.body.goal.progress, 50);
  const m = await call(e, "POST", "/api/goals", { title: "Read 12 books", progress: 25 });
  assert.equal(m.body.goal.progress, 25);
  assert.equal((await call(e, "PATCH", `/api/goals/${m.body.goal.id}`, { progress: 101 })).status, 400);
  r = await call(e, "PATCH", `/api/goals/${m.body.goal.id}`, { status: "done" });
  assert.equal(r.body.goal.status, "done");
  const list = (await call(e, "GET", "/api/goals")).body.goals;
  assert.equal(list[0].status, "active", "active goals first");
  await call(e, "DELETE", `/api/goals/${id}`, { confirm: true });
  assert.equal((await call(e, "GET", "/api/goals")).body.goals.length, 1);
});

test("skincare: products, daily routine log merges fields, concerns filtered, photos validated and private", async () => {
  const db = makeD1(); const e = env(db);
  assert.equal((await call(e, "POST", "/api/skin/products", { name: "x", kind: "potion" })).status, 400);
  const p = await call(e, "POST", "/api/skin/products", { name: "Gentle cleanser", kind: "cleanser", slot: "both", opened_at: today });
  assert.equal(p.status, 201);
  const off = await call(e, "PATCH", `/api/skin/products/${p.body.product.id}`, { active: false });
  assert.equal(off.body.product.active, false);
  let l = await call(e, "PUT", "/api/skin/log", { am: true, rating: 3, concerns: ["acne", "bogus"] });
  assert.deepEqual(l.body.log, { day: today, am: true, pm: false, rating: 3, concerns: ["acne"], note: null });
  l = await call(e, "PUT", "/api/skin/log", { pm: true, note: "less red" });
  assert.equal(l.body.log.am, true, "fields not sent are kept"); assert.equal(l.body.log.pm, true); assert.equal(l.body.log.rating, 3);
  assert.equal((await call(e, "PUT", "/api/skin/log", { rating: 6 })).status, 400);
  assert.equal((await call(e, "POST", "/api/skin/photos", { image: "data:text/html;base64,PHNjcmlwdD4=" })).status, 400);
  assert.equal((await call(e, "POST", "/api/skin/photos", { image: "data:image/jpeg;base64,abc\"onerror" })).status, 400);
  const ph = await call(e, "POST", "/api/skin/photos", { image: "data:image/jpeg;base64,/9j/4AAQ", note: "front" });
  assert.equal(ph.status, 201);
  const s = await call(e, "GET", "/api/skin");
  assert.equal(s.body.photos.length, 1); assert.equal(s.body.photos[0].image, undefined, "list never ships image data");
  assert.equal(s.body.today_log.pm, true);
  assert.equal((await call(e, "GET", `/api/skin/photos/${ph.body.photo.id}`)).body.image, "data:image/jpeg;base64,/9j/4AAQ");
  await call(e, "DELETE", `/api/skin/photos/${ph.body.photo.id}`, { confirm: true });
  assert.equal((await call(e, "GET", `/api/skin/photos/${ph.body.photo.id}`)).status, 404);
});

test("summary: today and last 7 days vs the week before across money, clips, habits, journal, goals, skin", async () => {
  const db = makeD1(); const e = env(db);
  await call(e, "POST", "/api/transactions", { amount: 120, category: "Food", occurred_at: today });
  await call(e, "POST", "/api/transactions", { amount: 80, category: "Transport", occurred_at: addDays(today, -3) });
  await call(e, "POST", "/api/transactions", { amount: 50, category: "Food", occurred_at: addDays(today, -9) });
  const h = await call(e, "POST", "/api/habits", { name: "Run" });
  await call(e, "POST", `/api/habits/${h.body.habits[0].id}/check`, { day: today });
  await call(e, "POST", "/api/journal", { text: "ok", mood: 4 });
  await call(e, "POST", "/api/goals", { title: "G", progress: 40 });
  await call(e, "PUT", "/api/skin/log", { am: true, pm: true, rating: 4 });
  await call(e, "PUT", "/api/skin/log", { day: addDays(today, -8), rating: 2 });
  const s = (await call(e, "GET", "/api/summary")).body;
  assert.equal(s.today.spend_thb, 120);
  assert.equal(s.today.habits_done, 1); assert.equal(s.today.habits_total, 1);
  assert.equal(s.today.journal_written, true);
  assert.deepEqual(s.today.skin, { am: true, pm: true, rating: 4 });
  assert.equal(s.week.spend_thb, 200); assert.equal(s.week.spend_prev_thb, 50);
  assert.equal(s.week.top_categories[0].category, "Food");
  assert.equal(s.week.habits[0].streak, 1); assert.equal(s.week.habit_rate, 14);
  assert.equal(s.week.mood_avg, 4); assert.equal(s.week.goals_avg_progress, 40);
  assert.equal(s.week.skin_rating_avg, 4); assert.equal(s.week.skin_rating_prev_avg, 2); assert.equal(s.week.skin_routine_days, 1);
  assert.equal(s.week.clips_unwatched, 0);
});

test("life data is per user and included in the export", async () => {
  const db = makeD1();
  await call(env(db), "POST", "/api/journal", { text: "mine" });
  const other = { ...env(db), DEV_EMAIL: "other@example.com" };
  assert.equal((await call(other, "GET", "/api/journal")).body.entries.length, 0);
  const url = new URL("http://localhost/api/export");
  const res = await handleApi(new Request(url), env(db), url, {});
  const out = JSON.parse(await res.text());
  for (const t of ["habits", "habit_checks", "journal_entries", "goals", "skin_products", "skin_logs", "skin_photos"]) assert.ok(Array.isArray(out[t]), t);
  assert.equal(out.journal_entries.length, 1);
});

test("skin trend: needs 4 ratings; compares older half with newer half", async () => {
  const { skinTrend } = await import("../public/life.js");
  assert.equal(skinTrend([{ rating: 3 }, { rating: 4 }]).label, "Not enough ratings yet");
  assert.equal(skinTrend([2, 2, 3, 4, 4].map((rating) => ({ rating }))).label, "Improving");
  assert.equal(skinTrend([4, 4, 3, 2].map((rating) => ({ rating }))).label, "Getting worse");
  assert.equal(skinTrend([3, null, 3, 3, 3].map((rating) => ({ rating }))).label, "Steady");
});

test("service worker caches the new modules and the shell wires the Life and Progress views", async () => {
  const { readFileSync } = await import("node:fs");
  const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  for (const f of ["/life.js", "/summary.js"]) assert.ok(sw.includes(`"${f}"`), f);
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  for (const id of ["view-life", "view-progress", "glance", "habitList", "journalList", "goalList", "skinChart", "productList"]) assert.ok(html.includes(`id="${id}"`), id);
});
