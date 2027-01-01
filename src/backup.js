// Life OS data as JSON: Settings → Download all data, and the weekly copy in the owner's Google Drive.
// The Drive copy is fetched by an Apps Script (tools/google/life-os-backup.gs) with BACKUP_TOKEN, which can only
// read GET /api/backup-export. Turned back into SQL by scripts/restore-from-backup.mjs. See docs/DRIVE_BACKUP.md.

/** Parents before children: the restore loads the tables in this order. */
export const LIFE_TABLES = ["captures", "capture_items", "transactions", "tasks", "events", "ideas", "activity_log", "settings", "external_tasks", "balance_accounts", "account_balance_snapshots", "clips",
  "habits", "habit_checks", "journal_entries", "goals", "skin_products", "skin_logs", "skin_photos",
  "inbox_notes", "projects", "bills", "checkins"];
/** Left out on purpose. A new table must be added here or above (test/drive-backup.test.js checks it). */
export const NOT_BACKED_UP = {
  app_sessions: "sign-ins; sign in again", login_attempts: "sign-in limits; no owner data",
  telegram_link: "link the Telegram bot again", notify_log: "messages already sent",
  sync_state: "filled again by the next sync", study_feed: "copy of Study OS, fetched again",
  google_feed: "copy of Google Calendar and mail, pushed again", digest_cache: "AI summaries and news, written again daily",
};

const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const sameToken = (a, b) => { a = String(a || ""); b = String(b || ""); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/**
 * Every backed-up table for one user. Read in one batch (one transaction), so a note saved meanwhile cannot leave a
 * child row without its parent: such a file could not be restored. Photos are big and have no parent or child.
 */
export async function lifeExport(db, email, photoSql = "SELECT * FROM skin_photos WHERE user_email=?") {
  const out = { exported_at: new Date().toISOString(), user: email, format: "plos-export-v1" };
  const tables = LIFE_TABLES.filter((t) => t !== "skin_photos");
  const read = await db.batch(tables.map((t) => db.prepare(`SELECT * FROM ${t} WHERE user_email=?`).bind(email)));
  tables.forEach((t, i) => { out[t] = read[i].results; });
  out.skin_photos = (await db.prepare(photoSql).bind(email).all()).results;
  return out;
}

/**
 * GET /api/backup-export            all tables; skin photos without the picture itself
 * GET /api/backup-export?photo=<id> one picture. Together they can pass what D1 (50 MB) or a Worker (128 MB) can hold.
 * Photos the owner deleted are left out.
 */
export async function handleBackupExport(request, env, email) {
  if (request.method !== "GET") return J({ error: "method_not_allowed", message: "Use GET." }, 405);
  if (!TOKEN_RE.test(env.BACKUP_TOKEN || "") || !env.DB) return J({ error: "not_configured", message: "Backup is not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.BACKUP_TOKEN)) return J({ error: "unauthorized", message: "Wrong or missing token." }, 401);
  const photo = new URL(request.url).searchParams.get("photo");
  if (photo !== null) {
    const r = await env.DB.prepare("SELECT image FROM skin_photos WHERE id=? AND user_email=? AND deleted_at IS NULL").bind(photo, email).first();
    return r ? J({ id: photo, image: r.image }) : J({ error: "not_found", message: "Photo not found." }, 404);
  }
  const out = await lifeExport(env.DB, email, "SELECT id, user_email, day, note, created_at, deleted_at FROM skin_photos WHERE user_email=? AND deleted_at IS NULL");
  await env.DB.prepare("INSERT INTO activity_log (id,user_email,at,actor,action) VALUES (?,?,?,'system','backup_export')").bind(`act_${crypto.randomUUID()}`, email, out.exported_at).run();
  return J(out);
}
