// Savings goals: validation, deposits/withdrawals, suggested monthly amount, deadline reminder, isolation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { goalView, savingsAlerts } from "../src/savings.js";
import { runNotifications, bkkClock } from "../src/telegram.js";
import { addDays } from "../src/life.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35);
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined }), e, url, {});
  return { status: res.status, body: JSON.parse(await res.text()) };
}
const today = bkkClock().day;

test("goalView: percent, remaining, suggested per month (rounded up), done and overdue", () => {
  const g = { id: "x", name: "T", target_satang: 1000000, deadline: "2030-07-01" };
  const v = goalView(g, 200000, "2030-01-01"); // 181 days ≈ 6 months
  assert.equal(v.pct, 20); assert.equal(v.remaining_thb, 8000); assert.equal(v.suggested_monthly_thb, 1333.34);
  assert.equal(goalView(g, 1000000, "2030-01-01").state, "done");
  assert.equal(goalView(g, 1, "2031-01-01").state, "overdue");
  assert.equal(goalView({ ...g, deadline: null }, 0, "2030-01-01").suggested_monthly_thb, null);
  assert.equal(goalView(g, 5, "2030-06-30").suggested_monthly_thb, 9999.95, "last month: all that remains");
});

test("savings: create, validate, deposit, withdraw, cannot go below zero, edit, delete needs confirm", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/savings", { name: " ", target: 100 })).status, 400);
  assert.equal((await call(e, "POST", "/api/savings", { name: "A", target: 0 })).status, 400);
  assert.equal((await call(e, "POST", "/api/savings", { name: "A", target: 100, deadline: "nope" })).status, 400);
  let r = await call(e, "POST", "/api/savings", { name: "Tuition", target: "30,000", deadline: addDays(today, 90), saved: 5000 });
  assert.equal(r.status, 201);
  const id = r.body.goals[0].id; assert.equal(r.body.goals[0].saved_thb, 5000);
  assert.ok(r.body.goals[0].suggested_monthly_thb > 0);
  r = await call(e, "POST", `/api/savings/${id}/deposit`, { amount: 2500.5 });
  assert.equal(r.body.goals[0].saved_thb, 7500.5);
  assert.equal((await call(e, "POST", `/api/savings/${id}/deposit`, { amount: -9000 })).status, 400);
  assert.equal((await call(e, "POST", `/api/savings/${id}/deposit`, { amount: 0 })).status, 400);
  assert.equal((await call(e, "POST", `/api/savings/${id}/deposit`, { amount: 5, day: addDays(today, 1) })).status, 400);
  r = await call(e, "POST", `/api/savings/${id}/deposit`, { amount: -500.5 });
  assert.equal(r.body.goals[0].saved_thb, 7000);
  r = await call(e, "PATCH", `/api/savings/${id}`, { target: 7000 });
  assert.equal(r.body.goals[0].done, true); assert.equal(r.body.goals[0].suggested_monthly_thb, null);
  assert.equal((await call(e, "DELETE", `/api/savings/${id}`, {})).status, 428);
  assert.equal((await call(e, "DELETE", `/api/savings/${id}`, { confirm: true })).body.goals.length, 0);
  assert.equal((await call(e, "POST", `/api/savings/${id}/deposit`, { amount: 1 })).status, 404);
});

test("savings: deposits are not transactions; another user's goal is invisible", async () => {
  const db = makeD1(), e = env(db);
  const id = (await call(e, "POST", "/api/savings", { name: "Laptop", target: 1000, saved: 100 })).body.goals[0].id;
  assert.equal((await call(e, "GET", `/api/transactions?month=${today.slice(0, 7)}`)).body.transactions.length, 0);
  await db.prepare("INSERT INTO savings_goals (id,user_email,name,target_satang,created_at,updated_at) VALUES ('sav_o','o@x.com','Other',100,'x','x')").run();
  const r = (await call(e, "GET", "/api/savings")).body;
  assert.deepEqual(r.goals.map((g) => g.id), [id]);
  assert.equal((await call(e, "POST", "/api/savings/sav_o/deposit", { amount: 1 })).status, 404);
});

test("savings: deadline reminder within 7 days, once, not for reached or far goals", async () => {
  const db = makeD1(), e = env(db);
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, "42", "x").run();
  await call(e, "POST", "/api/savings", { name: "Soon", target: 1000, deadline: addDays(today, 3), saved: 400 });
  await call(e, "POST", "/api/savings", { name: "Far", target: 1000, deadline: addDays(today, 60) });
  await call(e, "POST", "/api/savings", { name: "Done", target: 100, deadline: addDays(today, 2), saved: 100 });
  const a = await savingsAlerts(db, ME, today);
  assert.equal(a.length, 1); assert.match(a[0].text, /Soon: 3 days left, ฿400 of ฿1,000 saved/);
  const sent = [], f = async (u, i) => { if (String(u).endsWith("sendMessage")) sent.push(JSON.parse(i.body).text); return new Response(JSON.stringify({ ok: true, result: {} })); };
  const now = Date.parse(`${today}T10:00:00+07:00`);
  await runNotifications(e, ME, { now, fetchImpl: f }); await runNotifications(e, ME, { now: now + 900000, fetchImpl: f });
  assert.equal(sent.filter((t) => /Soon/.test(t)).length, 1);
});
