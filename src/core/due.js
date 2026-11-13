// Date-only deadlines are end-of-day in Bangkok; timestamp deadlines are
// absolute instants. Never compare mixed Z/+07:00 ISO strings lexicographically.
import { isIsoDate } from "./dateResolver.js";

export const DUE_INSTANT_SQL =
  "(CASE WHEN length(due)=10 THEN julianday(due || 'T23:59:00+07:00') ELSE julianday(due) END)";

export function dueBangkokDay(due) {
  if (typeof due !== "string") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) return isIsoDate(due) ? due : null;
  // Date.parse can silently roll impossible Gregorian days into the next month.
  // Never infer a timezone for offset-free strings or accept unstructured dates.
  if (!isIsoDate(due.slice(0, 10)) ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(due))
    return null;
  const ms = Date.parse(due);
  return Number.isFinite(ms) ? new Date(ms + 7 * 3600000).toISOString().slice(0, 10) : null;
}
