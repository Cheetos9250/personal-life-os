// AI daily/weekly digest. Read-only: it only reads the summary numbers and writes text.
// If no AI provider is configured (or it fails) a plain rules-based text is returned instead,
// so the Today card and the Telegram messages (later) always have something to show.
import { complete } from "./extract.js";
import { buildSummary, addDays, bkkDay } from "./life.js";
import { studyFeed } from "./studyos.js";

export const DIGEST_KINDS = ["morning", "evening", "week"];

// Sunday weekly review: the week message ends with these questions. Replying to that message saves the answers to Journal.
export const REVIEW_TAG = "🪞 Weekly review";
export const REVIEW_QUESTIONS = ["What went well this week?", "What got in the way?", "What is one thing you'll do differently next week?"];
export const reviewPrompt = () => `${REVIEW_TAG}\n${REVIEW_QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join("\n")}\nReply to this message with your answers and I'll save them to your Journal.`;
/** The Journal text for an answer to the weekly review. */
export const reviewJournalText = (answer) => `${REVIEW_TAG}\n${REVIEW_QUESTIONS.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n\n${String(answer).trim()}`.slice(0, 5000);

const SYSTEM = `You write a short personal digest for one Thai university student's life app. Write in plain English, friendly and direct.
Use ONLY the numbers in <data>. Never invent items or numbers. Do not give medical or financial advice.
Format: 3 to 6 short lines. Start each line with a dash. Put the most urgent thing first (overdue or due-soon bills, exams within 7 days, tasks due today).
morning = plan for today. evening = review of today and what is still open. week = review of the last 7 days vs the week before, and one thing to improve.
If <data> has food numbers, they are rough estimates: mention them neutrally and never tell the person to eat less or lose weight.
Do not repeat the question or add a title.`;

const baht = (n) => `฿${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** Study OS items that matter in the next `days` days. */
function studyBits(feed, today, days = 7) {
  const to = addDays(today, days);
  return {
    exams: (feed?.exams || []).filter((x) => x.date >= today && x.date <= to).slice(0, 5).map((x) => ({ title: x.title, date: x.date })),
    tasks_due: (feed?.tasks || []).filter((t) => !t.done && t.date && t.date <= addDays(today, 2)).slice(0, 8).map((t) => ({ title: t.title, due: t.date })),
  };
}

/** Calendar + unread mail (headers only). Sent to the AI provider like the rest of the facts. */
const hhmm = (e) => (e.all_day ? "all day" : new Date(Date.parse(e.start) + 7 * 3600000).toISOString().slice(11, 16));
const googleFacts = (g) => (g ? { calendar_today: g.events_today.slice(0, 8).map((e) => ({ title: e.title, at: hhmm(e) })),
  calendar_tomorrow: g.events_tomorrow.slice(0, 5).map((e) => ({ title: e.title, at: hhmm(e) })),
  unread_mail: g.mail_unread, mail_top: g.mail.map((m) => ({ from: m.from, subject: m.subject })) } : {});

/** The numbers the AI (and the fallback) may use. Small on purpose. */
export function digestFacts(summary, study, kind) {
  const t = summary.today, w = summary.week;
  if (kind === "week") {
    return { kind, from: w.from, to: w.to,
      spent_thb: w.spend_thb, spent_prev_week_thb: w.spend_prev_thb, income_thb: w.income_thb, top_categories: w.top_categories,
      habit_rate_percent: w.habit_rate, habits: w.habits, tasks_done: w.tasks_done, tasks_doing: w.tasks_doing, tasks_backlog: w.tasks_backlog,
      inbox_to_sort: w.inbox_open, bills_paid: w.bills_paid, bills_paid_thb: w.bills_paid_thb, bills_next7: w.bills_next7,
      checkin_days: w.checkin_days, sleep_avg_h: w.sleep_avg, sleep_prev_avg_h: w.sleep_prev_avg, energy_avg: w.energy_avg, mood_avg: w.checkin_mood_avg, water_avg: w.water_avg,
      journal_days: w.journal_days, goals_due_soon: w.goals_due_soon, food: w.food?.days_logged ? { days_logged: w.food.days_logged, avg_kcal: w.food.avg_kcal, avg_protein_g: w.food.avg_protein, target_kcal: w.food.target_kcal } : null, study };
  }
  return { kind, date: t.date, spent_today_thb: t.spend_thb, spent_today_items: t.spend_count,
    habits_done: t.habits_done, habits_total: t.habits_total, journal_written_today: t.journal_written,
    doing_now: t.doing, backlog: t.backlog, inbox_to_sort: t.inbox_open, bills_due: t.bills_due, checkin_today: t.checkin,
    skincare_today: t.skin, unwatched_clips: t.clips_unwatched, study, ...googleFacts(t.google) };
}

const dueText = (b) => (b.state === "overdue" ? `${b.name} (${baht(b.amount_thb)}) is overdue` : b.days_left === 0 ? `${b.name} (${baht(b.amount_thb)}) is due today` : `${b.name} (${baht(b.amount_thb)}) is due in ${b.days_left} day${b.days_left === 1 ? "" : "s"}`);

/** Plain text used when AI is off or fails. Same facts, no model. */
export function fallbackDigest(f) {
  const L = [];
  if (f.kind === "week") {
    L.push(`Spent ${baht(f.spent_thb)} (the week before: ${baht(f.spent_prev_week_thb)}), received ${baht(f.income_thb)}.`);
    if (f.habit_rate_percent != null) L.push(`Habits done ${f.habit_rate_percent}% of the days.`);
    L.push(`Finished ${f.tasks_done} task${f.tasks_done === 1 ? "" : "s"}; ${f.tasks_doing} doing, ${f.tasks_backlog} in backlog.`);
    if (f.bills_next7?.length) L.push(`Bills in the next 7 days: ${f.bills_next7.map((b) => `${b.name} ${baht(b.amount_thb)}`).join(", ")}.`);
    if (f.sleep_avg_h != null) L.push(`Sleep averaged ${f.sleep_avg_h}h.`);
    if (f.food) L.push(`Food log: ${f.food.days_logged} day${f.food.days_logged === 1 ? "" : "s"} logged, about ${f.food.avg_kcal} kcal and ${f.food.avg_protein_g} g protein a day${f.food.target_kcal ? ` (target ${f.food.target_kcal} kcal)` : ""}. Estimates only.`);
    return L.map((x) => `- ${x}`).join("\n");
  }
  for (const b of f.bills_due || []) L.push(`${dueText(b)}.`);
  for (const e of f.calendar_today || []) L.push(`Calendar: ${e.title} (${e.at}).`);
  if (f.kind === "evening") for (const e of f.calendar_tomorrow || []) L.push(`Tomorrow: ${e.title} (${e.at}).`);
  if (f.unread_mail) L.push(`${f.unread_mail} unread important email${f.unread_mail === 1 ? "" : "s"}${f.mail_top?.[0] ? `, e.g. "${f.mail_top[0].subject}" from ${f.mail_top[0].from}` : ""}.`);
  for (const x of f.study?.exams || []) L.push(`Exam: ${x.title} on ${x.date}.`);
  for (const x of f.study?.tasks_due || []) L.push(`Study task: ${x.title}${x.due ? ` (due ${x.due})` : ""}.`);
  if (f.doing_now?.length) L.push(`Doing now: ${f.doing_now.slice(0, 3).join(", ")}.`);
  if (f.kind === "evening") {
    L.push(`Spent ${baht(f.spent_today_thb)} today in ${f.spent_today_items} item${f.spent_today_items === 1 ? "" : "s"}.`);
    if (f.habits_total) L.push(`Habits: ${f.habits_done}/${f.habits_total} done.`);
    if (!f.journal_written_today) L.push("No journal line yet today.");
  } else if (f.habits_total) L.push(`${f.habits_total} habit${f.habits_total === 1 ? "" : "s"} to tick today.`);
  if (f.inbox_to_sort) L.push(`${f.inbox_to_sort} note${f.inbox_to_sort === 1 ? "" : "s"} waiting in the Inbox.`);
  if (!L.length) L.push("Nothing urgent. Enjoy the quiet.");
  return L.map((x) => `- ${x}`).join("\n");
}

/**
 * Build the digest for a user. Returns { kind, text, source: "ai" | "rules", cached? }. Never throws.
 * AI text is stored per (kind, day). With cacheMinutes > 0 a stored text newer than that is returned without
 * calling the AI (the app uses 30, so opening Today often does not burn the daily AI allowance).
 * A plain-text fallback is never stored, so a short AI outage does not stick.
 */
export async function buildDigest(env, db, email, kind, { today = bkkDay(), ctx, fetchImpl = fetch, cacheMinutes = 0 } = {}) {
  const k = DIGEST_KINDS.includes(kind) ? kind : "morning";
  if (cacheMinutes > 0) {
    const row = await db.prepare("SELECT text, created_at FROM digest_cache WHERE user_email=? AND kind=? AND day=?").bind(email, k, today).first().catch(() => null);
    if (row && Date.now() - Date.parse(row.created_at) < cacheMinutes * 60000) return { kind: k, text: row.text, source: "ai", cached: true };
  }
  const summary = await buildSummary(db, email, today);
  let study = { exams: [], tasks_due: [] };
  try { study = studyBits(await studyFeed(env, email, ctx, fetchImpl), summary.today.date); } catch { /* Study OS is optional */ }
  const facts = digestFacts(summary, study, k);
  try {
    const text = (await complete(env, SYSTEM, `<data>${JSON.stringify(facts)}</data>\n\nWrite the ${k} digest.`, { maxTokens: 450, fetchImpl })).trim();
    if (text) {
      await db.prepare("INSERT INTO digest_cache (user_email,kind,day,text,created_at) VALUES (?,?,?,?,?) ON CONFLICT(user_email,kind,day) DO UPDATE SET text=excluded.text, created_at=excluded.created_at")
        .bind(email, k, today, text, new Date().toISOString()).run().catch(() => {});
      return { kind: k, text, source: "ai" };
    }
  } catch { /* fall through to the plain version */ }
  return { kind: k, text: fallbackDigest(facts), source: "rules" };
}
