// Monthly finance summary: this month vs the previous month, per category. Pure and read-only.
// Inputs are plain {category: satang} maps and totals; outputs are THB numbers.
const thb = (s) => Math.round(s) / 100;
const pct = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);

export function compareMonths(prevMonth, cur, prev) {
  const cats = new Set([...Object.keys(cur.byCat || {}), ...Object.keys(prev.byCat || {})]);
  const categories = [...cats].map((category) => {
    const now = cur.byCat?.[category] || 0, before = prev.byCat?.[category] || 0;
    return { category, thb: thb(now), prev_thb: thb(before), change_thb: thb(now - before), change_pct: pct(now, before) };
  }).sort((a, b) => b.thb - a.thb || b.prev_thb - a.prev_thb || a.category.localeCompare(b.category));
  return {
    month: prevMonth,
    expense_thb: thb(prev.expense), income_thb: thb(prev.income),
    expense_change_thb: thb(cur.expense - prev.expense), expense_change_pct: pct(cur.expense, prev.expense),
    income_change_thb: thb(cur.income - prev.income), income_change_pct: pct(cur.income, prev.income),
    has_data: prev.expense > 0 || prev.income > 0,
    categories,
  };
}
