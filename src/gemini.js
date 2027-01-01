// Read-only access for Gemini (and any MCP client), same pattern as Study OS:
//   GET  /gemini/summary          Markdown overview, for the Google Apps Script that fills the Doc "Life OS live"
//   GET  /gemini/export           every table as rows, for the Sheet "Life OS data"
//   GET  /gemini/code             the app's source code (bundled at deploy), for the "Life OS code – …" Docs
//   POST /gemini/mcp[/<token>]    MCP (Streamable HTTP, JSON responses) with read-only tools
// Auth: secret GEMINI_READ_TOKEN (32+ letters/digits/-/_), as "Authorization: Bearer <token>" or in the MCP path.
// Changing the secret revokes every client. Nothing here writes to the database.
import { displayCategory } from "./core/categories.js";
import { buildSummary, streaks, addDays } from "./life.js";
import { billView, checkinInsights, COLUMN } from "./plan.js";
import { classroomActive, hideNotionClassroom } from "./classroom.js";
import { moneyOn, remoteMoneySource } from "./moneyos.js";
import { clipsOn, clipsSummary, remoteClipsSource } from "./clipsos.js";
import { checkServiceToken } from "./service-token.js";
// Source code bundled at deploy by scripts/build-gemini-code.mjs (the committed file is an empty placeholder).
import CODE from "./gemini-code.json" with { type: "json" };

const PROTOCOL = "2025-06-18";
// Journal, daily check-ins (sleep/mood), skincare and account balances stay out of every Gemini output unless the
// owner sets the Worker variable GEMINI_SHARE_PRIVATE=on. A leaked read token then cannot reveal them.
export const PRIVATE_SHEETS = ["Journal", "Checkins", "Skincare", "Products", "Balances"];
export const sharePrivate = (env) => String(env?.GEMINI_SHARE_PRIVATE || "").toLowerCase() === "on";
const HIDDEN = (what) => `## ${what}\n- Hidden (private). The owner can share it by setting GEMINI_SHARE_PRIVATE=on.\n`;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
// The MCP URL token is deprecated and can be disabled with GEMINI_ALLOW_LEGACY_TOKEN_PATH=off.
export const legacyGeminiPathTokenAllowed = (env) => !["off", "false", "0"].includes(String(env?.GEMINI_ALLOW_LEGACY_TOKEN_PATH || "").toLowerCase());
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra } });
const bkk = (now) => new Date(now + 7 * 3600e3).toISOString();
export const thb = (n) => "฿" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const addMonths = (m, n) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const list = (s) => { try { const v = JSON.parse(s || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const one = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const cell = (v) => { const s = String(v ?? ""); return s.length > 45000 ? s.slice(0, 45000) + "…" : s; };

async function all(db, sql, ...args) { return (await db.prepare(sql).bind(...args).all()).results || []; }

async function money(db, email, month) {
  const rows = await all(db, "SELECT direction, category, amount_satang FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at LIKE ?", email, `${month}-%`);
  const by = {}; let spent = 0, received = 0;
  for (const r of rows) {
    const v = r.amount_satang / 100;
    if (r.direction === "income") received += v;
    else { spent += v; const c = displayCategory(r.category); by[c] = (by[c] || 0) + v; }
  }
  return { month, spent, received, left: received - spent, by: Object.entries(by).sort((a, b) => b[1] - a[1]) };
}

async function transactions(db, email, { month, category, limit = 50 } = {}) {
  const rows = month
    ? await all(db, "SELECT occurred_at, direction, amount_satang, category, description, reference FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at LIKE ? ORDER BY occurred_at DESC, created_at DESC", email, `${month}-%`)
    : await all(db, "SELECT occurred_at, direction, amount_satang, category, description, reference FROM transactions WHERE user_email=? AND deleted_at IS NULL ORDER BY occurred_at DESC, created_at DESC LIMIT 5000", email);
  return rows.map((r) => ({ ...r, category: displayCategory(r.category), amount: r.amount_satang / 100 }))
    .filter((r) => !category || r.category.toLowerCase() === String(category).toLowerCase()).slice(0, limit);
}

// `cs` (optional): Clips OS rows (src/clipsos.js) instead of the Life OS clips table.
async function clips(db, email, { q, status, limit = 30 } = {}, cs = null) {
  const rows = cs ? await cs.rows() : await all(db, "SELECT url, platform, title, author, note, summary, key_points, tags, topic, ai_status, status, created_at FROM clips WHERE user_email=? AND deleted_at IS NULL ORDER BY status='done', created_at DESC LIMIT 2000", email);
  const needle = String(q || "").toLowerCase();
  return rows.filter((c) => (!status || status === "all" || c.status === status) &&
    (!needle || [c.title, c.summary, c.note, c.tags, c.topic, c.author].some((x) => String(x || "").toLowerCase().includes(needle)))).slice(0, limit);
}

async function balances(db, email) {
  return all(db, `SELECT a.name, a.kind, s.balance_satang, s.observed_at FROM balance_accounts a
    LEFT JOIN account_balance_snapshots s ON s.id = (SELECT id FROM account_balance_snapshots x WHERE x.account_id=a.id AND x.user_email=a.user_email AND x.deleted_at IS NULL ORDER BY observed_at DESC, created_at DESC LIMIT 1)
    WHERE a.user_email=? AND a.archived_at IS NULL ORDER BY a.name`, email);
}

/** Where money comes from: Life OS tables (default) or Money OS once the switch is on (src/moneyos.js). */
export const localMoney = (db, email) => ({ remote: false, money: (m) => money(db, email, m), transactions: (o) => transactions(db, email, o),
  balances: () => balances(db, email), bills: null, summary: async () => undefined });
// The same object also says where clips come from (`clips`: null = Life OS table) once the Clips OS switch is on.
export const moneySourceFor = (env, email) => ({ ...(moneyOn(env) ? remoteMoneySource(env) : localMoney(env.DB, email)),
  clips: clipsOn(env) ? remoteClipsSource(env) : null, clipSummary: () => clipsSummary(env) });

async function tasks(db, email) {
  const own = await all(db, "SELECT title, due, priority, status FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' ORDER BY due IS NULL, due LIMIT 200", email);
  const hide = hideNotionClassroom(await classroomActive(db, email));
  const notion = await all(db, "SELECT title, due, priority, source FROM external_tasks WHERE user_email=? AND status='open'" + hide + " ORDER BY due IS NULL, due LIMIT 200", email).catch(() => []);
  return [...own.map((t) => ({ ...t, source: "Life OS" })), ...notion.map((t) => ({ title: t.title, due: t.due, priority: t.priority, status: "open", source: t.source === "classroom" ? "Google Classroom" : "Notion" }))];
}

// Quick Inbox, projects, task board, bills & subscriptions, daily check-ins.
async function planData(db, email, day, ms = localMoney(db, email)) {
  const [inbox, projects, goals, board, bills, checkins] = await Promise.all([
    all(db, "SELECT text, created_at FROM inbox_notes WHERE user_email=? AND deleted_at IS NULL AND processed_at IS NULL ORDER BY created_at DESC LIMIT 500", email),
    all(db, "SELECT id, name, goal_id, status FROM projects WHERE user_email=? AND deleted_at IS NULL ORDER BY status='active' DESC, created_at", email),
    all(db, "SELECT id, title FROM goals WHERE user_email=? AND deleted_at IS NULL", email),
    all(db, "SELECT title, due, priority, status, project_id, goal_id, completed_at FROM tasks WHERE user_email=? AND deleted_at IS NULL ORDER BY status='done', due IS NULL, due LIMIT 2000", email),
    ms.remote ? ms.bills() : all(db, "SELECT * FROM bills WHERE user_email=? AND deleted_at IS NULL ORDER BY active DESC, next_due", email),
    all(db, "SELECT day, mood, energy, energy_am, water, sleep_hours, sleep_quality, note FROM checkins WHERE user_email=? ORDER BY day DESC LIMIT 400", email),
  ]);
  const goalName = new Map(goals.map((g) => [g.id, g.title])), projName = new Map(projects.map((p) => [p.id, p.name]));
  const tasksOut = board.map((t) => ({ ...t, column: { backlog: "Backlog", doing: "Doing", done: "Done" }[COLUMN[t.status] || "backlog"],
    project: projName.get(t.project_id) || "", goal: goalName.get(t.goal_id) || "" }));
  const projOut = projects.map((p) => { const ts = board.filter((t) => t.project_id === p.id), done = ts.filter((t) => t.status === "done").length;
    return { name: p.name, status: p.status, goal: goalName.get(p.goal_id) || "", done, total: ts.length }; });
  return { inbox, projects: projOut, tasks: tasksOut, bills: ms.remote ? bills : bills.map((b) => billView(b, day)), checkins, insights: checkinInsights(checkins.filter((c) => c.day >= addDays(day, -29))) };
}
function planMd(P, priv = false) {
  const open = P.tasks.filter((t) => t.column !== "Done"), sub = P.bills.filter((b) => b.active);
  const total = sub.reduce((a, b) => a + b.monthly_thb, 0);
  const ck = (c) => [c.sleep_hours != null ? `slept ${c.sleep_hours}h` : "", c.sleep_quality ? `sleep quality ${c.sleep_quality}/5` : "", c.energy_am ? `morning energy ${c.energy_am}/5` : "",
    c.mood ? `mood ${c.mood}/5` : "", c.energy ? `evening energy ${c.energy}/5` : "", c.water != null ? `water ${c.water} glasses` : "", c.note ? one(c.note) : ""].filter(Boolean).join(", ");
  return ["## Quick Inbox (not sorted yet)", ...(P.inbox.length ? P.inbox.slice(0, 50).map((i) => `- ${i.created_at.slice(0, 10)} ${one(i.text)}`) : ["- Empty"]), "",
    "## Projects", ...(P.projects.length ? P.projects.map((p) => `- ${one(p.name)} · ${p.status} · ${p.done}/${p.total} tasks done${p.goal ? ` · for goal: ${one(p.goal)}` : ""}`) : ["- None"]), "",
    "## Task board", ...(open.length ? open.slice(0, 100).map((t) => `- [${t.column}] ${one(t.title)}${t.due ? ` · due ${String(t.due).slice(0, 10)}` : ""}${t.priority === "high" ? " · high priority" : ""}${t.project ? ` · project: ${one(t.project)}` : ""}${t.goal ? ` · goal: ${one(t.goal)}` : ""}`) : ["- No open tasks"]), "",
    "## Bills and subscriptions", `About ${thb(total)} a month in active bills.`,
    ...(P.bills.length ? P.bills.map((b) => `- ${one(b.name)}: ${thb(b.amount_thb)} ${b.cycle} · next ${b.next_due}${b.state === "overdue" ? " · OVERDUE" : b.state === "due_soon" ? ` · due in ${b.days_left} day${b.days_left === 1 ? "" : "s"}` : b.state === "paused" ? " · paused" : ""}`) : ["- None"]), "",
    ...(priv ? [] : [HIDDEN("Daily check-ins")]), ...(!priv ? [] : ["## Daily check-ins (last 14 days)", `30-day averages: mood ${P.insights.mood_avg ?? "–"}/5 · energy ${P.insights.energy_avg ?? "–"}/5 · sleep ${P.insights.sleep_avg ?? "–"}h · water ${P.insights.water_avg ?? "–"} glasses`,
    ...P.insights.notes.map((n) => `- ${n}`), ...(P.checkins.length ? P.checkins.slice(0, 14).map((c) => `- ${c.day}: ${ck(c) || "empty"}`) : ["- None yet"]), ""])];
}

const events = (db, email, from, limit = 50) =>
  all(db, 'SELECT title, start, "end", schedule_type, location FROM events WHERE user_email=? AND deleted_at IS NULL AND start >= ? ORDER BY start LIMIT ?', email, from, limit);

const clipMd = (c) => [`- **${one(c.title) || c.url}** (${c.platform}${c.topic ? `, ${c.topic}` : ""}, ${c.status === "done" ? "watched" : "unwatched"}, saved ${c.created_at.slice(0, 10)})`,
  c.summary ? `  ${one(c.summary)}` : "", ...list(c.key_points).map((k) => `  - ${one(k)}`),
  c.note ? `  Note: ${one(c.note)}` : "", list(c.tags).length ? `  Tags: ${list(c.tags).map((t) => "#" + t).join(" ")}` : "", `  Link: ${c.url}`].filter(Boolean).join("\n");

// Habits, journal, goals, skincare. Skin photo data is never read here (only counts).
async function lifeData(db, email, day, ms = localMoney(db, email)) {
  const [sum, habits, checks, journal, goals, skinLogs, products] = await Promise.all([
    Promise.all([ms.summary(), ms.clipSummary?.()]).then(([money, clips]) => buildSummary(db, email, day, { money, clips })),
    all(db, "SELECT id, name FROM habits WHERE user_email=? AND archived_at IS NULL ORDER BY created_at", email),
    all(db, "SELECT habit_id, day FROM habit_checks WHERE user_email=? AND day>=?", email, addDays(day, -400)),
    all(db, "SELECT day, mood, text FROM journal_entries WHERE user_email=? AND deleted_at IS NULL ORDER BY day DESC, created_at DESC LIMIT 500", email),
    all(db, "SELECT title, why, target_date, status, progress, steps FROM goals WHERE user_email=? AND deleted_at IS NULL ORDER BY status='active' DESC, target_date", email),
    all(db, "SELECT day, am, pm, rating, concerns, note FROM skin_logs WHERE user_email=? ORDER BY day DESC LIMIT 400", email),
    all(db, "SELECT name, kind, slot, opened_at, active FROM skin_products WHERE user_email=? AND deleted_at IS NULL ORDER BY active DESC, slot", email),
  ]);
  const week = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6));
  const habitRows = habits.map((h) => { const d = checks.filter((c) => c.habit_id === h.id).map((c) => c.day); return { name: h.name, last7: week.map((w) => (d.includes(w) ? "x" : "·")).join(""), ...streaks(d, day) }; });
  const goalRows = goals.map((g) => { const st = list(g.steps); return { ...g, steps: st, progress: st.length ? Math.round((st.filter((x) => x.done).length / st.length) * 100) : g.progress }; });
  return { sum, habits: habitRows, journal, goals: goalRows, skinLogs, products };
}
function lifeMd(L, priv = false) {
  const w = L.sum.week, recent = L.journal.filter((j) => j.day >= w.from);
  return ["## Last 7 days (" + w.from + " to " + w.to + ")",
    `${w.spend_thb == null ? "Money: not available" : `Spent ${thb(w.spend_thb)} (week before ${thb(w.spend_prev_thb)})`} · ${w.clips_saved == null ? "clips: not available" : `clips saved ${w.clips_saved}, watched ${w.clips_watched}, unwatched ${w.clips_unwatched}`}` +
      ` · habits ${w.habit_rate == null ? "none" : w.habit_rate + "% done"} ${priv ? ` · journal on ${w.journal_days}/7 days${w.mood_avg != null ? `, mood ${w.mood_avg}/5` : ""}` : ""}` +
      (priv ? ` · skin ${w.skin_rating_avg ?? "–"}/5 (week before ${w.skin_rating_prev_avg ?? "–"}), full routine ${w.skin_routine_days}/7 days` : ""), "",
    "## Habits (last 7 days, x = done)", ...(L.habits.length ? L.habits.map((h) => `- ${one(h.name)}: ${h.last7} · streak ${h.streak} · best ${h.best}`) : ["- None"]), "",
    "## Long-term goals", ...(L.goals.length ? L.goals.map((g) => `- ${one(g.title)} · ${g.status} · ${g.progress}%${g.target_date ? ` · target ${g.target_date}` : ""}${g.why ? ` · why: ${one(g.why)}` : ""}${g.steps.length ? ` · steps: ${g.steps.map((x) => (x.done ? "[x] " : "[ ] ") + one(x.text)).join("; ")}` : ""}`) : ["- None"]), "",
    ...(priv ? [] : [HIDDEN("Journal"), HIDDEN("Skincare")]), ...(!priv ? [] : ["## Journal (last 7 days)", ...(recent.length ? recent.map((j) => `- ${j.day}${j.mood ? ` (mood ${j.mood}/5)` : ""}: ${one(j.text).slice(0, 600)}`) : ["- No entries"]), "",
    "## Skincare", "Products in use: " + (L.products.filter((p) => p.active).map((p) => `${one(p.name)} (${p.kind}, ${p.slot})`).join(", ") || "none"),
    ...(L.skinLogs.slice(0, 14).map((l) => `- ${l.day}: AM ${l.am ? "yes" : "no"}, PM ${l.pm ? "yes" : "no"}${l.rating ? `, skin ${l.rating}/5` : ""}${list(l.concerns).length ? `, ${list(l.concerns).join(", ")}` : ""}${l.note ? ` · ${one(l.note)}` : ""}`)),
    `Progress photos this week: ${w.skin_photos} (photos are not shared here).`, ""])];
}

export async function overview(db, email, now = Date.now(), ms = localMoney(db, email), priv = false) {
  const iso = bkk(now), day = iso.slice(0, 10), month = day.slice(0, 7);
  const [m, recent, bal, open, ev, cl] = await Promise.all([
    ms.money(month), ms.transactions({ month, limit: 20 }), ms.balances(), tasks(db, email),
    events(db, email, `${day}T00:00:00+07:00`, 30), clips(db, email, { limit: 30 }, ms.clips),
  ]);
  const trend = [];
  for (let i = 5; i >= 0; i--) trend.push(await ms.money(addMonths(month, -i)));
  const clipsDown = !cl.length && !!(await ms.clips?.unavailable());
  const life = lifeMd(await lifeData(db, email, day, ms), priv);
  const plan = planMd(await planData(db, email, day, ms), priv);
  const sf = await db.prepare("SELECT json, fetched_at FROM study_feed WHERE user_email=?").bind(email).first().catch(() => null);
  let study = [];
  try {
    const f = sf?.json ? JSON.parse(sf.json) : null;
    if (f) study = ["## From Study OS (read-only copy" + (sf.fetched_at ? `, updated ${sf.fetched_at.slice(0, 16).replace("T", " ")} UTC` : "") + ")",
      ...(f.exams || []).filter((x) => x.date >= day).map((x) => `- Exam: ${one(x.title)} on ${x.date}`),
      ...((f.tasks || []).filter((t) => !t.done).map((t) => `- ${one(t.title)}${t.date ? ` · due ${t.date}` : ""}${t.pri === "high" ? " · high priority" : ""}`)), ""];
  } catch { study = []; }
  const out = [`# Life OS overview`, `Today: ${day} (Bangkok). Amounts in Thai baht. Read-only copy of the owner's personal Life OS.`, "",
    `## Money: ${month}`, m.unavailable ? "Money OS is not answering right now, so money is missing from this copy." : `Spent ${thb(m.spent)} · Received ${thb(m.received)} · Left over ${thb(m.left)}`, "",
    "### Where the money went", ...(m.by.length ? m.by.map(([c, v]) => `- ${c}: ${thb(v)} (${m.spent ? Math.round((v / m.spent) * 100) : 0}%)`) : ["- No spending this month yet"]), "",
    "### Last 6 months", "| Month | Spent | Received |", "|---|---|---|", ...trend.map((t) => `| ${t.month} | ${thb(t.spent)} | ${thb(t.received)} |`), "",
    "### Latest entries this month", ...(recent.length ? recent.map((t) => `- ${t.occurred_at} ${t.direction === "income" ? "+" : "−"}${thb(t.amount)} ${t.category}${t.description ? ` · ${one(t.description)}` : ""}`) : ["- None"]), "",
    ...(!priv ? [HIDDEN("Account balances")] : ["### Account balances (last recorded, not live bank data)"]), ...(!priv ? [] : bal.length ? bal.map((b) => `- ${b.name} (${b.kind}): ${b.balance_satang == null ? "no balance yet" : `${thb(b.balance_satang / 100)} on ${String(b.observed_at).slice(0, 10)}`}`) : ["- No accounts"]), "",
    "## Schedule (from today)", ...(ev.length ? ev.map((e) => `- ${e.start.slice(0, 16).replace("T", " ")}–${e["end"].slice(11, 16)} ${one(e.title)}${e.location ? ` @ ${one(e.location)}` : ""}${e.schedule_type === "flexible" ? " (flexible)" : ""}`) : ["- Nothing scheduled"]), "",
    "## Open tasks", ...(open.length ? open.map((t) => `- ${one(t.title)}${t.due ? ` · due ${String(t.due).slice(0, 10)}` : ""}${t.priority === "high" ? " · high priority" : ""}${t.status === "in_progress" ? " · in progress" : ""} (${t.source})`) : ["- None"]), "",
    "## Saved clips (unwatched first)", ...(cl.length ? cl.map(clipMd) : [clipsDown ? "- Clips OS is not answering right now" : "- No clips yet"]), "",
    ...plan, ...study, ...life];
  return out.join("\n");
}

export async function exportSheets(db, email, now = Date.now(), ms = localMoney(db, email), priv = false) {
  const day = bkk(now).slice(0, 10);
  const [txns, cl, bal, open, ev] = await Promise.all([
    ms.transactions({ limit: 5000 }), clips(db, email, { limit: 2000 }, ms.clips), ms.balances(), tasks(db, email),
    events(db, email, `${addMonths(day.slice(0, 7), -3)}-01T00:00:00+07:00`, 1000),
  ]);
  const md = await overview(db, email, now, ms, priv);
  const L = await lifeData(db, email, day, ms);
  const P = await planData(db, email, day, ms);
  const sheets = {
    Summary: md.split("\n").map((l) => [cell(l)]),
    Transactions: [["Date", "Type", "Amount (THB)", "Category", "Details", "Slip reference"],
      ...txns.map((t) => [t.occurred_at, t.direction, String(t.amount), t.category, cell(t.description), t.reference || ""])],
    Clips: [["Saved", "Status", "Platform", "Title", "Author", "Topic", "Summary", "Key points", "Tags", "Note", "Link"],
      ...cl.map((c) => [c.created_at.slice(0, 10), c.status === "done" ? "watched" : "unwatched", c.platform, cell(c.title), cell(c.author), c.topic || "",
        cell(c.summary), cell(list(c.key_points).join(" / ")), list(c.tags).join(", "), cell(c.note), c.url])],
    Tasks: [["Task", "Due", "Priority", "Status", "Source"], ...open.map((t) => [cell(t.title), t.due || "", t.priority || "", t.status || "", t.source])],
    Events: [["Start", "End", "Event", "Type", "Location"], ...ev.map((e) => [e.start, e["end"], cell(e.title), e.schedule_type, cell(e.location)])],
    Balances: [["Account", "Kind", "Last balance (THB)", "Recorded at"], ...bal.map((b) => [b.name, b.kind, b.balance_satang == null ? "" : String(b.balance_satang / 100), b.observed_at || ""])],
    Habits: [["Habit", "Last 7 days (x = done)", "Streak", "Best streak"], ...L.habits.map((h) => [cell(h.name), h.last7, String(h.streak), String(h.best)])],
    Journal: [["Date", "Mood (1-5)", "Entry"], ...L.journal.map((j) => [j.day, j.mood == null ? "" : String(j.mood), cell(j.text)])],
    Goals: [["Goal", "Status", "Progress %", "Target date", "Why", "Steps"], ...L.goals.map((g) => [cell(g.title), g.status, String(g.progress), g.target_date || "", cell(g.why), cell(g.steps.map((x) => (x.done ? "[x] " : "[ ] ") + x.text).join(" / "))])],
    Skincare: [["Date", "Morning", "Night", "Skin (1-5)", "Concerns", "Note"], ...L.skinLogs.map((l) => [l.day, l.am ? "yes" : "no", l.pm ? "yes" : "no", l.rating == null ? "" : String(l.rating), list(l.concerns).join(", "), cell(l.note)])],
    Products: [["Product", "Type", "When", "Opened", "In use"], ...L.products.map((p) => [cell(p.name), p.kind, p.slot, p.opened_at || "", p.active ? "yes" : "no"])],
    Inbox: [["Saved", "Text"], ...P.inbox.map((i) => [i.created_at.slice(0, 10), cell(i.text)])],
    Projects: [["Project", "Status", "Tasks done", "Tasks total", "Goal"], ...P.projects.map((p) => [cell(p.name), p.status, String(p.done), String(p.total), cell(p.goal)])],
    Board: [["Task", "Column", "Due", "Priority", "Project", "Goal", "Completed"], ...P.tasks.map((t) => [cell(t.title), t.column, t.due ? String(t.due).slice(0, 10) : "", t.priority || "", cell(t.project), cell(t.goal), t.completed_at || ""])],
    Bills: [["Bill", "Amount (THB)", "Repeats", "Next charge", "State", "Per month (THB)", "Last paid", "Category"], ...P.bills.map((b) => [cell(b.name), String(b.amount_thb), b.cycle, b.next_due, b.state, String(b.monthly_thb), b.last_paid_at || "", b.category])],
    Checkins: [["Date", "Sleep (h)", "Sleep quality (1-5)", "Morning energy (1-5)", "Mood (1-5)", "Evening energy (1-5)", "Water (glasses)", "Note"],
      ...P.checkins.map((c) => [c.day, c.sleep_hours == null ? "" : String(c.sleep_hours), c.sleep_quality == null ? "" : String(c.sleep_quality), c.energy_am == null ? "" : String(c.energy_am),
        c.mood == null ? "" : String(c.mood), c.energy == null ? "" : String(c.energy), c.water == null ? "" : String(c.water), cell(c.note)])],
  };
  if (!priv) for (const name of PRIVATE_SHEETS) delete sheets[name];
  return sheets;
}

const RO = { readOnlyHint: true, openWorldHint: false };
export const TOOLS = [
  { name: "get_overview", title: "Life OS overview", description: "Live summary of the owner's Life OS: this month's spending by category, 6-month trend, latest entries, account balances, schedule, open tasks, saved video clips with AI summaries, and the Quick Inbox. Call this first.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: RO },
  { name: "get_transactions", title: "Money entries", description: "Income and expense entries (amounts in THB), newest first. Filter by month (YYYY-MM) and category.",
    inputSchema: { type: "object", properties: { month: { type: "string", pattern: "^\\d{4}-\\d{2}$" }, category: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 500 } }, additionalProperties: false }, annotations: RO },
  { name: "get_clips", title: "Saved clips", description: "Video clips the owner saved (TikTok, YouTube, Instagram, Facebook) with AI summary, key points, tags and note. Search with q; filter by status.",
    inputSchema: { type: "object", properties: { q: { type: "string" }, status: { type: "string", enum: ["all", "new", "done"] }, limit: { type: "integer", minimum: 1, maximum: 200 } }, additionalProperties: false }, annotations: RO },
  { name: "get_life", title: "Habits, journal, goals, skincare", description: "Last 7 days summary, habits with streaks, long-term goals with steps, recent journal entries (mood 1-5), skincare routine, skin ratings and products in use.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: RO },
  { name: "get_plan", title: "Inbox, projects, bills, check-ins", description: "Quick Inbox items not sorted yet, projects with progress and linked goals, the task board (Backlog / Doing / Done), recurring bills and subscriptions with next charge dates, and daily check-ins (sleep, energy, mood, water) with 30-day patterns.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: RO },
  { name: "get_tasks", title: "Tasks and schedule", description: "Open tasks (Life OS and Notion) and upcoming events.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: RO },
];

class RpcError extends Error { constructor(code, message) { super(message); this.code = code; } }

export async function callTool(db, email, name, args, now, ms = localMoney(db, email), priv = false) {
  args = args && typeof args === "object" ? args : {};
  if (name === "get_overview") return overview(db, email, now, ms, priv);
  if (name === "get_transactions") {
    if (args.month && !/^\d{4}-\d{2}$/.test(args.month)) throw new RpcError(-32602, "month must be YYYY-MM");
    const rows = await ms.transactions({ month: args.month, category: args.category, limit: Math.min(500, Number(args.limit) || 100) });
    return rows.length ? rows.map((t) => `- ${t.occurred_at} ${t.direction === "income" ? "+" : "−"}${thb(t.amount)} ${t.category}${t.description ? ` · ${one(t.description)}` : ""}`).join("\n") : "No entries found.";
  }
  if (name === "get_clips") {
    const rows = await clips(db, email, { q: args.q, status: args.status, limit: Math.min(200, Number(args.limit) || 30) }, ms.clips);
    if (!rows.length && await ms.clips?.unavailable()) return "Clips OS is not answering right now.";
    return rows.length ? rows.map(clipMd).join("\n") : "No clips found.";
  }
  if (name === "get_life") return lifeMd(await lifeData(db, email, bkk(now).slice(0, 10), ms), priv).join("\n");
  if (name === "get_plan") return planMd(await planData(db, email, bkk(now).slice(0, 10), ms), priv).join("\n");
  if (name === "get_tasks") {
    const day = bkk(now).slice(0, 10);
    const [open, ev] = await Promise.all([tasks(db, email), events(db, email, `${day}T00:00:00+07:00`, 50)]);
    return ["## Open tasks", ...(open.length ? open.map((t) => `- ${one(t.title)}${t.due ? ` · due ${String(t.due).slice(0, 10)}` : ""} (${t.source})`) : ["- None"]), "",
      "## Upcoming events", ...(ev.length ? ev.map((e) => `- ${e.start.slice(0, 16).replace("T", " ")} ${one(e.title)}`) : ["- None"])].join("\n");
  }
  throw new RpcError(-32602, "Unknown tool: " + name);
}

async function rpc(db, email, msg, now, ms, priv = false) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Invalid request" } };
  const isNote = msg.id === undefined;
  try {
    let result;
    switch (msg.method) {
      case "initialize":
        result = { protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : PROTOCOL, capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "life-os", title: "Life OS", version: "1.0.0" }, instructions: "Read-only access to one person's Life OS (money, bills, clips, tasks, projects, schedule, habits, check-ins). Use get_overview first. Amounts are Thai baht." };
        break;
      case "ping": result = {}; break;
      case "tools/list": result = { tools: TOOLS }; break;
      case "tools/call":
        try { result = { content: [{ type: "text", text: await callTool(db, email, msg.params?.name, msg.params?.arguments, now, ms, priv) }] }; }
        catch (e) { if (e instanceof RpcError) throw e; result = { content: [{ type: "text", text: "Could not read Life OS: " + e.message }], isError: true }; }
        break;
      default: if (isNote) return null; throw new RpcError(-32601, "Method not found");
    }
    return isNote ? null : { jsonrpc: "2.0", id: msg.id, result };
  } catch (e) { return isNote ? null : { jsonrpc: "2.0", id: msg.id, error: { code: e.code || -32603, message: e.message } }; }
}

export async function handleGemini(request, env, url, email) {
  const path = url.pathname;
  const isSummary = path === "/gemini/summary", isExport = path === "/gemini/export", isCode = path === "/gemini/code";
  const m = isSummary || isExport || isCode ? [] : path.match(/^\/gemini\/mcp(?:\/([A-Za-z0-9_-]{1,200}))?\/?$/);
  if (!m) return json({ error: "Not found" }, 404);
  const token = env.GEMINI_READ_TOKEN;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return json({ error: "Not configured" }, 503);
  const header = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") || "");
  const given = header?.[1] || (m[1] && legacyGeminiPathTokenAllowed(env) ? m[1] : "");
  const auth = await checkServiceToken(request, env.DB, given, token);
  if (auth === "limited") return json({ error: "Too many wrong attempts. Try again in 15 minutes." }, 429);
  if (auth !== "ok") return json({ error: "Unauthorized" }, 401);
  const now = Date.now(), ms = moneySourceFor(env, email), priv = sharePrivate(env);
  if (isSummary || isExport || isCode) {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
    if (isCode) return json(CODE);
    if (isSummary) return new Response(await overview(env.DB, email, now, ms, priv), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" } });
    return json({ sheets: await exportSheets(env.DB, email, now, ms, priv) });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { Allow: "POST" });
  let body;
  try { body = JSON.parse(await request.text()); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((x) => rpc(env.DB, email, x, now, ms, priv)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const out = await rpc(env.DB, email, body, now, ms, priv);
  return out ? json(out) : new Response(null, { status: 202 });
}
