// Read-only sync of the Notion "Task" database into external_tasks (INT-04).
// Only the data-source QUERY endpoint is ever called. No page/database update endpoints exist in this file.
import { isIsoDate } from "./core/dateResolver.js";
const API = "https://api.notion.com";
const VERSION = "2025-09-03";
const MAX_PAGES = 10;
const CHUNK_SIZE = 40;
const LEASE_MS = 180_000;
const MISSING_CONFIRM_MS = 30 * 60_000;
const MISSING_MAX_GAP_MS = 45 * 60_000;
const nowIso = () => new Date().toISOString();

const plain = (prop) => {
  if (!prop) return "";
  const v = prop[prop.type];
  if (prop.type === "title" || prop.type === "rich_text") return (v || []).map((x) => x.plain_text || "").join("");
  if (prop.type === "select" || prop.type === "status") return v?.name || "";
  return "";
};

/** Notion date → "+07:00" ISO. Date-only means end of that day. */
export function toBkkDue(dateProp) {
  const d = dateProp?.date?.start;
  if (d == null) return null;
  if (typeof d !== "string" || !isIsoDate(d.slice(0, 10))) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return `${d}T23:59:00+07:00`;
  const instant = Date.parse(d);
  if (!Number.isFinite(instant)) return null;
  const bkk = new Date(instant + 7 * 3600000);
  return Number.isFinite(bkk.getTime()) ? `${bkk.toISOString().slice(0, 19)}+07:00` : null;
}

export function mapPage(page) {
  const p = page.properties || {};
  const pr = plain(p.Priority).toLowerCase();
  const due = toBkkDue(p.Date);
  // A malformed supplied deadline is not equivalent to "no deadline".
  // Reject the full sync snapshot so an existing valid cache stays intact.
  if (p.Date?.date?.start != null && due === null) throw new Error("notion_invalid_page");
  return {
    source_id: page.id,
    title: plain(p.Name).trim().slice(0, 200) || "(ไม่มีชื่อ)",
    due,
    priority: ["high", "medium", "low"].includes(pr) ? pr : "medium",
    study_type: plain(p["Study Type"]) || null,
    life_area: plain(p["Life Area"]) || null,
    task_source: plain(p["Task Source"]) || null,
    url: page.url || `https://www.notion.so/${String(page.id).replace(/-/g, "")}`,
    last_edited: page.last_edited_time || null,
  };
}

// A partial or malformed response must never trigger local task reconciliation.
async function queryOpenTasks(env, fetchImpl) {
  const rows = [];
  const cursors = new Set();
  const ids = new Set();
  let cursor;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await fetchImpl(`${API}/v1/data_sources/${env.NOTION_TASK_DATA_SOURCE}/query`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.NOTION_READ_TOKEN}`, "notion-version": VERSION, "content-type": "application/json" },
      body: JSON.stringify({ page_size: 100, sorts: [{ timestamp: "created_time", direction: "ascending" }], filter: { property: "Done", checkbox: { equals: false } }, ...(cursor ? { start_cursor: cursor } : {}) }),
    });
    if (!res.ok) throw new Error(`notion_http_${res.status}`);
    const data = await res.json();
    if (!data || !Array.isArray(data.results) || typeof data.has_more !== "boolean") throw new Error("notion_invalid_response");
    for (const item of data.results) {
      if (!item || typeof item.id !== "string" || !item.id) throw new Error("notion_invalid_page");
      if (ids.has(item.id)) throw new Error("notion_duplicate_page");
      ids.add(item.id);
      if (!item.in_trash && !item.archived) rows.push(item);
    }
    if (!data.has_more) return rows;
    if (typeof data.next_cursor !== "string" || !data.next_cursor || cursors.has(data.next_cursor)) {
      throw new Error("notion_invalid_cursor");
    }
    cursors.add(data.next_cursor);
    cursor = data.next_cursor;
  }
  throw new Error("notion_incomplete_page_limit");
}
export const notionConfigured = (env) => !!(env.NOTION_READ_TOKEN && env.NOTION_TASK_DATA_SOURCE);

/**
 * Read-only Notion import. A structurally complete pagination result may still
 * miss rows edited during traversal: close only after two full missing snapshots.
 */
export async function syncNotionTasks(env, email, fetchImpl = fetch, options = {}) {
  const db = env.DB;
  if (!notionConfigured(env)) return { ok: false, error: "not_configured" };
  const startedAt = options.now ? options.now() : new Date();
  const started = startedAt.toISOString();
  const runId = crypto.randomUUID();
  const expires = new Date(startedAt.getTime() + LEASE_MS).toISOString();
  const claim = `INSERT INTO sync_state (user_email, source, last_attempt_at, active_run_id, lease_expires_at)
    VALUES (?, 'notion', ?, ?, ?)
    ON CONFLICT(user_email, source) DO UPDATE SET
      last_attempt_at=excluded.last_attempt_at, active_run_id=excluded.active_run_id,
      lease_expires_at=excluded.lease_expires_at
    WHERE sync_state.active_run_id IS NULL OR sync_state.lease_expires_at <= excluded.last_attempt_at`;
  try {
    const acquired = await db.prepare(claim).bind(email, started, runId, expires).run();
    if (acquired.meta?.changes !== 1) return { ok: false, error: "notion_in_progress" };
  } catch { return { ok: false, error: "notion_db_unavailable" }; }
  try {
    const pages = await queryOpenTasks(env, fetchImpl);
    const prior = (await db.prepare(`SELECT source_id,title,due,priority,study_type,life_area,task_source,url,last_edited,status,missing_runs,first_missing_at,last_missing_at
      FROM external_tasks WHERE user_email=? AND source='notion'`).bind(email).all()).results;
    const index = new Map(prior.map(row => [row.source_id, row]));
    const previous = await db.prepare("SELECT open_count FROM sync_state WHERE user_email=? AND source='notion'").bind(email).first();
    const oldCount = Number(previous?.open_count ?? prior.filter(row => row.status === "open").length);
    // A >50% drop may indicate lost Notion visibility; never close rows immediately.
    // Unlike a whole-snapshot fingerprint, missing evidence is tracked PER ROW.
    const suspicious = oldCount >= 5 && pages.length * 2 < oldCount;
    const seen = new Set();
    const changes = [];
    const fields = ["title","due","priority","study_type","life_area","task_source","url","last_edited"];
    // JSON1 bulk upsert: one SQL statement per <=40 changed rows.
    const bulk = db.prepare(`INSERT INTO external_tasks
      (id,user_email,source,source_id,title,due,priority,study_type,life_area,task_source,url,status,last_edited,synced_at,closed_at,missing_runs,first_missing_at,last_missing_at)
      SELECT json_extract(value,'$.id'),?,'notion',json_extract(value,'$.source_id'),
        json_extract(value,'$.title'),json_extract(value,'$.due'),json_extract(value,'$.priority'),
        json_extract(value,'$.study_type'),json_extract(value,'$.life_area'),json_extract(value,'$.task_source'),
        json_extract(value,'$.url'),'open',json_extract(value,'$.last_edited'),?,NULL,0,NULL,NULL
      FROM json_each(?)
      WHERE EXISTS (SELECT 1 FROM sync_state WHERE user_email=? AND source='notion' AND active_run_id=?)
      ON CONFLICT(user_email,source,source_id) DO UPDATE SET
        title=excluded.title,due=excluded.due,priority=excluded.priority,study_type=excluded.study_type,
        life_area=excluded.life_area,task_source=excluded.task_source,url=excluded.url,
        status='open',last_edited=excluded.last_edited,synced_at=excluded.synced_at,
        closed_at=NULL,missing_runs=0,first_missing_at=NULL,last_missing_at=NULL`);
    for (const page of pages) {
      const item = mapPage(page);
      seen.add(item.source_id);
      const old = index.get(item.source_id);
      const changed = !old || old.status !== "open" || old.missing_runs !== 0 || old.first_missing_at != null || old.last_missing_at != null ||
        fields.some(field => (old[field] ?? null) !== (item[field] ?? null));
      if (!changed) continue;
      changes.push({ ...item, id: "ext_" + crypto.randomUUID().replace(/-/g,"").slice(0,20) });
    }
    for (let offset = 0; offset < changes.length; offset += CHUNK_SIZE) {
      const r = await bulk.bind(email, started, JSON.stringify(changes.slice(offset, offset + CHUNK_SIZE)), email, runId).run();
      if (r?.success === false) throw new Error("notion_db_batch_failed");
    }
    // Count complete missing observations independently for each task. Changing
    // unrelated tasks cannot reset the counter for a consistently absent task.
    const missing = prior.filter(row => row.status === "open" && !seen.has(row.source_id));
    const sinceMs = startedAt.getTime();
    const missingChanges = missing.map(row => {
      const last = Date.parse(row.last_missing_at || "");
      const first = Date.parse(row.first_missing_at || "");
      const consecutive = Number.isFinite(last) && Number.isFinite(first) &&
        sinceMs >= last && sinceMs - last <= MISSING_MAX_GAP_MS;
      const firstAt = consecutive ? row.first_missing_at : started;
      const count = consecutive ? Number(row.missing_runs || 0) + 1 : 1;
      const close = suspicious
        ? count >= 3 && sinceMs - Date.parse(firstAt) >= MISSING_CONFIRM_MS
        : count >= 2;
      return { source_id: row.source_id, first_missing_at: firstAt,
        last_missing_at: started, missing_runs: count, close: close ? 1 : 0,
        title: row.title };
    });
    const toClose = missingChanges.filter(row => row.close);
    const unresolved = suspicious && missingChanges.some(row => !row.close);
    const finalWrites = [];
    if (missingChanges.length) {
      // A single final JSON1 update prevents partial "missing" counters and
      // closes from persisting if the companion sync-state update fails.
      finalWrites.push(db.prepare(`UPDATE external_tasks SET
        missing_runs=CAST(json_extract(j.value,'$.missing_runs') AS INTEGER),
        first_missing_at=json_extract(j.value,'$.first_missing_at'),
        last_missing_at=json_extract(j.value,'$.last_missing_at'),
        status=CASE WHEN json_extract(j.value,'$.close')=1 THEN 'closed' ELSE status END,
        closed_at=CASE WHEN json_extract(j.value,'$.close')=1 THEN ? ELSE closed_at END
        FROM json_each(?) AS j
        WHERE external_tasks.user_email=? AND external_tasks.source='notion'
          AND external_tasks.status='open'
          AND external_tasks.source_id=json_extract(j.value,'$.source_id')
          AND EXISTS (SELECT 1 FROM sync_state WHERE user_email=?
            AND source='notion' AND active_run_id=?)`)
        .bind(started, JSON.stringify(missingChanges.map(({title,...row}) => row)), email, email, runId));
    }
    if (toClose.length) {
      const detail = JSON.stringify({ count: toClose.length,
        titles: toClose.slice(0, 20).map(r => r.title),
        source_ids: toClose.map(r => r.source_id), reason: "missing_from_notion",
        suspicious, note: "hidden locally; Notion source was not modified" });
      finalWrites.push(db.prepare(`INSERT INTO activity_log
        (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json)
        SELECT ?,?,?,'system','notion_tasks_hidden','external_tasks',NULL,NULL,?
        WHERE EXISTS (SELECT 1 FROM sync_state WHERE user_email=?
          AND source='notion' AND active_run_id=?)`)
        .bind(crypto.randomUUID(), email, started, detail, email, runId));
    }
    // Imports are fresh even while some missing rows await confirmation.
    // Keep the trusted baseline until all unusually missing rows are resolved.
    finalWrites.push(db.prepare(`UPDATE sync_state SET
      last_import_at=?, last_ok_at=CASE WHEN ?=1 THEN last_ok_at ELSE ? END,
      last_error=CASE WHEN ?=1 THEN 'notion_suspicious_drop' ELSE NULL END,
      open_count=CASE WHEN ?=1 THEN open_count ELSE ? END,
      suspicious_hash=NULL,suspicious_runs=0,
      active_run_id=NULL,lease_expires_at=NULL
      WHERE user_email=? AND source='notion' AND active_run_id=?`)
      .bind(started, unresolved ? 1 : 0, started, unresolved ? 1 : 0,
        unresolved ? 1 : 0, pages.length, email, runId));
    const final = await db.batch(finalWrites);
    if (final.some(r => r?.success === false)) throw new Error("notion_db_batch_failed");
    if (final[final.length - 1]?.meta?.changes !== 1) return { ok: false, error: "notion_superseded" };
    return {
      ok: true, open: pages.length, updated: changes.length, closed: toClose.length,
      missing: missingChanges.length - toClose.length,
      ...(unresolved ? { warning: "notion_suspicious_drop" } : {}),
    };
  } catch (e) {
    const msg = String(e?.message || "");
    const code = /^notion_(?:http_\d{3}|invalid_response|invalid_page|duplicate_page|invalid_cursor|incomplete_page_limit|suspicious_drop|db_batch_failed)$/.test(msg)
      ? msg : "notion_sync_failed";
    try {
      await db.prepare(`UPDATE sync_state SET last_error=?,active_run_id=NULL,lease_expires_at=NULL
        WHERE user_email=? AND source='notion' AND active_run_id=?`).bind(code, email, runId).run();
    } catch { /* DB errors must not be presented as a success. */ }
    return { ok: false, error: code };
  }
}
export async function notionStatus(db, email) {
  return (await db.prepare("SELECT last_ok_at,last_import_at,last_attempt_at,last_error,open_count FROM sync_state WHERE user_email=? AND source='notion'").bind(email).first()) || null;
}
