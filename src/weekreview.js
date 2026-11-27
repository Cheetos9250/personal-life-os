// Exact numbers appended to the Sunday weekly review (outside the AI text, so they are never invented):
// spending vs monthly budgets, deadlines and open tasks for the coming week, and the check-in trend.
import { addDays } from "./life.js";
import { displayCategory } from "./core/categories.js";
import { planSummary } from "./plan.js";

const baht = (n) => `฿${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const arrow = (a, b, unit = "") => (a == null || b == null || a === b ? "" : ` (${a > b ? "up" : "down"} from ${b}${unit})`);

/** Budget lines for this month. Empty when budgets are not set up (the table may not exist yet). */
export async function budgetLines(db, email, day) {
  const month = day.slice(0, 7);
  let limits;
  try { limits = (await db.prepare("SELECT category, limit_satang FROM budgets WHERE user_email=?").bind(email).all()).results; } catch { return []; }
  if (!limits.length) return [];
  const rows = (await db.prepare("SELECT category, SUM(amount_satang) AS s FROM transactions WHERE user_email=? AND deleted_at IS NULL AND direction='expense' AND occurred_at LIKE ? GROUP BY category").bind(email, `${month}-%`).all()).results;
  const spent = {};
  for (const r of rows) { const c = displayCategory(r.category); spent[c] = (spent[c] || 0) + r.s; }
  const items = limits.map((b) => ({ c: b.category, s: spent[b.category] || 0, l: b.limit_satang, pct: Math.floor(((spent[b.category] || 0) * 100) / b.limit_satang) })).sort((a, b) => b.pct - a.pct);
  const total = items.reduce((a, b) => a + b.s, 0), cap = items.reduce((a, b) => a + b.l, 0);
  const out = [`Month so far: ${baht(total / 100)} of ${baht(cap / 100)} budgeted (${Math.floor((total * 100) / cap)}%)`];
  for (const b of items.filter((x) => x.pct >= 80).slice(0, 4)) out.push(`${b.pct >= 100 ? "🔴" : "🟠"} ${b.c}: ${baht(b.s / 100)} of ${baht(b.l / 100)} (${b.pct}%)`);
  if (out.length === 1) out.push("All categories under 80%.");
  return out;
}

/** What is coming in the next 7 days: your deadlines, tasks due, tasks already late. */
export async function upcomingLines(db, email, day) {
  const to = addDays(day, 7), out = [];
  const dl = (await db.prepare("SELECT title, day FROM week_blocks WHERE user_email=? AND deleted_at IS NULL AND kind='deadline' AND day>=? AND day<=? ORDER BY day").bind(email, day, to).all()).results;
  for (const d of dl.slice(0, 5)) out.push(`⏳ ${d.day.slice(5)} ${d.title}`);
  const tasks = (await db.prepare("SELECT title, substr(due,1,10) AS d FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' AND due IS NOT NULL AND substr(due,1,10)>=? AND substr(due,1,10)<=? ORDER BY due LIMIT 5").bind(email, day, to).all()).results;
  for (const t of tasks) out.push(`✅ ${t.d.slice(5)} ${t.title}`);
  const late = await db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' AND due IS NOT NULL AND substr(due,1,10)<?").bind(email, day).first();
  if (late.n) out.push(`⚠️ ${late.n} open task${late.n === 1 ? " is" : "s are"} already past due`);
  return out.length ? out : ["Nothing due in the next 7 days."];
}

export function checkinLines(w) {
  if (!w.checkin_days) return ["No check-ins this week."];
  const L = [`Checked in ${w.checkin_days} of 7 days`];
  if (w.sleep_avg != null) L.push(`Sleep ${w.sleep_avg}h a night${arrow(w.sleep_avg, w.sleep_prev_avg, "h")}`);
  if (w.checkin_mood_avg != null) L.push(`Mood ${w.checkin_mood_avg}/5${arrow(w.checkin_mood_avg, w.checkin_mood_prev_avg, "/5")}`);
  L.push(`Exercise on ${w.exercise_days ?? 0} day${w.exercise_days === 1 ? "" : "s"}`);
  return L;
}

/** The block added to the week message. */
export async function weekReviewBlock(db, email, day) {
  const sections = [];
  const b = await budgetLines(db, email, day).catch(() => []);
  if (b.length) sections.push(`💰 Budgets\n${b.map((x) => `- ${x}`).join("\n")}`);
  sections.push(`📌 Next 7 days\n${(await upcomingLines(db, email, day)).map((x) => `- ${x}`).join("\n")}`);
  const w = (await planSummary(db, email, day)).week;
  sections.push(`🩺 Check-in trend (not medical advice)\n${checkinLines(w).map((x) => `- ${x}`).join("\n")}`);
  return sections.join("\n\n");
}
