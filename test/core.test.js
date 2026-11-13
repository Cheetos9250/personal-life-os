import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveDate, resolveTime } from "../src/core/dateResolver.js";
import { validateExtraction } from "../src/core/validate.js";
import { decide, DEFAULTS } from "../src/core/permissions.js";
import { processCapture, memoryStore } from "../src/core/pipeline.js";

const NOW = "2026-11-11T11:13:00+07:00"; // Wednesday, Bangkok

// ---------- Date resolver (AC-03) ----------
test("relative Thai dates", () => {
  assert.deepEqual(resolveDate("วันนี้มีประชุม", NOW).dates, ["2026-11-11"]);
  assert.deepEqual(resolveDate("พรุ่งนี้บ่ายสอง", NOW).dates, ["2026-11-12"]);
  assert.deepEqual(resolveDate("มะรืนนี้", NOW).dates, ["2026-11-13"]);
  assert.deepEqual(resolveDate("เมื่อวาน", NOW).dates, ["2026-11-10"]);
  assert.deepEqual(resolveDate("ส่งงานวันศุกร์", NOW).dates, ["2026-11-13"]);
  assert.deepEqual(resolveDate("จันทร์", NOW).dates, ["2026-11-16"]);
});
test("ambiguous weekday phrases ask instead of guessing", () => {
  const same = resolveDate("วันพุธ", NOW);
  assert.equal(same.ambiguous, true);
  assert.deepEqual(same.dates, ["2026-11-11", "2026-11-18"]);
  const next = resolveDate("ศุกร์หน้า", NOW);
  assert.equal(next.ambiguous, true);
  assert.deepEqual(next.dates, ["2026-11-13", "2026-11-20"]);
});
test("Buddhist Era year converts to CE", () => {
  assert.deepEqual(resolveDate("สอบ 12/12/2569", NOW).dates, ["2026-12-12"]);
});
test("midnight boundary uses Bangkok time, not UTC", () => {
  // 23:30 Bangkok = 16:30 UTC same day; 00:30 Bangkok = 17:30 UTC previous day
  assert.deepEqual(resolveDate("วันนี้", "2026-11-11T00:30:00+07:00").dates, ["2026-11-11"]);
  assert.deepEqual(resolveDate("พรุ่งนี้", "2026-11-11T23:30:00+07:00").dates, ["2026-11-12"]);
});
test("Thai times", () => {
  const cases = { "13:00": "13:00", "ประชุม 9.30": "09:30", "บ่าย 3": "15:00", "บ่ายโมง": "13:00",
    "บ่ายสามโมงครึ่ง": null, "5 โมงเย็น": "17:00", "2 ทุ่ม": "20:00", "ตี 5": "05:00", "เที่ยง": "12:00",
    "เที่ยงครึ่ง": "12:30", "9 โมงเช้า": "09:00", "เที่ยงคืน": "00:00" };
  for (const [k, v] of Object.entries(cases)) {
    if (v === null) continue; // spelled-out numbers (สาม) are handled by the LLM, then re-checked here
    assert.equal(resolveTime(k), v, k);
  }
});

// ---------- Validation (data contract §5.4) ----------
const sample = () => ({
  schema_version: "cap.v1", message_intent: "capture",
  items: [
    { type: "transaction", confidence: 0.94, evidence_span: "กินข้าว 65",
      data: { direction: "expense", amount: 65, currency: "THB", category: "Food", description: "กินข้าว", occurred_at: "2026-11-11" },
      inferred_fields: ["category"], missing_fields: [] },
    { type: "event", confidence: 0.91, evidence_span: "วันนี้มีประชุมตอน 13:00",
      data: { title: "ประชุม", start: "2026-11-11T13:00:00+07:00", end: null, schedule_type: "fixed" },
      inferred_fields: ["schedule_type"], missing_fields: ["end"] },
  ],
});
test("valid sample passes", () => {
  const v = validateExtraction(sample(), "กินข้าว 65 วันนี้มีประชุมตอน 13:00");
  assert.equal(v.ok, true);
  assert.deepEqual(v.items.map((i) => i.issues), [[], []]);
});
test("invented amount is flagged (AI may not make up numbers)", () => {
  const x = sample(); x.items[0].data.amount = 650;
  const v = validateExtraction(x, "กินข้าว 65 วันนี้มีประชุมตอน 13:00");
  assert.ok(v.items[0].issues.includes("amount_not_in_source"));
});
test("bad schema version, negative amount, end before start, unknown category", () => {
  const x = sample(); x.schema_version = "v0"; x.items[0].data.amount = -5; x.items[0].data.category = "Snacks";
  x.items[1].data.end = "2026-11-11T12:00:00+07:00";
  const v = validateExtraction(x, "");
  assert.equal(v.ok, false);
  assert.ok(v.items[0].issues.includes("amount invalid"));
  assert.equal(v.items[0].data.category, "Other");
  assert.ok(v.items[1].issues.includes("end must be after start"));
});
test("missing amount becomes missing_fields", () => {
  const x = sample(); delete x.items[0].data.amount;
  assert.deepEqual(validateExtraction(x, "").items[0].missing_fields, ["amount"]);
});

// ---------- Permission engine (§6) ----------
const tx = (amount, extra = {}) => ({ type: "transaction", confidence: 0.95, issues: [], missing_fields: [], data: { direction: "expense", amount }, ...extra });
test("permission levels", () => {
  assert.equal(decide(tx(65)).level, "L0");
  assert.equal(decide(tx(1000)).level, "L2");
  assert.equal(decide(tx(65, { confidence: 0.7 })).level, "L2");
  assert.equal(decide(tx(65, { confidence: 0.4 })).level, "L1");
  assert.equal(decide(tx(65, { fromFile: true })).level, "L2");
  assert.equal(decide({ ...tx(65), data: { direction: "income", amount: 3000 } }).level, "L2");
  assert.equal(decide({ type: "command", action: "delete", confidence: 0.99 }).level, "L3");
  assert.equal(decide({ type: "command", action: "edit_fixed_event", confidence: 0.99 }).level, "L3");
  assert.equal(decide({ type: "command", action: "transfer", confidence: 0.99 }).level, "BLOCKED");
  assert.equal(decide({ type: "command", confidence: 0.99, fromFile: true, isInstruction: true }).level, "BLOCKED");
  assert.equal(decide({ type: "routine_log", confidence: 0.95, sensitiveDomain: "health" }).level, "BLOCKED");
  assert.equal(decide({ type: "routine_log", confidence: 0.95, sensitiveDomain: "health" }, { ...DEFAULTS, sensitive: { health: true } }).level, "L0");
});
test("emergency stop turns every auto-save into confirmation", () => {
  assert.equal(decide(tx(65), { ...DEFAULTS, emergencyStop: true }).level, "L2");
});

// ---------- Pipeline end-to-end with fake extractor (AC-05..AC-09) ----------
const req = (k = "k1", text = "กินข้าว 65 วันนี้มีประชุมตอน 13:00") =>
  ({ capture_id: `cap_${k}`, idempotency_key: k, client_time: NOW, timezone: "Asia/Bangkok", source: "quick_capture", text, attachments: [] });
const fixedNow = () => new Date(NOW);

test("AC-05: multi-intent → expense saved, event awaits confirmation with default end", async () => {
  const store = memoryStore();
  const r = await processCapture(req(), { extract: async () => sample(), store, now: fixedNow });
  assert.equal(r.overall, "partial_success");
  assert.equal(r.items[0].status, "saved");
  assert.equal(store.rows.get(r.items[0].record_id).amount, 65);
  assert.equal(r.items[1].status, "needs_confirmation");
  assert.equal(r.items[1].proposed.end, "2026-11-11T14:00:00+07:00");
  assert.ok(r.items[1].reasons.includes("default_applied"));
  assert.equal(store.raws.length, 1);
  assert.equal(store.logs.length, 1);
});
test("AC-06: DB failure never reports saved", async () => {
  const store = memoryStore({ failInsert: true });
  const r = await processCapture(req(), { extract: async () => sample(), store, now: fixedNow });
  assert.equal(r.items[0].status, "failed");
  assert.ok(!r.items.some((i) => i.status === "saved"));
  assert.equal(store.raws.length, 1, "raw capture kept even when DB write fails");
});
test("AC-06b: write acknowledged but not readable → not reported as saved", async () => {
  const store = memoryStore();
  store.get = async () => null; // e.g. replica lag / silent write loss
  const r = await processCapture(req("rb"), { extract: async () => sample(), store, now: fixedNow });
  assert.equal(r.items[0].status, "failed");
});
test("AC-07: double submit creates one record", async () => {
  const store = memoryStore();
  const a = await processCapture(req("same"), { extract: async () => sample(), store, now: fixedNow });
  const b = await processCapture(req("same"), { extract: async () => sample(), store, now: fixedNow });
  assert.deepEqual(a, b);
  assert.equal([...store.rows.values()].filter((r) => r.type === "transaction").length, 1);
});
test("AC-08: same slip reference twice → second discarded", async () => {
  const store = memoryStore();
  const slip = () => ({ schema_version: "cap.v1", items: [{ type: "transaction", confidence: 0.95, evidence_span: "120",
    data: { direction: "expense", amount: 120, category: "Food", occurred_at: "2026-11-11", reference: "REF123" }, missing_fields: [] }] });
  await processCapture(req("s1", "120"), { extract: async () => slip(), store, now: fixedNow });
  const r = await processCapture(req("s2", "120"), { extract: async () => slip(), store, now: fixedNow });
  assert.equal(r.items[0].status, "discarded");
  assert.equal(store.rows.size, 1);
});
test("similar expense (no reference) → possible duplicate needs confirmation", async () => {
  const store = memoryStore();
  await processCapture(req("d1"), { extract: async () => sample(), store, now: fixedNow });
  const r = await processCapture(req("d2"), { extract: async () => sample(), store, now: fixedNow });
  assert.equal(r.items[0].status, "needs_confirmation");
  assert.ok(r.items[0].reasons.includes("possible_duplicate"));
});
test("extractor crash → failed, raw text kept", async () => {
  const store = memoryStore();
  const r = await processCapture(req("e1"), { extract: async () => { throw new Error("timeout"); }, store, now: fixedNow });
  assert.equal(r.overall, "failed");
  assert.equal(store.raws[0].text, "กินข้าว 65 วันนี้มีประชุมตอน 13:00");
});
test("questions are answered, never saved as records", async () => {
  const store = memoryStore();
  const r = await processCapture(req("q1", "เดือนนี้ใช้เงินไปเท่าไหร่"), {
    extract: async () => ({ schema_version: "cap.v1", items: [{ type: "question", confidence: 0.97, data: {}, missing_fields: [] }] }), store, now: fixedNow });
  assert.equal(r.items[0].status, "answer_only");
  assert.equal(store.rows.size, 0);
});

test("BALANCE: deterministic financial interpretation recognises stock not flow",async()=>{
  const {isStandaloneBalanceSnapshot,balanceAmount,isBalanceEvidence}=await import("../src/core/financeIntent.js");
  for(const s of ["ยอดคงเหลือ 321.45 บาท","เงินคงเหลือ 452.10","เงินในบัญชีมี 1,235.50 บาท","account balance 250.00","เงินเหลือ 200 บาท"]){
    assert.equal(isStandaloneBalanceSnapshot(s),true,s);
    assert.ok(balanceAmount(s)>0,s);
  }
  for(const s of ["ได้รับเงิน 321.45 บาท","ซื้อข้าว 50 บาท","เงินคงเหลือ 200 แล้วซื้อข้าว 50 บาท"]){
    assert.equal(isStandaloneBalanceSnapshot(s),false,s);
  }
  assert.equal(isBalanceEvidence("เงินคงเหลือ"),true);
});

test("BALANCE: mixed evidence excludes same-price balance but preserves distinct income",async()=>{
  const {isStandaloneBalanceSnapshot,isBalanceTransaction}=await import("../src/core/financeIntent.js");
  const raw="เงินคงเหลือ 749.11 บาท และ ได้ทุน 200 บาท";
  assert.equal(isStandaloneBalanceSnapshot(raw),false);
  assert.equal(isBalanceTransaction({data:{amount:749.11},evidence_span:"749.11"},raw),true);
  assert.equal(isBalanceTransaction({data:{amount:200},evidence_span:raw},raw),false);
  assert.equal(isBalanceTransaction({data:{amount:200},evidence_span:"ได้ทุน 200 บาท"},raw),false);
});

test("BALANCE: adjacent expense-like words prevent swallowing multi-intent captures",async()=>{
  const {isStandaloneBalanceSnapshot}=await import("../src/core/financeIntent.js");
  assert.equal(isStandaloneBalanceSnapshot("เงินคงเหลือ 749.11 บาท และค่ากาแฟ 50 บาท"),false);
  assert.equal(isStandaloneBalanceSnapshot("ซื้อข้าว 65 บาท แล้วเงินเหลือ 500 บาท"),false);
  assert.equal(isStandaloneBalanceSnapshot("เงินคงเหลือ 749.11 บาท"),true);
});
