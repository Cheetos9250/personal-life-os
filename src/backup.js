// Weekly backup to the owner's Google Drive. An Apps Script in the owner's own account calls
// GET /api/backup-export with BACKUP_TOKEN once a week and saves the JSON in a Drive folder (keeps 8).
// The token can only read this export: no writes, no other endpoint. Study OS is read through the same
// read-only Gemini MCP Worker (/export, GET with STUDY_OS_TOKEN), so one file holds both apps.
import { studyConfigured, getter } from "./studyos.js";

const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
export const LIFE_TABLES = ["captures", "capture_items", "transactions", "tasks", "events", "ideas", "activity_log", "settings", "external_tasks", "balance_accounts", "account_balance_snapshots", "clips",
  "habits", "habit_checks", "journal_entries", "goals", "skin_products", "skin_logs", "skin_photos",
  "inbox_notes", "projects", "bills", "checkins"];
export const backupConfigured = (env) => typeof env.BACKUP_TOKEN === "string" && TOKEN_RE.test(env.BACKUP_TOKEN);
const sameToken = (a, b) => { a = String(a || ""); b = String(b || ""); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/** Every Life OS table for one user (the same as Settings → Download all data). */
export async function lifeExport(db, email) {
  const out = { exported_at: new Date().toISOString(), user: email, format: "plos-export-v1" };
  for (const t of LIFE_TABLES) out[t] = (await db.prepare(`SELECT * FROM ${t} WHERE user_email=?`).bind(email).all()).results;
  return out;
}

export async function handleBackupExport(request, env, email, fetchImpl = fetch) {
  if (request.method !== "GET") return J({ error: "method_not_allowed", message: "Use GET." }, 405);
  if (!backupConfigured(env) || !env.DB) return J({ error: "not_configured", message: "Backup is not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.BACKUP_TOKEN)) return J({ error: "unauthorized", message: "Wrong or missing token." }, 401);
  const life = await lifeExport(env.DB, email);
  let study = null, study_error = null;
  if (!studyConfigured(env)) study_error = "not_configured";
  else {
    try {
      const res = await getter(env, fetchImpl)("/export");
      if (res.ok) study = await res.json(); else study_error = `http_${res.status}`;
    } catch { study_error = "unreachable"; }
  }
  const at = new Date().toISOString();
  await env.DB.prepare("INSERT INTO activity_log (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json) VALUES (?,?,?,?,?,?,?,?,?)")
    .bind(`act_${crypto.randomUUID()}`, email, at, "system", "backup_export", null, null, null, null).run().catch(() => {});
  return new Response(JSON.stringify({ format: "ecosystem-backup-v1", created_at: at, life, study, study_error }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
