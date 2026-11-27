// Monthly finance summary: this month vs previous month per category (read-only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareMonths } from "../src/core/financeSummary.js";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

test("compareMonths: per-category change, new and dropped categories, percent", () => {
  const v = compareMonths("2026-10",
    { byCat: { Food: 30000, Travel: 10000 }, expense: 40000, income: 100000 },
    { byCat: { Food: 20000, Bills: 5000 }, expense: 25000, income: 80000 });
  assert.equal(v.month, "2026-10");
  assert.equal(v.expense_thb, 250);
  assert.equal(v.expense_change_thb, 150);
  assert.equal(v.expense_change_pct, 60);
  assert.equal(v.income_change_pct, 25);
  assert.equal(v.has_data, true);
  const by = Object.fromEntries(v.categories.map((c) => [c.category, c]));
  assert.deepEqual(v.categories.map((c) => c.category), ["Food", "Travel", "Bills"]);
  assert.equal(by.Food.change_thb, 100); assert.equal(by.Food.change_pct, 50);
  assert.equal(by.Travel.prev_thb, 0); assert.equal(by.Travel.change_pct, null);
  assert.equal(by.Bills.thb, 0); assert.equal(by.Bills.change_thb, -50); assert.equal(by.Bills.change_pct, -100);
});

test("compareMonths: empty previous month has no percent and has_data false", () => {
  const v = compareMonths("2026-10", { byCat: { Food: 100 }, expense: 100, income: 0 }, { byCat: {}, expense: 0, income: 0 });
  assert.equal(v.has_data, false);
  assert.equal(v.expense_change_pct, null);
  assert.equal(v.income_change_pct, null);
});

const ME = "me@example.com";
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, {});
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("GET /api/transactions returns vs_previous and does not change anything", async () => {
  const e = { DB: makeD1(), AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" };
  for (const [amount, occurred_at, category] of [[200, "2026-10-05", "Food"], [50, "2026-10-09", "Bills"], [300, "2026-11-03", "Food"]]) {
    const r = await call(e, "POST", "/api/transactions", { amount, occurred_at, category, direction: "expense", description: "x" });
    assert.equal(r.status, 201);
  }
  const a = await call(e, "GET", "/api/transactions?month=2026-11");
  assert.equal(a.status, 200);
  assert.equal(a.body.expense_thb, 300);
  assert.equal(a.body.vs_previous.month, "2026-10");
  assert.equal(a.body.vs_previous.expense_thb, 250);
  assert.equal(a.body.vs_previous.expense_change_thb, 50);
  const b = await call(e, "GET", "/api/transactions?month=2026-11");
  assert.deepEqual(b.body, a.body);
  const jan = await call(e, "GET", "/api/transactions?month=2026-01");
  assert.equal(jan.body.vs_previous.month, "2025-12");
  assert.equal(jan.body.vs_previous.has_data, false);
});
