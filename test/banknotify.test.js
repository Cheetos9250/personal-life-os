// Bank notifications from the Android (Termux) script → one income/expense row, by rules, deduped and linked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { parseBankNotification, redact } from "../src/banknotify.js";

const FX = JSON.parse(readFileSync(new URL("./fixtures/bank-notifications.json", import.meta.url), "utf8"));
const ME = "me@example.com", TOKEN = "b".repeat(40);
const mk = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", QUICK_ADD_TOKEN: TOKEN });
const post = async (env, body, path = "/api/quick-add") => {
  const res = await worker.fetch(new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "x-requested-with": "plos" }, body: JSON.stringify(body) }), env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
};
const rows = async (db) => (await db.prepare("SELECT id,direction,amount_satang AS a,occurred_at,description,reference,created_by,deleted_at FROM transactions ORDER BY created_at").all()).results;
const key = (i) => (i.toString(16).padStart(2, "0")).repeat(16);
const NOW = Date.parse("2026-11-27T12:00:00Z");

test("parser: every made-up example gives the expected direction, amount, counterparty or refusal", () => {
  for (const c of FX.cases) {
    const r = parseBankNotification({ ...c, posted_at: "2026-11-27T10:00:00+07:00" }, { now: NOW });
    if (c.expect.reason) { assert.equal(r.ok, false, c.text); assert.equal(r.reason, c.expect.reason, c.text); continue; }
    assert.equal(r.ok, true, c.text);
    assert.equal(r.direction, c.expect.direction, c.text);
    assert.equal(r.amount, c.expect.amount, c.text);
    if (c.expect.counterparty) assert.equal(r.counterparty, c.expect.counterparty, c.text);
    if (c.expect.category) assert.equal(r.category, c.expect.category, c.text);
    assert.equal(r.occurred_at, "2026-11-27");
    // Never keeps a balance or account digits in what is stored.
    assert.doesNotMatch(String(r.counterparty || ""), /\d{4}/);
  }
});

test("redact removes balances, account numbers and phone numbers but keeps the amount", () => {
  for (const c of FX.redact) {
    const out = redact(c.in);
    for (const a of c.absent) assert.ok(!out.includes(a), `${a} left in: ${out}`);
    for (const p of c.present) assert.ok(out.includes(p), `${p} missing in: ${out}`);
  }
});

test("day: Bangkok day of the notification; future or very old time falls back to today", () => {
  const n = { title: "K PLUS", text: "เงินเข้า 10.00 บาท จาก A" };
  assert.equal(parseBankNotification({ ...n, posted_at: "2026-11-26T23:30:00+07:00" }, { now: NOW }).occurred_at, "2026-11-26");
  assert.equal(parseBankNotification({ ...n, posted_at: "2026-11-26T18:00:00Z" }, { now: NOW }).occurred_at, "2026-11-27");
  assert.equal(parseBankNotification({ ...n, posted_at: "2027-01-01T00:00:00Z" }, { now: NOW }).occurred_at, "2026-11-27");
  assert.equal(parseBankNotification({ ...n, posted_at: "2026-01-01T00:00:00Z" }, { now: NOW }).occurred_at, "2026-11-27");
  assert.equal(parseBankNotification({ ...n }, { now: NOW }).occurred_at, "2026-11-27");
});

test("quick-add with a notification saves one row; the same key again is a duplicate; text is not stored", async () => {
  const db = makeD1(), env = mk(db);
  const n = { app: "com.scb.phone", title: "SCB EASY", text: "เงินออก 120.00 บาท จากบัญชี x9876 ชำระที่ 7-ELEVEN คงเหลือ 4,880.00 บาท", posted_at: new Date().toISOString(), key: key(1) };
  const a = await post(env, { notification: n });
  assert.equal(a.status, 201); assert.equal(a.body.status, "saved"); assert.ok(a.body.undo_id);
  const b = await post(env, { notification: n });
  assert.equal(b.status, 200); assert.equal(b.body.status, "duplicate");
  const r = await rows(db);
  assert.equal(r.length, 1);
  assert.equal(r[0].a, 12000); assert.equal(r[0].direction, "expense"); assert.equal(r[0].reference, `notif:${key(1)}`); assert.equal(r[0].created_by, "ai_bank");
  assert.doesNotMatch(r[0].description, /4,880|9876|คงเหลือ/);
  const log = JSON.stringify((await db.prepare("SELECT * FROM activity_log").all()).results);
  assert.doesNotMatch(log, /4,880|9876|7-ELEVEN|120/);
});

test("undo works on a saved notification", async () => {
  const db = makeD1(), env = mk(db);
  const a = await post(env, { notification: { app: "x", title: "K PLUS", text: "เงินเข้า 50.00 บาท จาก B", posted_at: new Date().toISOString(), key: key(2) } });
  const u = await post(env, { undo: a.body.undo_id });
  assert.equal(u.status, 200);
  assert.ok((await rows(db))[0].deleted_at);
});

test("ignored and unclear notifications save nothing; bad key → 400", async () => {
  const db = makeD1(), env = mk(db);
  const ig = await post(env, { notification: { app: "x", title: "K PLUS", text: "รหัส OTP คือ 123456", key: key(3) } });
  assert.equal(ig.status, 200); assert.equal(ig.body.status, "ignored");
  const un = await post(env, { notification: { app: "x", title: "Bank", text: "รายการ 250.00 บาท สำเร็จ", key: key(4) } });
  assert.equal(un.status, 422); assert.equal(un.body.status, "unclear");
  assert.equal((await post(env, { notification: { text: "เงินเข้า 1 บาท", key: "nothex" } })).status, 400);
  assert.equal((await rows(db)).length, 0);
});

test("money already typed by hand that day is linked, not added twice; a second real purchase is still saved", async () => {
  const db = makeD1(), env = mk(db);
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  assert.equal((await post(env, { direction: "expense", amount: 65, description: "coffee", occurred_at: today }, "/api/transactions")).status, 201);
  const n = (k) => ({ app: "x", title: "SCB EASY", text: "ชำระเงิน 65.00 บาท ที่ CAFE", posted_at: new Date().toISOString(), key: key(k) });
  const m = await post(env, { notification: n(5) });
  assert.equal(m.body.status, "matched");
  assert.equal((await rows(db)).length, 1);
  assert.equal((await rows(db))[0].reference, `notif:${key(5)}`);
  assert.equal((await post(env, { notification: n(5) })).body.status, "duplicate");
  const s = await post(env, { notification: n(6) });
  assert.equal(s.body.status, "saved");
  assert.equal((await rows(db)).length, 2);
});

test("a slip row (has its own reference) is not taken over by a notification link", async () => {
  const db = makeD1(), env = mk(db);
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  await post(env, { direction: "expense", amount: 70, occurred_at: today, reference: "SLIP123", source: "slip" }, "/api/transactions");
  const s = await post(env, { notification: { app: "x", title: "K PLUS", text: "โอนเงิน 70.00 บาท ให้ C", posted_at: new Date().toISOString(), key: key(7) } });
  assert.equal(s.body.status, "saved");
});
