// User-editable spending categories (Thai). Older records may still hold the English
// keys from the Notion import; they are mapped for display and AI fallback, never rewritten.
export const DEFAULT_CATEGORIES = Object.freeze(["อาหาร", "เดินทาง", "น้ำมัน", "สกินแคร์", "ยา", "เงินเดือน", "อื่นๆ"]);
export const LEGACY_LABEL = Object.freeze({
  Food: "อาหาร", Drink: "อาหาร", Transport: "เดินทาง", Fuel: "น้ำมัน", Skincare: "สกินแคร์",
  Health: "ยา", Shopping: "ช้อปปิ้ง", Bills: "ค่าบิล", Education: "การเรียน", Salary: "เงินเดือน", Other: "อื่นๆ",
});
export const displayCategory = (c) => LEGACY_LABEL[c] || c || "อื่นๆ";
export const fallbackCategory = (list) => (list.includes("อื่นๆ") ? "อื่นๆ" : list[list.length - 1]);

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
