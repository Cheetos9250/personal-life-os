import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../src/worker.js';
import { studyOverview, notionPageUrl } from '../src/study.js';
import { makeD1 } from './d1shim.js';

const NOW = new Date('2026-11-13T02:00:00Z');
const ME = 'study@example.com';
const configuration = db => ({ DB: db, AUTH_MODE: 'dev', DEV_EMAIL: ME,
  NOTION_READ_TOKEN: 'synthetic-test-only', NOTION_TASK_DATA_SOURCE: 'synthetic-source' });
let counter = 0;
function seed(db, overrides = {}) {
  const n = ++counter;
  const row = { id: `ext_${n}`, email: ME, source_id: n.toString(16).padStart(32, '0'), title: `Study task ${n}`,
    study_type: 'Reading', life_area: null, due: '2026-11-13T23:59:00+07:00', priority: 'medium', status: 'open', source: 'notion', ...overrides };
  db.raw.prepare(`INSERT INTO external_tasks
    (id,user_email,source,source_id,title,study_type,life_area,due,priority,status,synced_at,url)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(row.id,row.email,row.source,row.source_id,row.title,row.study_type,row.life_area,row.due,row.priority,row.status,NOW.toISOString(),'javascript:alert(1)');
  return row;
}
function sync(db, overrides = {}) {
  const state = { imported: NOW.toISOString(), ok: NOW.toISOString(), error: null, ...overrides };
  db.raw.prepare(`INSERT INTO sync_state(user_email,source,last_import_at,last_ok_at,last_error)
    VALUES (?,'notion',?,?,?)`).run(ME,state.imported,state.ok,state.error);
}
async function call(env, method = 'GET', path = '/api/study') {
  const url = new URL(path, 'http://localhost');
  return handleApi(new Request(url, { method, headers: { 'x-requested-with': 'plos' } }),env,url,{
    fetch: async () => { throw Error('Study must never call an external service'); },
    ctx: { waitUntil() { throw Error('Study must not schedule a sync'); } },
  });
}

test('Study includes explicit learning metadata, all deadlines, and only this owner’s open Notion tasks', async () => {
  const db = makeD1();
  try {
    const first = seed(db, { title: 'Overdue assignment', due: '2026-11-12T23:59:00+07:00' });
    const today = seed(db, { title: 'Today exam', priority: 'high' });
    const future = seed(db, { title: 'Future reading', due: '2027-01-01T23:59:00+07:00', study_type: null, life_area: 'Study & Learning' });
    const noDate = seed(db, { title: 'Chinese practice', due: null, study_type: null, life_area: 'การเรียน' });
    seed(db, { email: 'other@example.com', title: 'Other owner secret' });
    seed(db, { status: 'closed', title: 'Closed task' });
    seed(db, { study_type: null, life_area: 'Personal Life', title: 'Study-looking title must not classify this' });
    seed(db, { study_type: '   ', life_area: null });
    seed(db, { source: 'other' });
    sync(db);
    const before = db.raw.prepare('SELECT * FROM external_tasks ORDER BY id').all();
    const stateBefore = db.raw.prepare('SELECT * FROM sync_state').all();
    const data = await studyOverview(configuration(db), ME, NOW);
    assert.deepEqual(data.tasks.map(t=>t.id), [first.id,today.id,future.id,noDate.id]);
    assert.equal(data.tasks[0].reason,'เลยกำหนดแล้ว');
    assert.equal(data.tasks[1].reason,'ครบกำหนดวันนี้');
    assert.ok(data.tasks.every(t=>t.read_only && t.source==='notion'));
    assert.ok(data.tasks.every(t=>!t.url || t.url.startsWith('https://www.notion.so/')));
    assert.equal(data.notion_sync.stale,false);
    assert.deepEqual(db.raw.prepare('SELECT * FROM external_tasks ORDER BY id').all(),before);
    assert.deepEqual(db.raw.prepare('SELECT * FROM sync_state').all(),stateBefore);
    assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM activity_log').get().n,0);
  } finally { db.raw.close(); }
});

test('Study limit applies after classification, signals truncation, and never drops undated tasks silently', async () => {
  const db = makeD1();
  try {
    for(let i=0;i<120;i++) seed(db,{study_type:null,life_area:'Finance',due:'2020-01-01T23:59:00+07:00'});
    for(let i=0;i<101;i++) seed(db,{due:null});
    const data=await studyOverview(configuration(db),ME,NOW);
    assert.equal(data.tasks.length,100);
    assert.equal(data.has_more,true);
    assert.equal(data.limit,100);
    assert.ok(data.tasks.every(t=>t.study_type==='Reading'));
  } finally { db.raw.close(); }
});

test('Study canonical Notion links never trust imported executable or external URLs', () => {
  assert.equal(notionPageUrl('01234567-89ab-cdef-0123-456789abcdef'),'https://www.notion.so/0123456789abcdef0123456789abcdef');
  for(const id of ['javascript:alert(1)','https://evil.test','<img src=x>',null,'','bad-id']) assert.equal(notionPageUrl(id),null);
});

test('Study disconnected state hides cached rows without pretending no work exists', async () => {
  const db=makeD1();
  try {
    seed(db);
    const data=await studyOverview({DB:db},ME,NOW);
    assert.equal(data.notion_sync.configured,false);
    assert.deepEqual(data.tasks,[]);
    assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM external_tasks').get().n,1);
  } finally { db.raw.close(); }
});

test('Study exposes stale/failed import status while preserving cached tasks and sanitizing errors', async () => {
  const db=makeD1();
  try {
    seed(db); sync(db,{imported:'2026-11-12T02:00:00Z',ok:null,error:'unexpected private upstream detail'});
    let data=await studyOverview(configuration(db),ME,NOW);
    assert.equal(data.notion_sync.stale,true);
    assert.equal(data.notion_sync.last_error,'notion_sync_failed');
    assert.equal(data.tasks.length,1);
    db.raw.prepare("UPDATE sync_state SET last_import_at='invalid',last_error='notion_suspicious_drop'").run();
    data=await studyOverview(configuration(db),ME,NOW);
    assert.equal(data.notion_sync.last_import_at,null);
    assert.equal(data.notion_sync.last_error,'notion_suspicious_drop');
  } finally { db.raw.close(); }
});

test('Study route is authenticated, no-store and read-only; GET makes no sync request', async () => {
  const db=makeD1();
  try {
    seed(db);
    const response=await call(configuration(db));
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal((await response.json()).tasks.length,1);
    assert.equal((await call(configuration(db),'POST')).status,405);
    assert.equal((await call(configuration(db),'DELETE')).status,405);
    assert.equal((await call({DB:db,APP_PASSPHRASE:'synthetic-study-passphrase-1234'})).status,401);
    const other=await call({...configuration(db),DEV_EMAIL:'other@example.com'});
    assert.deepEqual((await other.json()).tasks,[]);
  } finally { db.raw.close(); }
});

test('Study uses Bangkok day boundaries for deadline reasons', async () => {
  const db=makeD1();
  try {
    seed(db,{due:'2026-11-14T10:00:00+07:00'});
    const data=await studyOverview(configuration(db),ME,new Date('2026-11-13T18:00:00Z'));
    assert.equal(data.date,'2026-11-14');
    assert.equal(data.tasks[0].reason,'ครบกำหนดวันนี้');
  } finally { db.raw.close(); }
});


test('Study treats implausibly future-dated import timestamps as stale', async () => {
  const db=makeD1();
  try {
    seed(db);
    sync(db,{imported:'2026-11-13T02:06:00Z'});
    const data=await studyOverview(configuration(db),ME,NOW);
    assert.equal(data.notion_sync.stale,true);
    assert.equal(data.tasks.length,1,'Cached tasks remain visible but labelled stale');
  } finally { db.raw.close(); }
});
