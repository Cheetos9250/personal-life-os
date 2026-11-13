import { isIsoDate, isBkkDateTime, isDueDate } from "./dateResolver.js";
// cap.v1 ExtractionResult validation (CAP-T01, data contract §5).
export const TYPES = ["transaction", "task", "event", "routine_log", "study_update", "idea", "question", "command"];
// Category set adopted from the existing Notion "My Finance Bot — Transactions" database.
export const CATEGORIES = ["Food", "Drink", "Transport", "Shopping", "Bills", "Health", "Education", "Salary", "Other"];
// Validate the decimal representation, avoiding binary multiplication artifacts
// such as 10.12 * 100 === 1011.9999999999999. Never round sub-satang inputs.
const validAmount = (amount) => typeof amount === "number" && amount > 0 && amount < 1e6 &&
  /^\d+(?:\.\d{1,2})?$/.test(String(amount));

/** Returns {ok, errors[], items[] (with per-item `issues`)} — never throws. */
export function validateExtraction(x, rawText = "") {
  const errors = [];
  if (!x || typeof x !== "object") return { ok: false, errors: ["not an object"], items: [] };
  if (x.schema_version !== "cap.v1") errors.push("schema_version must be cap.v1");
  if (!Array.isArray(x.items)) errors.push("items must be an array");
  const items = Array.isArray(x.items) ? x.items.slice(0, 10) : [];
  if (Array.isArray(x.items) && x.items.length > 10) errors.push("more than 10 items; truncated");

  const out = items.map((it, i) => {
    const issues = [];
    const missing = [...(it.missing_fields || [])];
    if (!TYPES.includes(it.type)) issues.push(`unknown type ${it.type}`);
    if (typeof it.confidence !== "number" || it.confidence < 0 || it.confidence > 1) issues.push("confidence must be 0..1");
    const d = it.data || {};
    if (it.type === "transaction") {
      if (!["expense", "income"].includes(d.direction)) issues.push("direction");
      if (d.amount == null) missing.push("amount");
      else if (!validAmount(d.amount)) { issues.push("amount invalid"); missing.push("amount"); }
      else if (!amountInEvidence(d.amount, it.evidence_span, rawText)) issues.push("amount_not_in_source");
      if (d.currency && d.currency !== "THB") issues.push("currency must be THB");
      if (d.category && !CATEGORIES.includes(d.category)) d.category = "Other";
      if (d.occurred_at && !isIsoDate(d.occurred_at)) { issues.push("occurred_at format"); missing.push("occurred_at"); }
    }
    if (it.type === "event") {
      if (!d.title) missing.push("title");
      if (!d.start) missing.push("start");
      else if (!isBkkDateTime(d.start)) { issues.push("start format"); missing.push("start"); }
      if (!d.end) missing.push("end");
      else if (!isBkkDateTime(d.end) || d.end <= d.start) { issues.push("end must be after start"); missing.push("end"); }
      if (!["fixed", "flexible"].includes(d.schedule_type || "fixed")) issues.push("schedule_type");
    }
    if (it.type === "task") {
      if (!d.title) missing.push("title");
      if (d.due && !isDueDate(d.due)) { issues.push("due format"); missing.push("due"); }
    }
    if (["task", "event", "idea"].includes(it.type) && d.title && d.title.length > 200) d.title = d.title.slice(0, 200);
    return { ...it, item_index: i, data: d, missing_fields: [...new Set(missing)], issues };
  });
  return { ok: errors.length === 0, errors, items: out };
}

// Guard against invented numbers: the amount must literally appear in the user's text.
function amountInEvidence(amount, span = "", raw = "") {
  const hay = `${span} ${raw}`.replace(/,/g, "");
  const forms = [String(amount), amount.toFixed(2)];
  return forms.some((f) => new RegExp(`(^|[^\\d])${f.replace(".", "\\.")}([^\\d]|$)`).test(hay));
}
