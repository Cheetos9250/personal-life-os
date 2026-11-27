// Monthly budgets: validation, progress per category, Telegram warnings at 80% and 100% (once each per month).
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { runNotifications, bkkClock } from "../src/telegram.js";
import { budgetState, budgetAlerts } from "../src/budgets.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = "4242";
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined }), e, url, {});
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const spend = (e, amount, category = "Food") => call(e, "POST", "/api/transactions", { amount, category, description: "x" });
const month = bkkClock().day.slice(0, 7);
const tgFake = () => { const sent = []; const f = async (url, init) => { const m = String(url).split("/").pop(); if (m === "sendMessage") sent.push(JSON.parse(init.body).text); return new Response(JSON.stringify({ ok: true, result: {} })); }; f.sent = sent; return f; };

test("budgetState thresholds", () => {
  assert.deepEqual([0, 79, 80, 99, 100, 250].map(budgetState), ["ok", "ok", "warn", "warn", "over", "over"]);
});

test("budgets: validation, progress, remove, other categories untouched", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/budgets", { category: "Nope", limit: 100 })).status, 400);
  assert.equal((await call(e, "POST", "/api/budgets", { category: "Food", limit: 0 })).status, 400);
  assert.equal((await call(e, "POST", "/api/budgets", { category: "Food", limit: "abc" })).status, 400);
  assert.equal((await call(e, "POST", "/api/budgets", { category: "Food", limit: 1000 })).status, 201);
  await spend(e, 850); await spend(e, 70, "Transport");
  let r = (await call(e, "GET", "/api/budgets")).body;
  assert.equal(r.budgets.length, 1);
  assert.deepEqual([r.budgets[0].spent_thb, r.budgets[0].pct, r.budgets[0].state, r.budgets[0].remaining_thb], [850, 85, "warn", 150]);
  assert.equal(r.unbudgeted_thb, 70);
  r = (await call(e, "POST", "/api/budgets", { category: "Food", limit: "2,000" })).body; // upsert
  assert.equal(r.budgets.length, 1); assert.equal(r.budgets[0].state, "ok");
  assert.equal((await call(e, "DELETE", "/api/budgets/Transport", {})).status, 404);
  r = (await call(e, "DELETE", "/api/budgets/Food", {})).body;
  assert.equal(r.budgets.length, 0);
  // the spending itself is not touched
  assert.equal((await call(e, "GET", `/api/transactions?month=${month}`)).body.expense_thb, 920);
});

test("budgets: other months show their own spending; only own user's budgets", async () => {
  const e = env(makeD1());
  await call(e, "POST", "/api/budgets", { category: "Food", limit: 100 });
  await e.DB.prepare("INSERT INTO budgets (user_email,category,limit_satang,created_at,updated_at) VALUES ('other@x.com','Food',100,'x','x')").run();
  await spend(e, 100);
  assert.equal((await call(e, "GET", "/api/budgets?month=2000-01")).body.budgets[0].spent_thb, 0);
  const r = (await call(e, "GET", "/api/budgets")).body;
  assert.equal(r.budgets.length, 1); assert.equal(r.budgets[0].state, "over");
});

test("budget alerts: 80% once, 100% once more, nothing below 80%, no repeat on later ticks", async () => {
  const db = makeD1(), e = env(db);
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, CHAT, "x").run();
  await call(e, "POST", "/api/budgets", { category: "Food", limit: 1000 });
  const now = Date.parse(`${bkkClock().day}T10:00:00+07:00`), f = tgFake();
  await spend(e, 700);
  await runNotifications(e, ME, { now, fetchImpl: f });
  assert.ok(!f.sent.some((t) => /Budget/.test(t)));
  await spend(e, 100);
  await runNotifications(e, ME, { now, fetchImpl: f });
  assert.equal(f.sent.filter((t) => /Budget 80% used: Food/.test(t)).length, 1);
  await runNotifications(e, ME, { now: now + 15 * 60000, fetchImpl: f });
  assert.equal(f.sent.filter((t) => /Budget/.test(t)).length, 1, "no repeat");
  await spend(e, 300);
  await runNotifications(e, ME, { now: now + 30 * 60000, fetchImpl: f });
  assert.equal(f.sent.filter((t) => /Budget over: Food/.test(t)).length, 1);
  await runNotifications(e, ME, { now: now + 45 * 60000, fetchImpl: f });
  assert.equal(f.sent.filter((t) => /Budget/.test(t)).length, 2);
});

test("budgetAlerts: jumping straight past 100% sends only the over message", async () => {
  const e = env(makeD1());
  await call(e, "POST", "/api/budgets", { category: "Food", limit: 100 });
  await spend(e, 150);
  const a = await budgetAlerts(e.DB, ME, bkkClock().day);
  assert.equal(a.length, 1); assert.match(a[0].key, /:over$/);
});
