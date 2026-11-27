// Monthly budgets per category: progress for the Money page and warnings (80% / 100%) for Telegram.
// Spending is the same expense sum the month view uses. Nothing here edits transactions, and amounts
// are never written to logs.
import { displayCategory } from "./core/categories.js";

const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);
const bkkMonth = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 7);

export const WARN_AT = 80, OVER_AT = 100;
export const budgetState = (pct) => (pct >= OVER_AT ? "over" : pct >= WARN_AT ? "warn" : "ok");

/** Expense totals (satang) per display category for one month. */
export async function spentByCategory(db, email, month) {
  const rows = (await db.prepare("SELECT category, SUM(amount_satang) AS s FROM transactions WHERE user_email=? AND deleted_at IS NULL AND direction='expense' AND occurred_at LIKE ? GROUP BY category").bind(email, `${month}-%`).all()).results;
  const out = {};
  for (const r of rows) { const c = displayCategory(r.category); out[c] = (out[c] || 0) + r.s; }
  return out;
}

/** Budgets with this month's spending. Money amounts in THB. */
export async function budgetView(db, email, month) {
  const [rows, spent] = await Promise.all([
    db.prepare("SELECT category, limit_satang FROM budgets WHERE user_email=? ORDER BY category").bind(email).all().then((r) => r.results),
    spentByCategory(db, email, month),
  ]);
  const items = rows.map((b) => {
    const s = spent[b.category] || 0, pct = Math.floor((s * 100) / b.limit_satang);
    return { category: b.category, limit_thb: b.limit_satang / 100, spent_thb: s / 100, remaining_thb: (b.limit_satang - s) / 100, pct, state: budgetState(pct) };
  }).sort((a, b) => b.pct - a.pct || a.category.localeCompare(b.category));
  const limit = rows.reduce((a, b) => a + b.limit_satang, 0), inBudget = rows.reduce((a, b) => a + (spent[b.category] || 0), 0);
  const unbudgeted = Object.entries(spent).filter(([c]) => !rows.some((b) => b.category === c)).reduce((a, [, v]) => a + v, 0);
  return { month, budgets: items,
    total: { limit_thb: limit / 100, spent_thb: inBudget / 100, pct: limit ? Math.floor((inBudget * 100) / limit) : 0 },
    unbudgeted_thb: unbudgeted / 100 };
}

const baht = (n) => `฿${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
/**
 * Reminder lines for categories at 80% or over 100% this month. One message per category, month and level
 * (key budget:<category>:<month>:warn|over), so crossing 100% after an 80% warning sends once more.
 */
export async function budgetAlerts(db, email, day) {
  const v = await budgetView(db, email, day.slice(0, 7));
  return v.budgets.filter((b) => b.state !== "ok").map((b) => ({
    key: `budget:${b.category}:${v.month}:${b.state}`,
    text: b.state === "over" ? `🔴 Budget over: ${b.category} ${baht(b.spent_thb)} of ${baht(b.limit_thb)} (${b.pct}%)`
      : `🟠 Budget ${b.pct}% used: ${b.category} ${baht(b.spent_thb)} of ${baht(b.limit_thb)} (${baht(b.remaining_thb)} left)`,
  }));
}

export async function handleBudgetsApi(db, email, method, p, body, url, settings, log = async () => {}) {
  const cats = settings?.categories || [];
  if (!p[2] && method === "GET") {
    const q = url?.searchParams?.get("month") || "";
    return J({ ...(await budgetView(db, email, /^\d{4}-\d{2}$/.test(q) ? q : bkkMonth())), categories: cats });
  }
  if (!p[2] && method === "POST") {
    const category = String(body?.category ?? "").trim();
    if (!cats.includes(category)) return err(400, "invalid_category", "Pick one of your spending categories.");
    const a = typeof body.limit === "number" ? body.limit : Number(String(body.limit ?? "").replace(/,/g, ""));
    if (!(a > 0) || a >= 1e7) return err(400, "invalid_limit", "Enter a monthly limit above 0.");
    const limit = Math.round(a * 100), t = new Date().toISOString();
    await db.prepare("INSERT INTO budgets (user_email,category,limit_satang,created_at,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_email,category) DO UPDATE SET limit_satang=excluded.limit_satang, updated_at=excluded.updated_at").bind(email, category, limit, t, t).run();
    await log("user", "budget_set", "budget", category);
    return J({ ...(await budgetView(db, email, bkkMonth())), categories: cats }, 201);
  }
  if (p[2] && method === "DELETE") {
    const category = decodeURIComponent(p[2]);
    const r = await db.prepare("DELETE FROM budgets WHERE user_email=? AND category=?").bind(email, category).run();
    if (!r.meta.changes) return err(404, "not_found", "No budget for that category.");
    await log("user", "budget_remove", "budget", category);
    return J({ ...(await budgetView(db, email, bkkMonth())), categories: cats });
  }
  return err(404, "not_found", "Endpoint not found.");
}
