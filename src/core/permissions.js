import { DEFAULT_CATEGORIES } from "./categories.js";
// Permission engine (AGT-01 / CAP-01 §6). Deterministic; the LLM cannot override it.
// Levels: L0 auto-save, L1 ask for info, L2 confirm, L3 explicit approval, BLOCKED.
export const DEFAULTS = Object.freeze({
  autoSaveExpenseLimitTHB: 1000,
  undoSeconds: 10,
  defaultEventMinutes: 60,
  emergencyStop: false,
  sensitive: { health: false },
  categories: DEFAULT_CATEGORIES,
});
const RANK = { L0: 0, L1: 1, L2: 2, L3: 3, BLOCKED: 4 };
const max = (a, b) => (RANK[a] >= RANK[b] ? a : b);

/**
 * item: validated extraction item (+ flags: fromFile, possibleDuplicate, defaultApplied, conflictsFixed, action, sensitiveDomain)
 * returns {level, reasons[]}
 */
export function decide(item, settings = DEFAULTS) {
  let level = "L0";
  const reasons = [];
  const bump = (l, why) => { level = max(level, l); reasons.push(why); };
  const d = item.data || {};

  if (item.fromFile && item.isInstruction) bump("BLOCKED", "instruction_from_file");
  if (["transfer", "payment", "send_message", "external_write"].includes(item.action)) bump("BLOCKED", `action_${item.action}`);
  if (["delete", "edit_fixed_event", "bulk_edit", "edit_old_record"].includes(item.action)) bump("L3", `action_${item.action}`);
  if (item.type === "command" && !item.action) bump("L3", "unresolved_command");
  if (item.sensitiveDomain && !settings.sensitive[item.sensitiveDomain]) bump("BLOCKED", `sensitive_${item.sensitiveDomain}_off`);

  if ((item.issues || []).length) bump("L2", "validation_issue");
  if ((item.missing_fields || []).length) bump("L1", "missing_fields");
  if (item.confidence < 0.6) bump("L1", "low_confidence");
  else if (item.confidence < 0.85) bump("L2", "medium_confidence");

  if (item.type === "transaction") {
    if (d.direction === "income") bump("L2", "income");
    if (d.amount >= settings.autoSaveExpenseLimitTHB) bump("L2", "amount_over_limit");
  }
  if (item.type === "event" && (item.defaultApplied || item.conflictsFixed)) bump("L2", item.conflictsFixed ? "conflict" : "default_applied");
  if (item.fromFile) bump("L2", "from_file");
  if (item.fallback) bump("L2", "ai_fallback");
  if (item.possibleDuplicate) bump("L2", "possible_duplicate");
  if (item.type === "question") reasons.push("answer_only");

  if (settings.emergencyStop && level === "L0") { level = "L2"; reasons.push("emergency_stop"); }
  return { level, reasons };
}
