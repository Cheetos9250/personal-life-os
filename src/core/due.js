// Date-only deadlines are end-of-day in Bangkok; timestamp deadlines are
// absolute instants. Never compare mixed Z/+07:00 ISO strings lexicographically.
import { isIsoDate } from "./dateResolver.js";

export const DUE_INSTANT_SQL =
  "(CASE WHEN length(due)=10 THEN julianday(due || 'T23:59:00+07:00') ELSE julianday(due) END)";

export function dueBangkokDay(due) {
  if (typeof due !== "string") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) return isIsoDate(due) ? due : null;
  const ms = Date.parse(due);
  return Number.isFinite(ms) ? new Date(ms + 7 * 3600000).toISOString().slice(0, 10) : null;
}
