// Turns the LLM's raw output (which quotes date/time phrases verbatim) into a cap.v1 ExtractionResult.
// All date arithmetic happens here, deterministically — never in the model.
import { resolveDate, resolveTime, toBkkIso, isoDate } from "./dateResolver.js";

const bkkToday = (now) => resolveDate("วันนี้", now).dates[0];

export function normalize(raw, req) {
  const now = req.client_time || new Date().toISOString();
  const items = Array.isArray(raw?.items) ? raw.items : [];
  return {
    schema_version: "cap.v1",
    message_intent: raw?.message_intent || "capture",
    items: items.map((it) => normalizeItem(it, now)),
  };
}

function pickTime(phrase, hint) {
  // A supplied but unparseable time is a clarification request, NOT permission
  // to replace the user's words with a model-inferred hour.
  if (phrase != null && String(phrase).trim()) {
    return { time: typeof phrase === "string" ? resolveTime(phrase) : null, inferred: false };
  }
  // Only a missing time phrase may use a model-proposed hint. Bounds must
  // be verified before building a timestamp; invalid hints stay unconfirmed.
  if (typeof hint === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hint))
    return { time: hint, inferred: true };
  return { time: null, inferred: false };
}

function normalizeItem(it, now) {
  const d = it.data || {};
  const out = { type: it.type, confidence: Number(it.confidence ?? 0), evidence_span: it.evidence_span || "",
    data: {}, inferred_fields: [], missing_fields: [] };
  const inferred = (f) => out.inferred_fields.push(f);
  const missing = (f) => out.missing_fields.push(f);

  const dateFrom = (phrase, field) => {
    if (!phrase) { inferred(field); return bkkToday(now); }
    const r = resolveDate(phrase, now);
    if (!r) { missing(field); return null; }
    if (r.ambiguous) { missing(field); out.options = { [field]: r.dates }; return null; }
    return r.dates[0];
  };

  switch (it.type) {
    case "transaction": {
      const amt = typeof d.amount === "number" ? d.amount : typeof d.amount === "string" && /^\d+(\.\d{1,2})?$/.test(d.amount.replace(/,/g, "").trim()) ? Number(d.amount.replace(/,/g, "")) : undefined;
      out.data = { direction: d.direction === "income" ? "income" : "expense", amount: amt,
        currency: "THB", category: d.category || "Other", description: d.description || "", reference: d.reference || undefined };
      if (!d.category) inferred("category");
      out.data.occurred_at = dateFrom(d.date_phrase, "occurred_at") || undefined;
      if (out.data.amount === undefined) delete out.data.amount;
      break;
    }
    case "event": {
      out.data = { title: d.title || "", schedule_type: d.schedule_type === "flexible" ? "flexible" : "fixed", location: d.location || undefined };
      if (!d.schedule_type) inferred("schedule_type");
      const date = dateFrom(d.date_phrase, "start");
      const st = pickTime(d.time_phrase, d.time_hint);
      if (st.inferred) inferred("start");
      if (date && st.time) out.data.start = toBkkIso(date, st.time);
      else if (!out.missing_fields.includes("start")) missing("start");
      const et = pickTime(d.end_time_phrase, d.end_time_hint);
      if (et.time && date) out.data.end = toBkkIso(date, et.time);
      break;
    }
    case "task": {
      out.data = { title: d.title || "", priority: ["high", "medium", "low"].includes(d.priority) ? d.priority : "medium",
        estimated_minutes: Number.isFinite(d.estimated_minutes) ? d.estimated_minutes : undefined };
      if (d.due_phrase) {
        const r = resolveDate(d.due_phrase, now);
        if (!r) missing("due");
        else if (r.ambiguous) { missing("due"); out.options = { due: r.dates }; }
        else {
          const time = typeof d.due_phrase === "string" ? resolveTime(d.due_phrase) : null;
          // End-of-day is a fallback for a date-only deadline, never an
          // override for a user's explicit but invalid/unparseable hour.
          const explicitClock = /\d{1,2}[:.]\d{2}|บ่าย|ทุ่ม|ตี\s*\d|โมง|เที่ยง/.test(String(d.due_phrase));
          if (!time && explicitClock) missing("due");
          else out.data.due = toBkkIso(r.dates[0], time || "23:59");
        }
      }
      break;
    }
    case "routine_log":
    case "study_update":
      // Phase 1 has no routine/study tables yet: keep it as an idea/note so nothing is lost (CAP-01 design review §10).
      out.type = "idea";
      out.data = { text: d.text || it.evidence_span || "", tags: [it.type] };
      inferred("type");
      break;
    case "idea":
      out.data = { text: d.text || it.evidence_span || "", tags: Array.isArray(d.tags) ? d.tags : [] };
      break;
    default:
      out.data = { ...d };
  }
  for (const k of Object.keys(out.data)) if (out.data[k] === undefined) delete out.data[k];
  return out;
}

export { isoDate };
