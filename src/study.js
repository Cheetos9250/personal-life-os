// Study Hub reads the existing Notion cache only. No upstream calls or writes.
import { notionConfigured, notionStatus } from './notion.js';
import { DUE_INSTANT_SQL, dueBangkokDay } from './core/due.js';

export const STUDY_TASK_LIMIT = 100;
const STUDY_AREAS = ['study', 'learning', 'education', 'academic', 'study & learning', 'การเรียน', 'การศึกษา'];
const stamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;

export function notionPageUrl(sourceId) {
  // Construct a canonical page URL from an actual page ID, never imported URLs.
  const id = String(sourceId || '').replace(/-/g, '');
  return /^[a-f0-9]{32}$/i.test(id) ? `https://www.notion.so/${id}` : null;
}

export async function studyOverview(env, email, now = new Date()) {
  const date = new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  const configured = notionConfigured(env);
  if (!configured) return { date, tasks: [], has_more: false, limit: STUDY_TASK_LIMIT,
    notion_sync: { configured: false, stale: false, last_import_at: null, last_error: null } };

  const state = await notionStatus(env.DB, email);
  const importedAt = stamp(state?.last_import_at) || stamp(state?.last_ok_at);
  const stale = !importedAt || Date.parse(importedAt) > now.getTime() + 5 * 60000 || now.getTime() - Date.parse(importedAt) > 30 * 60000;
  // Metadata is explicit. Do not guess a study subject from task titles, and
  // filter in SQL before limiting so unrelated tasks cannot hide learning tasks.
  const rows = (await env.DB.prepare(`SELECT id,source_id,title,due,priority,study_type,task_source
    FROM external_tasks WHERE user_email=? AND source='notion' AND status='open'
      AND (LOWER(TRIM(COALESCE(study_type,''))) NOT IN ('','none','-')
        OR LOWER(TRIM(COALESCE(life_area,''))) IN (${STUDY_AREAS.map(() => '?').join(',')}))
    ORDER BY due IS NULL, ${DUE_INSTANT_SQL},
      CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id
    LIMIT ?`).bind(email, ...STUDY_AREAS, STUDY_TASK_LIMIT + 1).all()).results;
  const tasks = rows.slice(0, STUDY_TASK_LIMIT).map(row => ({
    id: row.id, title: row.title, due: row.due, priority: row.priority,
    study_type: row.study_type, task_source: row.task_source,
    source: 'notion', read_only: true, url: notionPageUrl(row.source_id),
    reason: !dueBangkokDay(row.due) ? 'ไม่มีกำหนดส่ง'
      : dueBangkokDay(row.due) < date ? 'เลยกำหนดแล้ว'
      : dueBangkokDay(row.due) === date ? 'ครบกำหนดวันนี้'
      : `ครบกำหนด ${dueBangkokDay(row.due)}`,
  }));
  // Error codes are sanitized; never expose raw upstream messages.
  const error = state?.last_error;
  const code = !error ? null : /^notion_(?:http_\d{3}|invalid_response|invalid_page|duplicate_page|invalid_cursor|incomplete_page_limit|suspicious_drop|db_batch_failed|sync_failed)$/.test(error)
    ? error : 'notion_sync_failed';
  return { date, tasks, has_more: rows.length > STUDY_TASK_LIMIT, limit: STUDY_TASK_LIMIT,
    notion_sync: { configured: true, stale, last_import_at: importedAt, last_error: code } };
}
