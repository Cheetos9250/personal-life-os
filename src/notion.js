// Read-only sync of the Notion "Task" database into external_tasks (INT-04).
// Only the data-source QUERY endpoint is ever called. No page/database update endpoints exist in this file.
const API = "https://api.notion.com";
const VERSION = "2025-09-03";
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

async function queryOpenTasks(env, fetchImpl) {
  const rows = [];
  let cursor;
  for (let page = 0; page < 10; page++) { // ≤ 1,000 open tasks
    const res = await fetchImpl(`${API}/v1/data_sources/${env.NOTION_TASK_DATA_SOURCE}/query`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.NOTION_READ_TOKEN}`, "notion-version": VERSION, "content-type": "application/json" },
      body: JSON.stringify({ page_size: 100, filter: { property: "Done", checkbox: { equals: false } }, ...(cursor ? { start_cursor: cursor } : {}) }),
    });
    if (!res.ok) throw new Error(`notion ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    rows.push(...(data.results || []).filter((r) => !r.in_trash && !r.archived));
    if (!data.has_more) return rows;
    cursor = data.next_cursor;
  }
  return rows;
}

export const notionConfigured = (env) => !!(env.NOTION_READ_TOKEN && env.NOTION_TASK_DATA_SOURCE);

/** Full refresh of open tasks. Rows Notion no longer returns as open are closed (done, deleted or moved). */
export async function syncNotionTasks(env, email, fetchImpl = fetch) {
  const db = env.DB;
  if (!notionConfigured(env)) return { ok: false, error: "not_configured" };
  const started = nowIso();
  await db.prepare("INSERT INTO sync_state (user_email, source, last_attempt_at) VALUES (?, 'notion', ?) ON CONFLICT(user_email, source) DO UPDATE SET last_attempt_at=excluded.last_attempt_at").bind(email, started).run();
  let pages;
  try { pages = await queryOpenTasks(env, fetchImpl); }
  catch (e) {
    await db.prepare("UPDATE sync_state SET last_error=? WHERE user_email=? AND source='notion'").bind(String(e.message || e).slice(0, 300), email).run();
    return { ok: false, error: String(e.message || e) };
  }
  const seen = new Set();
  for (const pg of pages) {
    const m = mapPage(pg);
    seen.add(m.source_id);
    await db.prepare(`INSERT INTO external_tasks (id,user_email,source,source_id,title,due,priority,study_type,life_area,task_source,url,status,last_edited,synced_at,closed_at)
      VALUES (?,?,'notion',?,?,?,?,?,?,?,?,'open',?,?,NULL)
      ON CONFLICT(user_email, source, source_id) DO UPDATE SET title=excluded.title, due=excluded.due, priority=excluded.priority, study_type=excluded.study_type,
        life_area=excluded.life_area, task_source=excluded.task_source, url=excluded.url, status='open', last_edited=excluded.last_edited, synced_at=excluded.synced_at, closed_at=NULL`)
      .bind(`ext_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`, email, m.source_id, m.title, m.due, m.priority, m.study_type, m.life_area, m.task_source, m.url, m.last_edited, started).run();
  }
  const open = (await db.prepare("SELECT source_id FROM external_tasks WHERE user_email=? AND source='notion' AND status='open'").bind(email).all()).results;
  let closed = 0;
  for (const r of open) if (!seen.has(r.source_id)) {
    await db.prepare("UPDATE external_tasks SET status='closed', closed_at=? WHERE user_email=? AND source='notion' AND source_id=?").bind(started, email, r.source_id).run();
    closed++;
  }
  await db.prepare("UPDATE sync_state SET last_ok_at=?, last_error=NULL, open_count=? WHERE user_email=? AND source='notion'").bind(nowIso(), pages.length, email).run();
  return { ok: true, open: pages.length, closed };
}

export async function notionStatus(db, email) {
  return (await db.prepare("SELECT last_ok_at, last_attempt_at, last_error, open_count FROM sync_state WHERE user_email=? AND source='notion'").bind(email).first()) || null;
}
