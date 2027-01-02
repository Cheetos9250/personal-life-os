// Read-only Study OS feed: open tasks, upcoming exams and the timetable from the Study OS Worker
// (study-os-gemini-mcp, GET /plan with a Bearer token). Cached in D1 and refreshed in the background
// when older than 10 minutes. Life OS never writes to Study OS; tick tasks done in Study OS itself.
import { isRealDay } from "./core/dateResolver.js";
const nowIso = () => new Date().toISOString();
export const STUDY_OS_SITE = "https://cheetos9250.github.io/study-os/";
const DEFAULT_URL = "https://study-os-gemini-mcp.kasidit09022550.workers.dev";
const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const STALE_MS = 10 * 60000;

export const studyConfigured = (env) => typeof env.STUDY_OS_TOKEN === "string" && TOKEN_RE.test(env.STUDY_OS_TOKEN);
const base = (env) => (/^https:\/\/[a-z0-9.-]+$/i.test(env.STUDY_OS_URL || "") ? env.STUDY_OS_URL : DEFAULT_URL);
const str = (v, n) => String(v ?? "").slice(0, n);

/** Keeps only the fields Life OS uses, whatever the upstream sends. */
export function cleanFeed(d) {
  const tasks = (Array.isArray(d?.tasks) ? d.tasks : []).filter((t) => t && t.title).slice(0, 500).map((t) => ({
    id: str(t.id, 80), title: str(t.title, 200), date: isRealDay(t.date) ? t.date : null,
    pri: ["high", "medium", "low"].includes(t.pri) ? t.pri : "medium", done: !!t.done,
    link: /^https:\/\//.test(t.link || "") ? str(t.link, 500) : null }));
  const exams = (Array.isArray(d?.exams) ? d.exams : []).filter((e) => e && e.title && isRealDay(e.date)).slice(0, 100)
    .map((e) => ({ title: str(e.title, 120), date: e.date, course: str(e.course, 20) }));
  const classes = (Array.isArray(d?.classes) ? d.classes : []).filter((c) => c && Number.isInteger(c.day) && /^\d{2}:\d{2}$/.test(c.start || "")).slice(0, 100)
    .map((c) => ({ day: c.day, start: c.start, end: /^\d{2}:\d{2}$/.test(c.end || "") ? c.end : c.start, name: str(c.name, 120) }));
  return { tasks, exams, classes };
}
/** Older Study OS Workers have no /plan: read the Tasks and Exams tabs of /export instead. */
function fromExport(x) {
  const rows = (name) => (Array.isArray(x?.sheets?.[name]) ? x.sheets[name].slice(1) : []);
  const PRI = { high: "high", low: "low", med: "medium", medium: "medium", High: "high", Medium: "medium", Low: "low" };
  return cleanFeed({
    tasks: rows("Tasks").map((r, i) => ({ id: `x${i}`, title: r[0], date: r[1], pri: PRI[r[2]] || "medium", done: r[3] === "yes", link: r[5] })),
    exams: rows("Exams").filter((r) => Number(r[2]) >= 0).map((r) => ({ title: r[0], date: r[1] })),
  });
}

// GET-only reader. Service binding when present (production); a plain fetch otherwise (tests, other accounts via STUDY_OS_URL).
const getter = (env, fetchImpl) => {
  const headers = { authorization: `Bearer ${env.STUDY_OS_TOKEN}`, accept: "application/json" };
  return (path) => (env.STUDY_OS && !env.STUDY_OS_URL
    ? env.STUDY_OS.fetch(new Request(`${DEFAULT_URL}${path}`, { headers }))
    : fetchImpl(`${base(env)}${path}`, { headers }));
};

const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.min(Math.round(Number(v)), 1e6) : 0);
const pct = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(100, Math.round(Number(v)))));
/** Keeps only counts and short chapter names from the Study OS /digest feed. */
export function cleanStudyDigest(d) {
  const courses = (Array.isArray(d?.courses) ? d.courses : []).slice(0, 10).filter((c) => c && c.name).map((c) => ({
    name: str(c.name, 40), cards_due: num(c.cards_due), quiz_due: num(c.quiz_due), answered: num(c.answered), pct: pct(c.pct),
    recent: { answered: num(c.recent?.answered), correct: num(c.recent?.correct) }, finished: c.finished === true,
    weak: (Array.isArray(c.weak) ? c.weak : []).slice(0, 3).filter((w) => w && w.label && pct(w.pct) !== null).map((w) => ({ label: str(w.label, 60), pct: pct(w.pct) })) }));
  return { courses };
}
/** Study progress from Study OS (read-only GET /digest). null when not configured, old Worker (404) or unreachable. */
export async function fetchStudyDigest(env, fetchImpl = fetch) {
  if (!studyConfigured(env)) return null;
  try {
    const res = await getter(env, fetchImpl)("/digest");
    if (!res.ok) return null;
    return cleanStudyDigest(await res.json());
  } catch { return null; }
}
/* Finished subjects (owner, 30 Nov 2026): Study OS sends only upcoming exams. While any exam is ahead, only courses with
   an exam ahead count for review numbers and "Weakest" (Accounting and Economics drop out after their finals).
   With no exam ahead (between terms) every course counts. */
const KEY = { acc: "accounting", eco: "economics", econ: "economics", math: "math", eng: "english", zh: "chinese" };
const examFor = (e, name) => {
  const n = String(name || "").toLowerCase(), first = n.split(/\s+/)[0];
  const k = KEY[String(e.course || "").toLowerCase()] || String(e.course || "").toLowerCase();
  return (k && (n.includes(k) || k.includes(first))) || String(e.title || "").toLowerCase().includes(first);
};
export function activeDigest(dg, exams, day) {
  if (!dg) return dg;
  // Study OS marks a course finished once its final is past (automatic, works between terms too).
  dg = { ...dg, courses: (dg.courses || []).filter((c) => !c.finished) };
  const ahead = (Array.isArray(exams) ? exams : []).filter((e) => !day || e.date >= day);
  if (!ahead.length) return dg;
  return { ...dg, courses: (dg.courses || []).filter((c) => ahead.some((e) => examFor(e, c.name))) };
}
/** Short Telegram lines for the morning message. Empty string when there is nothing worth saying. */
export function studyProgressText(dg) {
  const cs = dg?.courses || [];
  if (!cs.length) return "";
  const cards = cs.reduce((n, c) => n + c.cards_due, 0), quiz = cs.reduce((n, c) => n + c.quiz_due, 0);
  const ans = cs.reduce((n, c) => n + c.recent.answered, 0), ok = cs.reduce((n, c) => n + c.recent.correct, 0);
  const weak = cs.flatMap((c) => c.weak.map((w) => ({ ...w, course: c.name }))).sort((a, b) => a.pct - b.pct).slice(0, 3);
  const L = [];
  if (cards || quiz) L.push(`${cards} card${cards === 1 ? "" : "s"} and ${quiz} review question${quiz === 1 ? "" : "s"} due`);
  if (weak.length) L.push(`Weakest: ${weak.map((w) => `${w.course} ${w.label} ${w.pct}%`).join(", ")}`);
  if (ans) L.push(`Last 7 days: ${ans} answered, ${Math.round((ok / ans) * 100)}% right`);
  return L.length ? `📚 Study OS\n${L.map((x) => `- ${x}`).join("\n")}` : "";
}

export async function syncStudyOs(env, email, fetchImpl = fetch) {
  const db = env.DB, at = nowIso();
  if (!studyConfigured(env)) return { ok: false, error: "not_configured" };
  await db.prepare("INSERT INTO study_feed (user_email, attempted_at) VALUES (?,?) ON CONFLICT(user_email) DO UPDATE SET attempted_at=excluded.attempted_at").bind(email, at).run();
  const get = getter(env, fetchImpl);
  try {
    let res = await get("/plan"), feed;
    if (res.status === 404) { res = await get("/export"); if (!res.ok) throw new Error(`study_http_${res.status}`); feed = fromExport(await res.json()); }
    else if (!res.ok) throw new Error(`study_http_${res.status}`);
    else feed = cleanFeed(await res.json());
    // Study progress counts (ecosystem/v1 GET /digest) ride along in the same cached row; an old Worker without it is fine.
    let digest = null;
    try { const d = await get("/digest"); if (d.ok) digest = cleanStudyDigest(await d.json()); } catch { /* keep the plan */ }
    await db.prepare("UPDATE study_feed SET json=?, fetched_at=?, last_error=NULL WHERE user_email=?").bind(JSON.stringify({ ...feed, digest }), at, email).run();
    return { ok: true, tasks: feed.tasks.length, exams: feed.exams.length };
  } catch (e) {
    const code = /^study_http_\d+$/.test(e?.message) ? e.message : "study_unreachable";
    await db.prepare("UPDATE study_feed SET last_error=? WHERE user_email=?").bind(code, email).run();
    return { ok: false, error: code };
  }
}

/** Cached feed (never blocks on the network). Starts a background refresh when stale. */
export async function studyFeed(env, email, ctx, fetchImpl) {
  if (!studyConfigured(env)) return { configured: false, tasks: [], exams: [], classes: [] };
  const row = await env.DB.prepare("SELECT * FROM study_feed WHERE user_email=?").bind(email).first();
  const last = Date.parse(row?.attempted_at || "");
  if (ctx && !(Date.now() - last < STALE_MS)) ctx.waitUntil(syncStudyOs(env, email, fetchImpl).catch(() => {}));
  let feed = { tasks: [], exams: [], classes: [] }, digest = null;
  try { if (row?.json) { const j = JSON.parse(row.json); feed = cleanFeed(j); if (j && j.digest) digest = cleanStudyDigest(j.digest); } } catch { /* keep empty */ }
  return { configured: true, fetched_at: row?.fetched_at || null, last_error: row?.last_error || null, site: STUDY_OS_SITE, ...feed, digest };
}

/** Open Study OS tasks shaped like Life OS tasks (read-only). */
export const studyTasks = (feed) => feed.tasks.filter((t) => !t.done).map((t) => ({
  id: `study:${t.id}`, title: t.title, due: t.date, priority: t.pri, status: "todo", source: "study", read_only: true, url: t.link || STUDY_OS_SITE }));

/** Today's Study card: next exam, what is due, accuracy per course and the weakest chapter. null when there is nothing to show. */
export function studyCard(feed, day) {
  const exam = (feed.exams || []).filter((x) => x.date >= day).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
  const cs = activeDigest(feed.digest, feed.exams, day)?.courses || [];
  if (!exam && !cs.length) return null;
  const days = exam ? Math.round((Date.parse(`${exam.date}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 864e5) : null;
  const weak = cs.flatMap((c) => c.weak.map((w) => ({ course: c.name, label: w.label, pct: w.pct }))).sort((a, b) => a.pct - b.pct)[0] || null;
  return { next_exam: exam ? { title: exam.title, date: exam.date, days } : null,
    cards_due: cs.reduce((n, c) => n + c.cards_due, 0), quiz_due: cs.reduce((n, c) => n + c.quiz_due, 0),
    courses: cs.filter((c) => c.answered > 0).map((c) => ({ name: c.name, pct: c.pct })), weakest: weak, site: STUDY_OS_SITE };
}
