// Amounts like 0.29 baht are valid (0.29 * 100 is not exactly 29). Fake data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateExtraction } from "../src/core/validate.js";
import { readSlip } from "../src/slip.js";

const typed = (amount) => validateExtraction({ schema_version: "cap.v1", items: [{ type: "transaction", confidence: 1, evidence_span: String(amount), data: { direction: "expense", amount }, missing_fields: [] }] }, "").items[0].issues;
const slip = async (amount) => (await readSlip({ AI: { run: async () => ({ response: JSON.stringify({ is_slip: true, amount }) }) } }, { mediaType: "image/jpeg", data: "AAAA" }, ["Food", "Other"])).amount;

test("every amount with up to two decimals is accepted when typed", () => {
  const refused = [];
  for (let s = 1; s <= 20000; s++) if (typed(s / 100).includes("amount invalid")) refused.push(s / 100);
  assert.deepEqual(refused, []);
  assert.ok(!typed(999999.99).includes("amount invalid"));
});

test("three decimals, zero and a million are still refused", () => {
  for (const bad of [0.001, 12.345, 999999.999, 0, -5, 1000000]) assert.ok(typed(bad).includes("amount invalid"), String(bad));
});

test("a slip keeps its amount", async () => {
  for (const ok of [0.07, 0.29, 1.13, 1234.56]) assert.equal(await slip(ok), ok);
  assert.equal(await slip(12.345), null);
});
