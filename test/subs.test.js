// Subscriptions: month-over-month comparison, snapshots, monthly Telegram line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { diffItems, billCompare, subsAlert } from "../src/subs.js";
import { runNotifications, bkkClock } from "../src/telegram.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35);
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined }), e, url, {});
  return { status: res.status, body: JSON.parse(await res.text()) };
}
const today = bkkClock().day, month = today.slice(0, 7);
const last = (() => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
const seed = (db, items) => db.prepare("INSERT OR REPLACE INTO bill_snapshots (user_email,month,total_satang,items_json,updated_at) VALUES (?,?,?,?,'x')").bind(ME, last, items.reduce((a, x) => a + x.m, 0), JSON.stringify(items)).run();

test("diffItems: added, removed, price up/down", () => {
  const d = diffItems([{ id: "a", name: "Netflix", m: 41900 }, { id: "b", name: "Gym", m: 90000 }, { id: "c", name: "Net", m: 59900 }],
    [{ id: "a", name: "Netflix", m: 44900 }, { id: "c", name: "Net", m: 49900 }, { id: "d", name: "Spotify", m: 12900 }]);
  assert.deepEqual(d.map((x) => `${x.kind}:${x.name}`).sort(), ["added:Spotify", "price_down:Net", "price_up:Netflix", "removed:Gym"]);
});

test("compare: no last-month data yet → null delta; snapshot saved for this month", async () => {
  const e = env(makeD1());
  await call(e, "POST", "/api/bills", { name: "Netflix", amount: 419, cycle: "monthly", next_due: today });
  const c = (await call(e, "GET", "/api/bills")).body.compare;
  assert.equal(c.delta_thb, null); assert.equal(c.total_thb, 419); assert.equal(c.yearly_thb, 5028);
  assert.deepEqual(c.history, [{ month, total_thb: 419 }]);
});

test("compare: vs last month's snapshot, yearly bill counts 1/12, paused bill drops out", async () => {
  const db = makeD1(), e = env(db);
  const n = (await call(e, "POST", "/api/bills", { name: "Netflix", amount: 449, cycle: "monthly", next_due: today })).body.bills[0].id;
  await call(e, "POST", "/api/bills", { name: "iCloud", amount: 1200, cycle: "yearly", next_due: today });
  await seed(db, [{ id: n, name: "Netflix", m: 41900 }, { id: "gone", name: "Gym", m: 90000 }]);
  const c = (await call(e, "GET", "/api/bills")).body.compare;
  assert.equal(c.total_thb, 549); assert.equal(c.last_total_thb, 1319); assert.equal(c.delta_thb, -770);
  assert.deepEqual(c.changes.map((x) => x.kind).sort(), ["added", "price_up", "removed"]);
  await call(e, "PATCH", `/api/bills/${n}`, { active: false });
  assert.equal((await call(e, "GET", "/api/bills")).body.compare.total_thb, 100);
});

test("subsAlert: none without last month; one line with it; sent once per month", async () => {
  const db = makeD1(), e = env(db);
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, "42", "x").run();
  const id = (await call(e, "POST", "/api/bills", { name: "Netflix", amount: 449, cycle: "monthly", next_due: "2099-01-01" })).body.bills[0].id;
  assert.equal(await subsAlert(db, ME, today), null);
  await seed(db, [{ id, name: "Netflix", m: 41900 }]);
  const a = await subsAlert(db, ME, today);
  assert.equal(a.key, `subs:${month}`); assert.match(a.text, /up ฿30 from last month/); assert.match(a.text, /Netflix ฿419→฿449/);
  const sent = [], f = async (u, i) => { if (String(u).endsWith("sendMessage")) sent.push(JSON.parse(i.body).text); return new Response(JSON.stringify({ ok: true, result: {} })); };
  const now = Date.parse(`${today}T10:00:00+07:00`);
  await runNotifications(e, ME, { now, fetchImpl: f }); await runNotifications(e, ME, { now: now + 900000, fetchImpl: f });
  assert.equal(sent.filter((t) => /Subscriptions this month/.test(t)).length, 1);
});
