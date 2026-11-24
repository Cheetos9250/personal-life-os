// AI re-read: captures that AI could not read (fallback / failed) are read again later,
// unless the user already acted on them. Dates are resolved against the ORIGINAL send time.
import { d1Store } from "./store.js";
import { processExtraction } from "./core/pipeline.js";
import { DEFAULTS } from "./core/permissions.js";
import { englishCategories } from "./core/categories.js";
import { extractWithAI, providerOf, modelOf } from "./extract.js";

const MAX_RETRIES = 5;
const nowIso = () => new Date().toISOString();

export function aiStatusOf(result) {
  if (result?.fallback) return "fallback";
  if (result?.overall === "failed" && /^ai_|schema_invalid/.test(result?.reason || "")) return "failed";
  return "ok";
}

export async function loadSettings(db, email) {
  const r = await db.prepare("SELECT json FROM settings WHERE user_email=?").bind(email).first();
  const s = r ? JSON.parse(r.json) : {};
  return { ...DEFAULTS, ...s, sensitive: { ...DEFAULTS.sensitive, ...(s.sensitive || {}) }, categories: englishCategories(s.categories) };
}

/** Re-read up to `limit` eligible captures for one user. Returns a summary. */
export async function reprocessForUser(env, email, { limit = 20, fetchImpl = fetch } = {}) {
  const db = env.DB;
  const rows = (await db.prepare("SELECT * FROM captures WHERE user_email=? AND ai_status IN ('fallback','failed') AND retry_count < ? ORDER BY created_at LIMIT ?")
    .bind(email, MAX_RETRIES, limit).all()).results;
  const summary = { checked: rows.length, reread: 0, skipped_user_handled: 0, still_failing: 0, saved: 0, needs_review: 0 };
  if (!rows.length) return summary;
  const store = d1Store(db, email);
  const settings = await loadSettings(db, email);

  for (const c of rows) {
    // Claim it so the cron and the button never process the same capture twice.
    const claim = await db.prepare("UPDATE captures SET ai_status='reprocessing' WHERE id=? AND user_email=? AND ai_status IN ('fallback','failed')").bind(c.id, email).run();
    if (!claim.meta.changes) continue;

    const handled = await db.prepare("SELECT COUNT(*) AS n FROM capture_items WHERE capture_id=? AND user_email=? AND status IN ('confirmed','discarded')").bind(c.id, email).first();
    if (handled.n > 0) {
      await db.prepare("UPDATE captures SET ai_status='user_handled' WHERE id=?").bind(c.id).run();
      summary.skipped_user_handled++;
      continue;
    }

    const req = { capture_id: c.id, idempotency_key: c.idempotency_key, client_time: c.client_time || c.created_at, timezone: c.timezone, text: c.text };
    let extraction;
    try {
      extraction = await extractWithAI(req, env, fetchImpl);
    } catch (e) {
      const next = c.retry_count + 1;
      await db.prepare("UPDATE captures SET ai_status=?, retry_count=? WHERE id=?").bind(next >= MAX_RETRIES ? "gave_up" : c.ai_status, next, c.id).run();
      summary.still_failing++;
      continue;
    }

    // Replace the fallback proposals that are still waiting, then process the AI reading.
    await db.prepare("UPDATE capture_items SET status='discarded', reasons=?, updated_at=? WHERE capture_id=? AND user_email=? AND status IN ('needs_info','needs_confirmation','needs_approval','unauthorized')")
      .bind(JSON.stringify(["superseded_by_ai_reread"]), nowIso(), c.id, email).run();
    const result = await processExtraction(req, extraction, { store, settings });
    result.reread = true;
    await db.prepare("UPDATE captures SET ai_status=?, result_json=?, reprocessed_at=?, model=? WHERE id=?")
      .bind(aiStatusOf(result) === "ok" ? "ok" : "failed", JSON.stringify(result), nowIso(), `${providerOf(env)}:${modelOf(env)}`, c.id).run();
    await store.logActivity("ai", "capture_reread", "capture", c.id, c.id, { overall: result.overall, items: result.items.map((i) => ({ type: i.type, status: i.status, record_id: i.record_id })) });
    summary.reread++;
    summary.saved += result.items.filter((i) => i.status === "saved").length;
    summary.needs_review += result.items.filter((i) => ["needs_info", "needs_confirmation", "needs_approval"].includes(i.status)).length;
  }
  return summary;
}

/** Cron entry: every user with unread captures. */
export async function reprocessAll(env, opts) {
  const users = (await env.DB.prepare("SELECT DISTINCT user_email FROM captures WHERE ai_status IN ('fallback','failed')").all()).results;
  const out = {};
  for (const u of users) out[u.user_email] = await reprocessForUser(env, u.user_email, { limit: 50, ...opts });
  return out;
}
