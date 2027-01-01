// Google Calendar events + unread mail headers, PUSHED by an Apps Script in your own Google account.
// No Google Cloud project, no OAuth. The token (GOOGLE_SYNC_TOKEN) can only push this feed, it reads nothing.
// Mail: only sender, subject, date, unread flag (cut short). Bodies never leave Google.
import { isRealDay } from "./core/dateResolver.js";
const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const str = (v, n) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const STALE_MS = 3 * 3600000;

export const googleConfigured = (env) => typeof env.GOOGLE_SYNC_TOKEN === "string" && TOKEN_RE.test(env.GOOGLE_SYNC_TOKEN);
const sameToken = (a, b) => { a = String(a || ""); b = String(b || ""); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const okTime = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v)) && (!/^\d{4}-\d{2}-\d{2}/.test(v) || isRealDay(v.slice(0, 10)));

/** Keeps only the fields Life OS uses, whatever is pushed. */
export function cleanGoogle(d) {
  const events = (Array.isArray(d?.events) ? d.events : []).filter((e) => e && okTime(e.start)).slice(0, 150).map((e) => ({
    id: str(e.id || `${e.title}-${e.start}`, 120), title: str(e.title, 120) || "(no title)", start: e.start, end: okTime(e.end) ? e.end : null,
    all_day: e.all_day === true || DAY.test(String(e.start)), location: str(e.location, 100) || null }));
  const mail = (Array.isArray(d?.mail) ? d.mail : []).slice(0, 30).map((m) => ({
    id: str(m?.id, 80), from: str(m?.from, 80), subject: str(m?.subject, 140) || "(no subject)", date: okTime(m?.date) ? m.date : null, unread: m?.unread !== false })).filter((m) => m.id);
  return { events, mail };
}

export async function handleGoogleSync(request, env, email) {
  if (request.method !== "POST") return J({ error: "method_not_allowed", message: "Use POST." }, 405);
  if (!googleConfigured(env) || !env.DB) return J({ error: "not_configured", message: "Google sync is not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.GOOGLE_SYNC_TOKEN)) return J({ error: "unauthorized", message: "Wrong or missing token." }, 401);
  const raw = await request.text();
  if (raw.length > 200000) return J({ error: "too_big", message: "Payload too large." }, 413);
  let body; try { body = JSON.parse(raw); } catch { return J({ error: "invalid_json", message: "Send JSON: { events: [...], mail: [...] }." }, 400); }
  const feed = cleanGoogle(body), at = new Date().toISOString();
  await env.DB.prepare("INSERT INTO google_feed (user_email,json,pushed_at) VALUES (?,?,?) ON CONFLICT(user_email) DO UPDATE SET json=excluded.json, pushed_at=excluded.pushed_at").bind(email, JSON.stringify(feed), at).run();
  return J({ ok: true, events: feed.events.length, mail: feed.mail.length, exams: await examsForCalendar(env.DB, email, bkkDay(Date.now())) });
}

/**
 * Upcoming Study OS exams from the cached Study feed (no extra call to Study OS), for the Apps Script to copy into
 * its own "Study OS exams" calendar. `key` stays the same when only the date changes, so the script moves the
 * event instead of adding a second one.
 */
export async function examsForCalendar(db, email, today) {
  const row = await db.prepare("SELECT json FROM study_feed WHERE user_email=?").bind(email).first().catch(() => null);
  let exams = [];
  try { exams = JSON.parse(row?.json || "{}").exams || []; } catch { return []; }
  const seen = new Set(), out = [];
  for (const e of Array.isArray(exams) ? exams : []) {
    if (!e || !isRealDay(e.date) || e.date < today) continue;
    const title = str(e.title, 120), course = str(e.course, 20);
    if (!title) continue;
    const key = `so-${await shortHash(`${course.toLowerCase()}|${title.toLowerCase().replace(/\s+/g, " ")}`)}`;
    if (seen.has(key)) continue;
    seen.add(key); out.push({ key, title, course, date: e.date });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 50);
}
async function shortHash(text) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const bkkDay = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const startMs = (e) => (DAY.test(e.start) ? Date.parse(`${e.start}T00:00:00+07:00`) : Date.parse(e.start));
const endMs = (e) => (e.end ? (DAY.test(e.end) ? Date.parse(`${e.end}T00:00:00+07:00`) : Date.parse(e.end)) : startMs(e) + (e.all_day ? 86400000 : 3600000));

/** What Today, the digests and reminders use. null when nothing was ever pushed. */
export async function googleView(db, email, today, nowMs = Date.now()) {
  const row = await db.prepare("SELECT json, pushed_at FROM google_feed WHERE user_email=?").bind(email).first();
  if (!row) return null;
  let f; try { f = JSON.parse(row.json); } catch { return null; }
  const tomorrow = bkkDay(Date.parse(`${today}T12:00:00+07:00`) + 86400000);
  const onDay = (e, day) => { const s = bkkDay(startMs(e)), en = bkkDay(Math.max(startMs(e), endMs(e) - 1)); return s <= day && day <= en; };
  const sort = (a, b) => (b.all_day - a.all_day) || startMs(a) - startMs(b);
  return {
    synced_at: row.pushed_at, stale: nowMs - Date.parse(row.pushed_at) > STALE_MS,
    events_today: f.events.filter((e) => onDay(e, today)).sort(sort),
    events_tomorrow: f.events.filter((e) => onDay(e, tomorrow)).sort(sort),
    mail_unread: f.mail.filter((x) => x.unread).length, mail: f.mail.filter((x) => x.unread).slice(0, 5),
    upcoming: f.events.filter((e) => !e.all_day && startMs(e) > nowMs && startMs(e) <= nowMs + 45 * 60000),
  };
}
