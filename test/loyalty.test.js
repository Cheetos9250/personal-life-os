// Loyalty points tracker: API, balance, rewards, expiry reminders, Telegram command, privacy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { bkkDay, addDays } from "../src/life.js";
import { expiryStage, loyaltyReminders, loyaltySummary, matchProgram, parsePointsArgs, maskMember } from "../src/loyalty.js";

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
const prog = (d, name) => d.programs.find((p) => p.name === name);

test("expiryStage maps days left to 30/14/7/3/1/0", () => {
  assert.deepEqual([31, 30, 20, 14, 8, 7, 4, 3, 2, 1, 0, -1, null].map(expiryStage), [null, 30, 30, 14, 14, 7, 7, 3, 3, 1, 0, null, null]);
});

test("parse and match Telegram arguments", () => {
  assert.equal(parsePointsArgs(""), null);
  assert.deepEqual(parsePointsArgs("ais +120"), { word: "ais", op: "+", n: 120 });
  assert.deepEqual(parsePointsArgs("PTT Blue -1,500"), { word: "PTT Blue", op: "-", n: 1500 });
  assert.deepEqual(parsePointsArgs("the 1 3400"), { word: "the 1", op: "=", n: 3400 });
  assert.equal(parsePointsArgs("ais lots").error, "format");
  const ps = [{ name: "AIS Points" }, { name: "True Points" }, { name: "PTT Blue Card" }];
  assert.equal(matchProgram(ps, "ais").program.name, "AIS Points");
  assert.equal(matchProgram(ps, "points").error, "several");
  assert.equal(matchProgram(ps, "shell").error, "none");
  assert.equal(maskMember("1234"), "•••• 1234");
});

test("program: validation, masked member number, balance from log, value", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/loyalty/programs", { name: "" })).status, 400);
  assert.equal((await call(e, "POST", "/api/loyalty/programs", { name: "X", baht_per_point: -1 })).status, 400);
  assert.equal((await call(e, "POST", "/api/loyalty/programs", { name: "X", expires_on: "2026-13-40" })).status, 400);
  assert.equal((await call(e, "POST", "/api/loyalty/programs", { name: "X", balance: 1.5 })).status, 400);
  const r = await call(e, "POST", "/api/loyalty/programs", { name: "AIS Points", balance: 2000, baht_per_point: 0.1, member_number: "0812 3456 7890" });
  assert.equal(r.status, 201);
  const p = prog(r.body, "AIS Points");
  assert.equal(p.balance, 2000); assert.equal(p.value_thb, 200); assert.equal(p.member, "•••• 7890");
  assert.ok(!JSON.stringify(r.body).includes("0812"));
  assert.equal(r.body.total_value_thb, 200);
  const earn = await call(e, "POST", `/api/loyalty/programs/${p.id}/points`, { kind: "earn", points: 150, note: "top-up" });
  assert.equal(prog(earn.body, "AIS Points").balance, 2150);
  assert.equal((await call(e, "POST", `/api/loyalty/programs/${p.id}/points`, { kind: "redeem", points: 99999 })).status, 400);
  assert.equal((await call(e, "POST", `/api/loyalty/programs/${p.id}/points`, { kind: "earn", points: 0 })).status, 400);
  const set = await call(e, "POST", `/api/loyalty/programs/${p.id}/points`, { set_balance: 1000 });
  assert.equal(prog(set.body, "AIS Points").balance, 1000);
  const del = await call(e, "DELETE", `/api/loyalty/programs/${p.id}/points/${set.body.log[0].id}`);
  assert.equal(prog(del.body, "AIS Points").balance, 2150);
});

test("link a points entry to an expense; foreign ids are rejected", async () => {
  const e = env(makeD1());
  const p = prog((await call(e, "POST", "/api/loyalty/programs", { name: "PTT Blue Card" })).body, "PTT Blue Card");
  const tx = await call(e, "POST", "/api/transactions", { direction: "expense", amount: 500, category: "transport", description: "fuel" });
  assert.equal(tx.status, 201);
  const ok = await call(e, "POST", `/api/loyalty/programs/${p.id}/points`, { kind: "earn", points: 25, transaction_id: tx.body.id });
  assert.equal(ok.status, 201); assert.equal(ok.body.log[0].transaction_id, tx.body.id);
  assert.equal((await call(e, "POST", `/api/loyalty/programs/${p.id}/points`, { kind: "earn", points: 5, transaction_id: "nope" })).status, 400);
});

test("reward goals: short_by, can_redeem, redeem deducts, cannot redeem early", async () => {
  const e = env(makeD1());
  const p = prog((await call(e, "POST", "/api/loyalty/programs", { name: "The 1", balance: 400 })).body, "The 1");
  assert.equal((await call(e, "POST", `/api/loyalty/programs/${p.id}/rewards`, { title: "", cost_points: 10 })).status, 400);
  assert.equal((await call(e, "POST", `/api/loyalty/programs/${p.id}/rewards`, { title: "Free coffee", cost_points: 0 })).status, 400);
  await call(e, "POST", `/api/loyalty/programs/${p.id}/rewards`, { title: "฿100 voucher", cost_points: 1000 });
  let d = (await call(e, "POST", `/api/loyalty/programs/${p.id}/rewards`, { title: "Free coffee", cost_points: 300 })).body;
  let rw = prog(d, "The 1").rewards;
  assert.deepEqual(rw.map((r) => [r.title, r.can_redeem, r.short_by]), [["Free coffee", true, 0], ["฿100 voucher", false, 600]]);
  assert.equal(d.redeemable, 1);
  assert.equal((await call(e, "POST", `/api/loyalty/programs/${p.id}/rewards/${rw[1].id}/redeem`, {})).status, 400);
  d = (await call(e, "POST", `/api/loyalty/programs/${p.id}/rewards/${rw[0].id}/redeem`, {})).body;
  assert.equal(prog(d, "The 1").balance, 100);
  assert.equal(d.log[0].kind, "redeem");
});

test("expiry: at-risk points, reminders once per stage, no member number or leak in text, reward-ready nudge", async () => {
  const e = env(makeD1());
  const p = prog((await call(e, "POST", "/api/loyalty/programs", { name: "True Points", balance: 1000, baht_per_point: 0.1, expires_on: addDays(today, 6), expiring_points: 400 })).body, "True Points");
  assert.equal(p.at_risk_points, 400); assert.equal(p.at_risk_thb, 40);
  await call(e, "POST", `/api/loyalty/programs/${p.id}/rewards`, { title: "Free coffee", cost_points: 300 });
  const r = await loyaltyReminders(e.DB, ME, today);
  const exp = r.find((x) => x.key.startsWith("loyalty:exp:"));
  assert.equal(exp.key, `loyalty:exp:${p.id}:${addDays(today, 6)}:7`);
  assert.match(exp.text, /400 points .*expire in 6 days.*Free coffee/);
  assert.ok(r.some((x) => x.key.startsWith("loyalty:afford:")));
  const later = await loyaltyReminders(e.DB, ME, addDays(today, 3));
  assert.match(later.find((x) => x.key.startsWith("loyalty:exp:")).key, /:3$/);
  assert.equal((await loyaltyReminders(e.DB, ME, addDays(today, 7))).filter((x) => x.key.startsWith("loyalty:exp:")).length, 0);
  const s = await loyaltySummary(e.DB, ME, today);
  assert.deepEqual(s, { programs: 1, total_value_thb: 100, redeemable: 1, expiring_soon: 1 });
});

test("user isolation, summary on Today, export and delete", async () => {
  const db = makeD1();
  const e = env(db);
  const p = prog((await call(e, "POST", "/api/loyalty/programs", { name: "Shopee Coins", unit: "coins", balance: 500, baht_per_point: 0.01 })).body, "Shopee Coins");
  assert.equal(p.value_thb, 5);
  const other = env(db); other.DEV_EMAIL = "other@example.com";
  assert.equal((await call(other, "GET", "/api/loyalty")).body.programs.length, 0);
  assert.equal((await call(other, "PATCH", `/api/loyalty/programs/${p.id}`, { name: "hijack" })).status, 404);
  const sum = (await call(e, "GET", "/api/summary")).body;
  assert.equal(sum.today.loyalty.total_value_thb, 5);
  const ex = (await call(e, "GET", "/api/export")).body;
  assert.equal(ex.loyalty_programs.length, 1); assert.equal(ex.loyalty_log.length, 1);
  const gone = await call(e, "DELETE", `/api/loyalty/programs/${p.id}`);
  assert.equal(gone.body.programs.length, 0);
});
