// Google Classroom assignments, PUSHED by the "Classroom - Course Sync" Apps Script in the university account.
// Replaces the old path Classroom → Notion → Life OS. The token (CLASSROOM_SYNC_TOKEN) can only push this list.
// Rows live in external_tasks with source='classroom'; Notion sync never touches them.
import { isRealDay } from "./core/dateResolver.js";
const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const DUE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)?)?$/;
const okDue = (v) => DUE_RE.test(v) && isRealDay(v.slice(0, 10)) && !Number.isNaN(Date.parse(v));
const ACTIVE_MS = 26 * 3600000;   // the script pushes every 5 minutes; a day without a push = not active
const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const str = (v, n) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);

export const classroomConfigured = (env) => typeof env.CLASSROOM_SYNC_TOKEN === "string" && TOKEN_RE.test(env.CLASSROOM_SYNC_TOKEN);
const sameToken = (a, b) => { a = String(a || ""); b = String(b || ""); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const okUrl = (u) => /^https:\/\/classroom\.google\.com\//.test(String(u || ""));

/** Keeps only the fields Life OS uses. Done (turned in) items are dropped, so they close. */
export function cleanClassroom(d) {
  const seen = new Set();
  return (Array.isArray(d?.tasks) ? d.tasks : []).slice(0, 300).map((t) => ({
    source_id: str(t?.id, 80), title: str(t?.title, 200) || "(no title)", course: str(t?.course, 80) || null,
    due: okDue(String(t?.due || "")) ? String(t.due) : null, url: okUrl(t?.url) ? String(t.url).slice(0, 400) : null,
    done: t?.done === true }))
    // "Late submission" posts are for students who missed a deadline, not the owner (1 Dec 2026)
    .filter((t) => t.source_id && !t.done && !LATE_RE.test(t.title) && !seen.has(t.source_id) && seen.add(t.source_id));
}
const LATE_RE = /^\s*late submission\b/i;

/** True when the script pushed within the last day: then Notion rows that came from Classroom are hidden (no duplicates). */
export async function classroomActive(db, email) {
  const st = await db.prepare("SELECT last_ok_at FROM sync_state WHERE user_email=? AND source='classroom'").bind(email).first().catch(() => null);
  const at = st?.last_ok_at ? Date.parse(st.last_ok_at) : NaN;
  return Number.isFinite(at) && Date.now() - at < ACTIVE_MS;
}

/** SQL filter for external_tasks reads: drop Notion rows copied from Classroom while the direct push is active. */
/* Notion retired (owner, 30 Nov 2026): with NOTION_RETIRED="true" no Notion row is shown anywhere. Rows stay in D1 (not deleted).
   Set once per request/cron from env by the Worker entry (one deploy = one env). */
let notionRetired = false;
export const setNotionRetired = (env) => { notionRetired = String(env?.NOTION_RETIRED) === "true"; };
export const isNotionRetired = () => notionRetired;
export const hideNotionClassroom = (active) => notionRetired ? " AND source!='notion'" : active ? " AND NOT (source='notion' AND task_source='Google Classroom')" : "";

export async function handleClassroomSync(request, env, email) {
  if (request.method !== "POST") return J({ error: "method_not_allowed", message: "Use POST." }, 405);
  if (!classroomConfigured(env) || !env.DB) return J({ error: "not_configured", message: "Classroom sync is not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.CLASSROOM_SYNC_TOKEN)) return J({ error: "unauthorized", message: "Wrong or missing token." }, 401);
  const raw = await request.text();
  if (raw.length > 300000) return J({ error: "too_big", message: "Payload too large." }, 413);
  let body; try { body = JSON.parse(raw); } catch { return J({ error: "invalid_json", message: "Send JSON: { tasks: [...] }." }, 400); }
  if (!Array.isArray(body?.tasks)) return J({ error: "invalid_body", message: "Send JSON: { tasks: [...] }." }, 400);
  const db = env.DB, tasks = cleanClassroom(body), at = new Date().toISOString();
  const open = (await db.prepare("SELECT source_id FROM external_tasks WHERE user_email=? AND source='classroom' AND status='open'").bind(email).all()).results;
  // An empty push while several are open usually means the script lost access: keep the rows, report it.
  // (an all-filtered list, e.g. only "Late submission" posts, is a real push, not a lost-access one)
  if (!body.tasks.length && open.length >= 3) {
    await db.prepare(`INSERT INTO sync_state (user_email,source,last_attempt_at,last_error) VALUES (?,'classroom',?,?)
      ON CONFLICT(user_email,source) DO UPDATE SET last_attempt_at=excluded.last_attempt_at,last_error=excluded.last_error`).bind(email, at, "classroom_empty_push").run();
    return J({ ok: false, error: "empty_push_ignored", open: open.length }, 409);
  }
  const keep = new Set(tasks.map((t) => t.source_id));
  const writes = tasks.map((t) => db.prepare(`INSERT INTO external_tasks
      (id,user_email,source,source_id,title,due,priority,study_type,life_area,task_source,url,status,synced_at,closed_at)
      VALUES (?,?,'classroom',?,?,?,'medium',?,'Study','Google Classroom',?,'open',?,NULL)
      ON CONFLICT(user_email,source,source_id) DO UPDATE SET title=excluded.title,due=excluded.due,study_type=excluded.study_type,
        url=excluded.url,status='open',synced_at=excluded.synced_at,closed_at=NULL`)
    .bind("ext_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20), email, t.source_id, t.title, t.due, t.course, t.url, at));
  const closing = open.filter((r) => !keep.has(r.source_id));
  for (const r of closing) writes.push(db.prepare("UPDATE external_tasks SET status='closed',closed_at=? WHERE user_email=? AND source='classroom' AND source_id=?").bind(at, email, r.source_id));
  writes.push(db.prepare(`INSERT INTO sync_state (user_email,source,last_ok_at,last_attempt_at,last_error,open_count) VALUES (?,'classroom',?,?,NULL,?)
    ON CONFLICT(user_email,source) DO UPDATE SET last_ok_at=excluded.last_ok_at,last_attempt_at=excluded.last_attempt_at,last_error=NULL,open_count=excluded.open_count`)
    .bind(email, at, at, tasks.length));
  for (let i = 0; i < writes.length; i += 50) await db.batch(writes.slice(i, i + 50));
  return J({ ok: true, open: tasks.length, closed: closing.length });
}
