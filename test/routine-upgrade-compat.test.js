import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Always use a disposable in-memory SQLite database. No D1, HTTP or credentials.
const MIGRATIONS=fileURLToPath(new URL('../migrations/',import.meta.url));
const FILES=readdirSync(MIGRATIONS).filter(x=>/^\d{4}_.+\.sql$/.test(x)).sort();
const ME='migration-owner@example.test',OTHER='migration-other@example.test';
const STAMP='2026-11-13T01:00:00Z';
const sql=(db,statement,...args)=>db.prepare(statement).run(...args);

function setupBeforeRoutines() {
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON');
 assert.equal(FILES.at(-1),'0010_routine_entries.sql');
 for(const filename of FILES.slice(0,-1))db.exec(readFileSync(join(MIGRATIONS,filename),'utf8'));
 return db;
}
function seedExisting(db){
 sql(db,'INSERT INTO captures(id,idempotency_key,user_email,source,text,created_at) VALUES (?,?,?,?,?,?)',
   'cap_pre','key-pre',ME,'quick_capture','synthetic source',STAMP);
 sql(db,'INSERT INTO tasks(id,user_email,title,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
   'task_pre',ME,'Synthetic accounting task','in_progress','user',STAMP,STAMP);
 sql(db,'INSERT INTO transactions(id,user_email,direction,amount_satang,occurred_at,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
   'tx_pre',ME,'expense',12950,'2026-11-13','user',STAMP,STAMP);
 sql(db,'INSERT INTO transactions(id,user_email,direction,amount_satang,occurred_at,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
   'tx_other',OTHER,'income',20000,'2026-11-13','user',STAMP,STAMP);
 sql(db,'INSERT INTO events(id,user_email,title,start,"end",created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
   'evt_pre',ME,'Synthetic appointment','2026-11-13T09:00:00+07:00','2026-11-13T10:00:00+07:00','user',STAMP,STAMP);
 sql(db,'INSERT INTO external_tasks(id,user_email,source,source_id,title,status,synced_at) VALUES (?,? ,?,?,?,?,?)',
   'ext_pre',ME,'notion','synthetic-notion-id','Synthetic read-only task','open',STAMP);
 sql(db,'INSERT INTO app_sessions(sid,user_email,mode,issued_at,expires_at) VALUES (?,?,?,?,?)',
   'sid_pre',ME,'public',STAMP,'2026-11-14T01:00:00Z');
 sql(db,'INSERT INTO balance_accounts(id,user_email,name,kind,created_at,updated_at) VALUES (?,?,?,?,?,?)',
   'acct_pre',ME,'Synthetic wallet','ewallet',STAMP,STAMP);
 sql(db,'INSERT INTO account_balance_snapshots(id,user_email,account_id,balance_satang,observed_at,created_at,idempotency_key) VALUES (?,?,?,?,?,?,?)',
   'bal_pre',ME,'acct_pre',500000,STAMP,STAMP,'bal-key-pre');
}
const oldTables=['captures','tasks','transactions','events','external_tasks','app_sessions','balance_accounts','account_balance_snapshots'];
const snapshot=db=>Object.fromEntries(oldTables.map(table=>[
 // app_sessions uses sid as primary key, not id.
 table,JSON.stringify(db.prepare('SELECT * FROM '+table+' ORDER BY '+(table==='app_sessions'?'sid':'id')).all())
]));
const routineInsert=db=>db.prepare(`INSERT INTO routine_entries
 (id,user_email,activity,category,status,entry_date,occurred_at,source_capture_id,idempotency_key,request_json,last_action_id,created_at,updated_at)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const add=(stmt,{id,owner=ME,status='planned',time=null,key='key-routine',capture=null})=>stmt.run(
 id,owner,'Synthetic routine','exercise',status,'2026-11-13',time,capture,key,'{}','act-pre',STAMP,STAMP);

test('Disposable 0009 → 0010 upgrade preserves existing finance, tasks, sessions, Notion and captures',()=>{
 const db=setupBeforeRoutines();
 try{
  assert.equal(FILES.length,10);
  seedExisting(db);
  const before=snapshot(db);
  assert.throws(()=>db.prepare('SELECT * FROM routine_entries').all(),/no such table/);
  db.exec(readFileSync(join(MIGRATIONS,FILES.at(-1)),'utf8'));
  assert.deepEqual(snapshot(db),before,'additive routine migration cannot rewrite existing rows');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM routine_entries').get().n,0,'no automatic routine backfill');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const idx=db.prepare("PRAGMA index_list('routine_entries')").all().map(x=>x.name);
  for(const name of ['routine_idempotency','routines_planned_day','routines_done_time'])assert.ok(idx.includes(name));
  const stmt=routineInsert(db);
  add(stmt,{id:'routine_pre',capture:'cap_pre'});
  assert.equal(db.prepare('SELECT status FROM routine_entries WHERE id=?').get('routine_pre').status,'planned');
  assert.equal(db.prepare('SELECT source_capture_id FROM routine_entries WHERE id=?').get('routine_pre').source_capture_id,'cap_pre');
  assert.deepEqual(snapshot(db),before,'new routine writes must not change old tables');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});

test('Upgraded routine schema enforces completion state, foreign keys and per-owner idempotency',()=>{
 const db=setupBeforeRoutines();
 try{
  seedExisting(db);
  db.exec(readFileSync(join(MIGRATIONS,FILES.at(-1)),'utf8'));
  const insert=routineInsert(db);
  add(insert,{id:'one',capture:'cap_pre'});
  assert.throws(()=>add(insert,{id:'same-owner',key:'key-routine'}),/UNIQUE constraint failed/);
  add(insert,{id:'other-owner',owner:OTHER,key:'key-routine'});
  assert.throws(()=>add(insert,{id:'wrong-planned',key:'key-wrong',time:'2026-11-13T09:00:00+07:00'}),/CHECK constraint failed/);
  assert.throws(()=>add(insert,{id:'wrong-done',key:'key-wrong-done',status:'done'}),/CHECK constraint failed/);
  assert.throws(()=>add(insert,{id:'missing-capture',key:'key-fk',capture:'cap-missing'}),/FOREIGN KEY constraint failed/);
  const rows=db.prepare('SELECT id,user_email,status FROM routine_entries ORDER BY id').all().map(x=>({...x}));
  assert.deepEqual(rows,[
   {id:'one',user_email:ME,status:'planned'},
   {id:'other-owner',user_email:OTHER,status:'planned'}
  ]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});
