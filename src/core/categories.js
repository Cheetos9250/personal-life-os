// User-editable spending categories (English UI). Older records may hold Thai names from v1 or
// English keys from the Notion import; both are mapped for display and AI fallback, never rewritten.
export const DEFAULT_CATEGORIES = Object.freeze(["Food", "Transport", "Fuel", "Skincare", "Medicine", "Salary", "Other"]);
export const LEGACY_LABEL = Object.freeze({
  Drink: "Food", Health: "Medicine",
  "อาหาร": "Food", "เดินทาง": "Transport", "น้ำมัน": "Fuel", "สกินแคร์": "Skincare", "ยา": "Medicine",
  "เงินเดือน": "Salary", "อื่นๆ": "Other", "ช้อปปิ้ง": "Shopping", "ค่าบิล": "Bills", "การเรียน": "Education",
});
export const displayCategory = (c) => LEGACY_LABEL[c] || c || "Other";
export const fallbackCategory = (list) => (list.includes("Other") ? "Other" : list[list.length - 1]);

/** A stored category list with old Thai default names shown in English. */
export const englishCategories = (list) =>
  Array.isArray(list) && list.length ? [...new Set(list.map((c) => displayCategory(String(c))))] : [...DEFAULT_CATEGORIES];

/** Maps any model/rule output onto the user's own list. */
export function toUserCategory(c, list) {
  if (!Array.isArray(list) || !list.length) return c;
  if (list.includes(c)) return c;
  const mapped = LEGACY_LABEL[c];
  return mapped && list.includes(mapped) ? mapped : fallbackCategory(list);
}

/** Validates a settings update: 1–20 unique names, each 1–20 characters. Returns null if invalid. */
export function cleanCategories(input) {
  if (!Array.isArray(input)) return null;
  const out = [...new Set(input.map((x) => String(x ?? "").trim()).filter(Boolean))];
  if (!out.length || out.length > 20 || out.some((x) => x.length > 20)) return null;
  return out;
}
