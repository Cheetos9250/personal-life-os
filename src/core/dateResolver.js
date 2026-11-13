// Thai relative date/time resolver (CAP-T03). Deterministic: the LLM never computes dates.
// All results are Asia/Bangkok (+07:00). `now` is an ISO string with offset or a Date.

const TZ_OFFSET_MIN = 7 * 60;
const DAYS = [
  ["อาทิตย์", 0], ["จันทร์", 1], ["อังคาร", 2], ["พุธ", 3],
  ["พฤหัสบดี", 4], ["พฤหัส", 4], ["ศุกร์", 5], ["เสาร์", 6],
];

function bkkParts(now) {
  const d = new Date(new Date(now).getTime() + TZ_OFFSET_MIN * 60000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay() };
}
function addDays({ y, m, d }, n) {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), dow: t.getUTCDay() };
}
const pad = (n) => String(n).padStart(2, "0");
export const isoDate = (p) => `${p.y}-${pad(p.m)}-${pad(p.d)}`;

// Validate calendar values as well as their shape; Date parsing alone normalizes
// impossible days (for example February 31) into the following month.
export function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isBkkDateTime(value) {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+07:00$/.test(value) &&
    isIsoDate(value.slice(0, 10));
}

export const isDueDate = (value) => isIsoDate(value) || isBkkDateTime(value);

/** Resolve a Thai date phrase. Returns {dates:[iso...], ambiguous:boolean} or null. */
export function resolveDate(text, now) {
  const today = bkkParts(now);
  const one = (p) => ({ dates: [isoDate(p)], ambiguous: false });
  if (/มะรืน/.test(text)) return one(addDays(today, 2));
  if (/พรุ่งนี้/.test(text)) return one(addDays(today, 1));
  if (/เมื่อวาน/.test(text)) return one(addDays(today, -1));
  if (/วันนี้|คืนนี้|เย็นนี้|เช้านี้/.test(text)) return one(today);

  const iso = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (iso) {
    let y = +iso[3];
    if (y > 2400) y -= 543; // Buddhist Era → CE
    const date = { y, m: +iso[2], d: +iso[1] };
    return isIsoDate(isoDate(date)) ? one(date) : null;
  }

  for (const [name, dow] of DAYS) {
    if (!text.includes(name)) continue;
    const next = /หน้า/.test(text);
    let delta = (dow - today.dow + 7) % 7;
    if (next) {
      // "ศุกร์หน้า" is genuinely ambiguous in Thai: this coming one or the one after.
      const a = delta === 0 ? 7 : delta;
      return { dates: [isoDate(addDays(today, a)), isoDate(addDays(today, a + 7))], ambiguous: true };
    }
    if (delta === 0) {
      // Saying the weekday on that same weekday: today or next week?
      return { dates: [isoDate(today), isoDate(addDays(today, 7))], ambiguous: true };
    }
    return one(addDays(today, delta));
  }
  return null;
}

/** Resolve a Thai or 24h time phrase to "HH:MM", or null. */
export function resolveTime(text) {
  let m = text.match(/(\d{1,2})[:.](\d{2})/);
  if (m && +m[1] < 24 && +m[2] < 60) return `${pad(+m[1])}:${m[2]}`;
  const half = /ครึ่ง/.test(text) ? "30" : "00";
  const clock = (h) => Number.isInteger(h) && h >= 0 && h < 24 ? `${pad(h)}:${half}` : null;
  if ((m = text.match(/เที่ยงคืน/))) return clock(0);
  if ((m = text.match(/เที่ยง/))) return clock(12);
  if ((m = text.match(/บ่าย\s*(\d{1,2})?\s*(โมง)?/))) {
    const h = m[1] ? +m[1] : 1;
    // Do not construct 24:00 or 25:00 from out-of-range Thai phrases.
    return h >= 1 && h <= 11 ? clock(12 + h) : null;
  }
  if ((m = text.match(/(\d{1,2})\s*โมงเย็น/))) return +m[1] >= 1 ? clock(+m[1] + 12) : null;
  if ((m = text.match(/(\d{1,2})\s*ทุ่ม/))) return +m[1] >= 1 ? clock(+m[1] + 18) : null;
  if ((m = text.match(/ตี\s*(\d{1,2})/))) return +m[1] >= 1 ? clock(+m[1]) : null;
  if ((m = text.match(/(\d{1,2})\s*โมง(เช้า)?/))) return +m[1] >= 1 ? clock(+m[1]) : null;
  return null;
}

export const toBkkIso = (date, time) => `${date}T${time}:00+07:00`;
