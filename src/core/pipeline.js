// Capture pipeline (CAP-05): raw → extract → validate → defaults → duplicate → permission → save → read-back → log.
// Storage is injected: in-memory store for unit tests, D1 store (src/store.js) in production.
import { validateExtraction } from "./validate.js";
import { decide, DEFAULTS } from "./permissions.js";
import { balanceAmount, isStandaloneBalanceSnapshot, isBalanceTransaction } from "./financeIntent.js";

const STATUS = { L0: "saved", L1: "needs_info", L2: "needs_confirmation", L3: "needs_approval", BLOCKED: "unauthorized" };
export const SAVABLE = ["transaction", "task", "event", "idea"];

export async function processCapture(req, { extract, store, settings = DEFAULTS, now = () => new Date() }) {
  const prior = await store.getByIdempotencyKey(req.idempotency_key);
  if (prior) return prior; // double submit → same result, no new records

  try {
    await store.saveRaw(req); // raw capture first: user input is never lost
  } catch (e) {
    if (e && e.code === "DUPLICATE_KEY") return { capture_id: req.capture_id, overall: "in_progress", items: [] };
    throw e;
  }

  let extraction;
  try {
    extraction = await extract(req);
  } catch (e) {
    return finish(req, store, { capture_id: req.capture_id, overall: "failed", reason: e?.reason || "extraction_failed", items: [] });
  }
  const result = await processExtraction(req, extraction, { store, settings, now });
  return finish(req, store, result);
}

/** Validate → defaults → duplicates → permissions → save, for one extraction. Used for new captures and AI re-reads. */
export async function processExtraction(req, extraction, { store, settings = DEFAULTS, now = () => new Date() }) {
  const fallback = extraction?.fallback || null;
  // A standalone balance snapshot is never a cash-flow transaction, regardless
  // of what the model or the rule-based extractor has guessed.
  if (isStandaloneBalanceSnapshot(req.text)) {
    return { capture_id: req.capture_id, overall: "success", items: [{
      item_index: 0, type: "balance_snapshot", status: "not_recorded",
      reason: "balance_not_cashflow", data: { amount: balanceAmount(req.text) },
    }], ...(fallback ? { fallback } : {}) };
  }
  const v = validateExtraction(extraction, req.text);
  if (!v.ok && v.items.length === 0) return { capture_id: req.capture_id, overall: "failed", reason: "schema_invalid", items: [] };

  const results = [];
  for (const it of v.items) {
    // Multi-intent messages may include genuine cash flows AND a balance.
    // Guard only the matching extracted span; never discard unrelated items.
    if (it.type === "transaction" && isBalanceTransaction(it, req.text)) {
      results.push({ item_index: it.item_index, type: "balance_snapshot",
        status: "not_recorded", reason: "balance_not_cashflow",
        data: { amount: balanceAmount(it.evidence_span) ?? balanceAmount(req.text) ?? it.data?.amount ?? null } });
      continue;
    }
    if (it.type === "question") { results.push({ item_index: it.item_index, status: "answer_only", type: "question" }); continue; }
    if (it.type === "event" && !it.issues.length && it.data.start && !it.data.end) {
      const end = new Date(new Date(it.data.start).getTime() + settings.defaultEventMinutes * 60000);
      it.data.end = toBkk(end);
      it.missing_fields = it.missing_fields.filter((f) => f !== "end");
      it.inferred_fields = [...new Set([...(it.inferred_fields || []), "end"])];
      it.defaultApplied = true;
    }
    if (it.type === "event" && !it.issues.length && it.data.start && store.findConflicts) {
      const c = await store.findConflicts(it.data.start, it.data.end);
      if (c.length) { it.conflictsFixed = true; it.conflicts = c; }
    }
    if (it.type === "transaction") {
      const dup = await store.findDuplicateTxn(it.data, req.client_time);
      if (dup?.certain) { results.push({ item_index: it.item_index, type: it.type, status: "discarded", reason: "duplicate", existing_id: dup.id }); continue; }
      if (dup) { it.possibleDuplicate = true; it.duplicateOf = dup.id; }
    }
    let { level, reasons } = decide(it, settings);
    if (!SAVABLE.includes(it.type) && level === "L0") { level = "L2"; reasons = [...reasons, "type_not_in_phase1"]; }
    const status = STATUS[level];
    if (status !== "saved") {
      const pending_id = await store.savePending({ capture_id: req.capture_id, item: it, status, reasons });
      results.push({ item_index: it.item_index, type: it.type, status, reasons, proposed: it.data, missing_fields: it.missing_fields,
        pending_id, conflicts: it.conflicts, duplicate_of: it.duplicateOf, options: it.options });
      continue;
    }
    try {
      const id = await store.insert(it.type, { ...it.data, source_capture_id: req.capture_id, item_index: it.item_index, created_by: "ai_auto", inferred_fields: it.inferred_fields || [] });
      const readBack = await store.get(id); // "saved" only if we can read it back
      if (!readBack) throw new Error("read-back failed");
      results.push({ item_index: it.item_index, status: "saved", record_type: it.type, type: it.type, record_id: id, data: it.data,
        undo_until: toBkk(new Date(now().getTime() + settings.undoSeconds * 1000)) });
    } catch (e) {
      results.push({ item_index: it.item_index, type: it.type, status: "failed", reason: "db_error" });
    }
  }
  const done = results.filter((r) => ["saved", "answer_only", "discarded", "not_recorded"].includes(r.status)).length;
  const failed = results.filter((r) => r.status === "failed").length;
  const overall = results.length === 0 ? "failed"
    : done === results.length ? "success"
    : failed === results.length ? "failed"
    : done > 0 ? "partial_success" : "needs_action";
  return { capture_id: req.capture_id, overall, items: results, ...(fallback ? { fallback } : {}), ...(results.length === 0 ? { reason: "nothing_extracted" } : {}) };
}

async function finish(req, store, result) {
  await store.log({ capture_id: req.capture_id, result });
  await store.rememberResult(req.idempotency_key, result);
  return result;
}
export function toBkk(d) {
  const t = new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 19);
  return `${t}+07:00`;
}

/** In-memory store for unit tests. */
export function memoryStore({ failInsert = false } = {}) {
  const rows = new Map(), raws = [], logs = [], idem = new Map(), pending = [];
  let n = 0;
  return {
    rows, raws, logs, pending,
    async getByIdempotencyKey(k) { return idem.get(k) || null; },
    async rememberResult(k, r) { idem.set(k, r); },
    async saveRaw(r) { raws.push(r); },
    async insert(type, data) { if (failInsert) throw new Error("db down"); const id = `${type.slice(0, 3)}_${++n}`; rows.set(id, { type, ...data }); return id; },
    async get(id) { return rows.get(id) || null; },
    async log(e) { logs.push(e); },
    async savePending(p) { pending.push(p); return `pend_${pending.length}`; },
    async findDuplicateTxn(d) {
      for (const [id, r] of rows) {
        if (r.type !== "transaction") continue;
        if (d.reference && r.reference === d.reference) return { id, certain: true };
        if (r.amount === d.amount && r.category === d.category && r.occurred_at === d.occurred_at) return { id, certain: false };
      }
      return null;
    },
  };
}

