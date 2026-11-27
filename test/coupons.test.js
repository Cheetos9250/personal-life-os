// Discount code wallet: API, expiry states, Telegram reminders (no code values), export, schema.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { bkkDay, addDays } from "../src/life.js";
import { remindStage, couponReminders } from "../src/coupons.js";

const ME = "me@example.com";
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, {});
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
const today = bkkDay();

test("remindStage maps days left to 7/3/1/0", () => {
  assert.deepEqual([8, 7, 5, 4, 3, 2, 1, 0, -1, null].map(remindStage), [null, 7, 7, 7, 3, 3, 1, 0, null, null]);
});

test("add, validate, sort by soonest expiry, mark used, expired, delete", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/coupons", { store: "", code: "X" })).status, 400);
  assert.equal((await call(e, "POST", "/api/coupons", { store: "Shop", code: "has space" })).status, 400);
  assert.equal((await call(e, "POST", "/api/coupons", { store: "Shop", code: "A1", link: "javascript:alert(1)" })).status, 400);
  assert.equal((await call(e, "POST", "/api/coupons", { store: "Shop", code: "A1", expires_on: "2026-13-40" })).status, 400);
  await call(e, "POST", "/api/coupons", { store: "Later", code: "LATE10", description: "10% off", expires_on: addDays(today, 30) });
  await call(e, "POST", "/api/coupons", { store: "Soon", code: "SOON5", expires_on: addDays(today, 2), link: "https://example.com/x" });
  await call(e, "POST", "/api/coupons", { store: "Never", code: "FOREVER" });
  const old = await call(e, "POST", "/api/coupons", { store: "Old", code: "OLD1", expires_on: addDays(today, -3) });
  let d = (await call(e, "GET", "/api/coupons")).body;
  assert.deepEqual(d.coupons.map((c) => c.store), ["Soon", "Later", "Never", "Old"]);
  assert.deepEqual(d.coupons.map((c) => c.state), ["expiring", "unused", "unused", "expired"]);
  assert.equal(d.usable, 3); assert.equal(d.expiring, 1);
  const id = d.coupons[0].id;
  d = (await call(e, "PATCH", `/api/coupons/${id}`, { status: "used" })).body;
  assert.equal(d.coupons.find((c) => c.id === id).state, "used");
  assert.equal(d.usable, 2);
  d = (await call(e, "PATCH", `/api/coupons/${id}`, { status: "unused", note: "keep" })).body;
  assert.equal(d.coupons.find((c) => c.id === id).state, "expiring");
  assert.equal(d.coupons.find((c) => c.id === id).note, "keep");
  assert.equal((await call(e, "PATCH", `/api/coupons/${id}`, { status: "weird" })).status, 400);
  d = (await call(e, "DELETE", `/api/coupons/${id}`)).body;
  assert.equal(d.coupons.length, 3);
  assert.equal((await call(e, "DELETE", `/api/coupons/${id}`)).status, 404);
  assert.equal(old.status, 201);
});

test("reminders: expiring unused codes only, once per stage, no code value in text or activity log", async () => {
  const db = makeD1(), e = env(db);
  const mk = (store, code, days) => call(e, "POST", "/api/coupons", { store, code, expires_on: addDays(today, days) });
  await mk("Seven", "SECRET7", 7); await mk("Far", "SECRETFAR", 20); await mk("Gone", "SECRETGONE", -1); await mk("Today", "SECRET0", 0);
  const used = (await mk("Usedup", "SECRETUSED", 1)).body.coupons.find((c) => c.store === "Usedup");
  await call(e, "PATCH", `/api/coupons/${used.id}`, { status: "used" });
  const r = await couponReminders(db, ME, today);
  assert.deepEqual(r.map((x) => x.text.match(/for (\w+)/)[1]).sort(), ["Seven", "Today"]);
  assert.ok(r.every((x) => !/SECRET/.test(x.text)));
  assert.equal(new Set(r.map((x) => x.key)).size, 2);
  const log = (await db.prepare("SELECT * FROM activity_log").all()).results;
  assert.ok(log.some((l) => l.action === "coupon_create"));
  assert.ok(!JSON.stringify(log).includes("SECRET"));
});

test("export includes coupons, other users' codes stay hidden, UI and schema wired", async () => {
  const db = makeD1(), e = env(db);
  await call(e, "POST", "/api/coupons", { store: "Mine", code: "M1" });
  await db.prepare("INSERT INTO coupons (id,user_email,store,code,status,created_at,updated_at) VALUES ('x','other@example.com','Theirs','T1','unused','t','t')").run();
  assert.deepEqual((await call(e, "GET", "/api/coupons")).body.coupons.map((c) => c.store), ["Mine"]);
  assert.equal((await call(e, "PATCH", "/api/coupons/x", { status: "used" })).status, 404);
  const url = new URL("http://localhost/api/export");
  const ex = JSON.parse(await (await handleApi(new Request(url), e, url, {})).text());
  assert.deepEqual(ex.coupons.map((c) => c.store), ["Mine"]);
  assert.match(readFileSync(new URL("../public/index.html", import.meta.url), "utf8"), /id="cpnList"/);
  assert.match(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), /"\/coupons\.js"/);
});
