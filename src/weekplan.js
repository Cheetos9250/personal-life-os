// Weekly planner: one view that merges your own blocks (class, study, case-competition work, free time, deadlines),
// Study OS classes/exams and open tasks. Nothing is guessed: blocks are typed in, overlaps are only warned about.
import { addDays, bkkDay } from "./life.js";
import { studyFeed } from "./studyos.js";

const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);
const nowIso = () => new Date().toISOString();
const uid = () => `wb_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const DAY = /^\d{4}-\d{2}-\d{2}$/, HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const validDay = (d) => typeof d === "string" && DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && d >= "2000-01-01" && d <= "2100-12-31";
export const KINDS = ["class", "study", "case", "free", "deadline", "other"];
const BUSY = new Set(["class", "study", "case", "other", "exam"]);
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** Monday of the week that contains `day`. */
export function weekStart(day) { const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); return addDays(day, -((dow + 6) % 7)); }

/** Overlaps between timed items on the same day. Free-time blocks count too: free time that is taken is worth a warning. Pure. */
export function findConflicts(items) {
  const out = [], timed = items.filter((i) => i.start && i.end && mins(i.end) > mins(i.start) && (BUSY.has(i.kind) || i.kind === "free"));
  for (let a = 0; a < timed.length; a++) for (let b = a + 1; b < timed.length; b++) {
    const x = timed[a], y = timed[b];
    if (x.day !== y.day || (x.kind === "free" && y.kind === "free")) continue;
    if (mins(x.start) < mins(y.end) && mins(y.start) < mins(x.end)) out.push({ day: x.day, a: x.title, b: y.title, a_time: `${x.start}-${x.end}`, b_time: `${y.start}-${y.end}` });
  }
  return out;
}

const view = (r) => ({ id: r.id, day: r.day, start: r.start_time, end: r.end_time, title: r.title, kind: r.kind, note: r.note, source: "me" });

/** The 7 days from `start` (a Monday by default): own blocks + Study OS classes and exams + tasks due, with overlap warnings. */
export async function weekView(env, db, email, start, { ctx, fetchImpl } = {}) {
  const end = addDays(start, 6), days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const blocks = (await db.prepare("SELECT * FROM week_blocks WHERE user_email=? AND deleted_at IS NULL AND day>=? AND day<=? ORDER BY day, start_time").bind(email, start, end).all()).results.map(view);
  let feed = { classes: [], exams: [] };
  try { if (env) feed = await studyFeed(env, email, ctx, fetchImpl); } catch { /* optional */ }
  const tasks = (await db.prepare("SELECT id,title,substr(due,1,10) AS d FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' AND substr(due,1,10)>=? AND substr(due,1,10)<=?").bind(email, start, end).all()).results;
  const items = [...blocks];
  for (const c of feed.classes || []) { const d = days.find((x) => new Date(`${x}T00:00:00Z`).getUTCDay() === c.day); if (d) items.push({ id: `cls:${c.day}:${c.start}`, day: d, start: c.start, end: c.end, title: c.name, kind: "class", source: "study" }); }
  for (const x of feed.exams || []) if (x.date >= start && x.date <= end) items.push({ id: `exam:${x.date}:${x.title}`, day: x.date, start: null, end: null, title: x.title, kind: "exam", source: "study" });
  for (const t of tasks) items.push({ id: `task:${t.id}`, day: t.d, start: null, end: null, title: t.title, kind: "task", source: "task" });
  const order = (i) => (i.start ? mins(i.start) : -1);
  return { start, end, today: bkkDay(), days: days.map((d) => ({ day: d, items: items.filter((i) => i.day === d).sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title)) })), conflicts: findConflicts(items) };
}

function clean(b, cur = {}) {
  const title = String(b.title ?? cur.title ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  const day = b.day ?? cur.day, kind = b.kind ?? cur.kind ?? "other";
  const t = (k, ck) => (b[k] === undefined ? cur[ck] ?? null : b[k] === null || b[k] === "" ? null : b[k]);
  let start = t("start", "start_time"), end = t("end", "end_time");
  const note = b.note === undefined ? cur.note ?? null : String(b.note ?? "").trim().slice(0, 300) || null;
  if (!title) return { error: "Give the block a title." };
  if (!validDay(day)) return { error: "Pick a valid date." };
  if (!KINDS.includes(kind)) return { error: "Unknown kind." };
  if (kind === "deadline" && !end) end = null;
  if (start !== null && !HM.test(start)) return { error: "Start must be HH:MM." };
  if (end !== null && !HM.test(end)) return { error: "End must be HH:MM." };
  if (start && end && mins(end) <= mins(start)) return { error: "End must be after start." };
  if (start && !end) end = start;
  if (kind === "deadline") { end = null; }
  return { row: { title, day, kind, start_time: start, end_time: end, note } };
}

export async function handleWeekApi(env, db, email, method, p, body, url, log = async () => {}, deps = {}) {
  const today = bkkDay(), q = url?.searchParams?.get("start");
  if (!p[2] && method === "GET") return J(await weekView(env, db, email, validDay(q) ? weekStart(q) : weekStart(today), deps));
  if (p[2] !== "blocks") return err(404, "not_found", "Endpoint not found.");
  const conflictsFor = async (row) => (await weekView(null, db, email, weekStart(row.day))).conflicts.filter((c) => c.day === row.day);
  if (!p[3] && method === "POST") {
    const c = clean(body || {}); if (c.error) return err(400, "invalid_block", c.error);
    const n = await db.prepare("SELECT COUNT(*) AS n FROM week_blocks WHERE user_email=? AND deleted_at IS NULL").bind(email).first();
    if (n.n >= 1000) return err(400, "too_many", "Up to 1000 blocks. Delete old ones first.");
    const id = uid(), t = nowIso(), r = c.row;
    await db.prepare("INSERT INTO week_blocks (id,user_email,day,start_time,end_time,title,kind,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(id, email, r.day, r.start_time, r.end_time, r.title, r.kind, r.note, t, t).run();
    await log("user", "week_block_create", "week_block", id);
    return J({ id, warnings: await conflictsFor(r), ...(await weekView(env, db, email, weekStart(r.day), deps)) }, 201);
  }
  const cur = p[3] && (await db.prepare("SELECT * FROM week_blocks WHERE id=? AND user_email=? AND deleted_at IS NULL").bind(p[3], email).first());
  if (!cur) return err(404, "not_found", "Block not found.");
  if (method === "PATCH") {
    const c = clean(body || {}, cur); if (c.error) return err(400, "invalid_block", c.error);
    const r = c.row;
    await db.prepare("UPDATE week_blocks SET day=?,start_time=?,end_time=?,title=?,kind=?,note=?,updated_at=? WHERE id=? AND user_email=?").bind(r.day, r.start_time, r.end_time, r.title, r.kind, r.note, nowIso(), cur.id, email).run();
    return J({ warnings: await conflictsFor(r), ...(await weekView(env, db, email, weekStart(r.day), deps)) });
  }
  if (method === "DELETE") {
    await db.prepare("UPDATE week_blocks SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?").bind(nowIso(), nowIso(), cur.id, email).run();
    await log("user", "week_block_delete", "week_block", cur.id);
    return J(await weekView(env, db, email, weekStart(cur.day), deps));
  }
  return err(404, "not_found", "Endpoint not found.");
}

/** Reminder lines for deadlines due today or tomorrow, and for the case-competition blocks starting tomorrow. One message per block and stage. */
export async function weekReminders(db, email, day) {
  const rows = (await db.prepare("SELECT id,title,day,kind FROM week_blocks WHERE user_email=? AND deleted_at IS NULL AND kind IN ('deadline','case') AND day>=? AND day<=?").bind(email, day, addDays(day, 1)).all()).results;
  return rows.map((r) => {
    const stage = r.day === day ? "today" : "tomorrow";
    return r.kind === "deadline" ? { key: `wk:${r.id}:${r.day}:${stage}`, text: `⏳ Deadline ${stage}: ${r.title}` } : stage === "tomorrow" ? { key: `wk:${r.id}:${r.day}:${stage}`, text: `🏆 Case work tomorrow: ${r.title}` } : null;
  }).filter(Boolean);
}
