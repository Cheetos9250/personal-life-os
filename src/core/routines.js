// Pure validation for a future explicit routine log API. No DB writes or completion inference.
// Dates must be explicit ISO instants with timezone offsets; status never inferred from a plan.
const MAX_NOTES = 2000;
const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
function instant(v) {
  if (typeof v !== "string" || !ISO_OFFSET.test(v)) return false;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return false;
  const match = v.match(/([+-])(\d{2}):(\d{2})$/);
  if (match && (+match[2] > 23 || +match[3] > 59)) return false;
  // Date.parse normalizes invalid calendar dates on some runtimes; compare round-tripped local fields.
  const offsetMinutes = match ? (match[1] === "+" ? 1 : -1) * (+match[2] * 60 + +match[3]) : 0;
  const local = new Date(ms + offsetMinutes * 60000).toISOString();
  return local.slice(0, 16) === v.slice(0, 16) &&
    (!v.match(/T\d{2}:\d{2}:(\d{2})/) || local.slice(17, 19) === v.match(/T\d{2}:\d{2}:(\d{2})/)[1]);
}

export function validateRoutineLog(input) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, errors: ["object_required"] };
  if (typeof input.activity !== "string" || !input.activity.trim() || input.activity.trim().length > 160) errors.push("activity_invalid");
  if (!["planned", "done"].includes(input.status)) errors.push("status_invalid");
  if (own(input, "notes") && (typeof input.notes !== "string" || input.notes.length > MAX_NOTES)) errors.push("notes_invalid");
  if (own(input, "planned_at") && input.planned_at !== null && !instant(input.planned_at)) errors.push("planned_at_invalid");
  if (input.status === "done") {
    if (!instant(input.completed_at)) errors.push("completed_at_required");
    if (input.confirmed_by !== "user") errors.push("user_confirmation_required");
  } else {
    if (own(input, "completed_at") && input.completed_at !== null) errors.push("planned_cannot_be_completed");
    if (own(input, "confirmed_by") && input.confirmed_by !== null) errors.push("planned_cannot_be_confirmed");
  }
  if (own(input, "source") && !["manual", "capture", "import"].includes(input.source)) errors.push("source_invalid");
  return { ok: errors.length === 0, errors };
}
