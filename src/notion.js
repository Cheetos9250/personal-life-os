// Read-only sync of the Notion "Task" database into external_tasks (INT-04).
// Only the data-source QUERY endpoint is ever called. No page/database update endpoints exist in this file.
const API = "https://api.notion.com";
const VERSION = "2025-09-03";
const MAX_PAGES = 10;
const nowIso = () => new Date().toISOString();
// Unique, parseable ISO run marker, even when two syncs start in the same millisecond.
const runIso = () => `${nowIso().slice(0, -1)}${String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0")}Z`;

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
  if (!d) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return `${d}T23:59:00+07:00`;
  const t = new Date(d);
  if (isNaN(t)) return null;
  return `${new Date(t.getTime() + 7 * 3600000).toISOString().slice(0, 19)}+07:00`;
}

export function mapPage(page) {
  const p = page.properties || {};
  const pr = plain(p.Priority).toLowerCase();
  return {
    source_id: page.id,
    title: plain(p.Name).trim().slice(0, 200) || "(ไม่มีชื่อ)",
    due: toBkkDue(p.Date),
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
      body: JSON.stringify({ page_size: 100, filter: { property: "Done", checkbox: { equals: false } }, ...(cursor ? { start_cursor: cursor } : {}) }),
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

/** Full refresh of open tasks. Rows Notion no longer returns as open are closed (done, deleted or moved). */
/** Full snapshot reconciliation; all writes are committed in one D1 batch transaction. */
export async function syncNotionTasks(env, email, fetchImpl = fetch) {
  const db = env.DB;
  if (!notionConfigured(env)) return { ok: false, error: "not_configured" };
  const started = runIso();
  await db.prepare("INSERT INTO sync_state (user_email, source, last_attempt_at) VALUES (?, 'notion', ?) ON CONFLICT(user_email, source) DO UPDATE SET last_attempt_at=excluded.last_attempt_at").bind(email, started).run();
  try {
    const pages = await queryOpenTasks(env, fetchImpl);
    const upsert = db.prepare(`INSERT INTO external_tasks (id,user_email,source,source_id,title,due,priority,study_type,life_area,task_source,url,status,last_edited,synced_at,closed_at)
      SELECT ?,?,'notion',?,?,?,?,?,?,?,?,'open',?,?,NULL
      WHERE EXISTS (SELECT 1 FROM sync_state WHERE user_email=? AND source='notion' AND last_attempt_at=?)
      ON CONFLICT(user_email, source, source_id) DO UPDATE SET title=excluded.title, due=excluded.due, priority=excluded.priority, study_type=excluded.study_type,
        life_area=excluded.life_area, task_source=excluded.task_source, url=excluded.url, status='open', last_edited=excluded.last_edited, synced_at=excluded.synced_at, closed_at=NULL`);
    const writes = pages.map((page) => {
      const m = mapPage(page);
      return upsert.bind(`ext_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`, email, m.source_id, m.title, m.due, m.priority, m.study_type, m.life_area, m.task_source, m.url, m.last_edited, started, email, started);
    });
    // A later sync may supersede this one; guard every write against its run marker.
    writes.push(db.prepare("UPDATE external_tasks SET status='closed', closed_at=? WHERE user_email=? AND source='notion' AND status='open' AND synced_at<>? AND EXISTS (SELECT 1 FROM sync_state WHERE user_email=? AND source='notion' AND last_attempt_at=?)").bind(started, email, started, email, started));
    writes.push(db.prepare("UPDATE sync_state SET last_ok_at=?, last_error=NULL, open_count=? WHERE user_email=? AND source='notion' AND last_attempt_at=?").bind(nowIso(), pages.length, email, started));
    const results = await db.batch(writes);
    if (!Array.isArray(results) || results.some((r) => r?.success === false)) throw new Error("notion_db_batch_failed");
    if (results[results.length - 1]?.meta?.changes !== 1) return { ok: false, error: "notion_superseded" };
    const closed = results[results.length - 2]?.meta?.changes ?? null;
    return { ok: true, open: pages.length, closed };
  } catch (e) {
    const message = String(e?.message || "");
    const code = /^notion_(?:http_\d{3}|invalid_response|invalid_page|duplicate_page|invalid_cursor|incomplete_page_limit|db_batch_failed)$/.test(message)
      ? message : "notion_sync_failed";
    try {
      await db.prepare("UPDATE sync_state SET last_error=? WHERE user_email=? AND source='notion' AND last_attempt_at=?").bind(code, email, started).run();
    } catch { /* A broken DB must not cause a false success response. */ }
    return { ok: false, error: code };
  }
}
export async function notionStatus(db, email) {
  return (await db.prepare("SELECT last_ok_at, last_attempt_at, last_error, open_count FROM sync_state WHERE user_email=? AND source='notion'").bind(email).first()) || null;
}
