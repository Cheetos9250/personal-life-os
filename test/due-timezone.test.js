import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi, scoreTask } from '../src/worker.js';
import { studyOverview } from '../src/study.js';
import { dueBangkokDay } from '../src/core/due.js';
import { makeD1 } from './d1shim.js';

const ME='due-tests@example.test', DAY='2026-11-13';
const env=db=>({DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME,
  NOTION_READ_TOKEN:'synthetic-notion',NOTION_TASK_DATA_SOURCE:'synthetic-source'});
const timestamp='2026-11-13T00:00:00.000Z';
let counter=0;
function task(db,owner,due,extra={}){
 const id='tsk_synthetic_'+(++counter);
 db.raw.prepare(`INSERT INTO tasks(id,user_email,title,due,status,created_by,created_at,updated_at,deleted_at)
   VALUES (?,?,?,?,?,'user',?,?,?)`)
  .run(id,owner,id,due,extra.status||'todo',timestamp,timestamp,extra.deleted||null);
 return id;
}
function notion(db,owner,due,extra={}){
 const id='ext_synthetic_'+(++counter);
 db.raw.prepare(`INSERT INTO external_tasks
   (id,user_email,source,source_id,title,due,priority,status,synced_at)
   VALUES (?,?,'notion',?,? ,?,'high',?,?)`)
  .run(id,owner,id.replace(/[^0-9]/g,'').padStart(32,'0'),id,due,extra.status||'open',timestamp);
 return id;
}
async function today(db,day=DAY){
 const url=new URL('http://localhost/api/today?date='+day);
 const r=await handleApi(new Request(url),env(db),url);
 assert.equal(r.status,200);
 return r.json();
}

test('Bangkok due day supports date-only end-of-day and UTC instant offsets',()=>{
 assert.equal(dueBangkokDay('2026-11-13'),'2026-11-13');
 assert.equal(dueBangkokDay('2026-11-12T19:00:00Z'),'2026-11-13');
 assert.equal(dueBangkokDay('2026-11-13T17:00:00Z'),'2026-11-14');
 assert.equal(dueBangkokDay('2026-11-14T00:00:00+07:00'),'2026-11-14');
 assert.equal(dueBangkokDay('2026-02-31'),null);
 assert.equal(dueBangkokDay('2026-02-31T09:00:00Z'),null,'Date.parse would normalize impossible day');
 assert.equal(dueBangkokDay('2026-11-13T09:00:00'),null,'No implicit server timezone');
 assert.equal(dueBangkokDay('2026-11-13T25:00:00Z'),null);
 assert.equal(dueBangkokDay('Nov 13 2026'),null,'No locale-dependent parsing');
 assert.equal(dueBangkokDay('2026-11-13T19:00:00.125Z'),'2026-11-14');
 assert.equal(dueBangkokDay('2028-02-29T23:00:00Z'),'2028-03-01');
 assert.equal(dueBangkokDay('invalid'),null);
 assert.equal(dueBangkokDay(null),null);
 assert.match(scoreTask({id:'x',due:'2026-11-12T19:00:00Z',status:'todo'},DAY).reason,/ครบกำหนดวันนี้/);
});

test('Today local and imported deadlines use exclusive Bangkok cutoff and owner isolation',async()=>{
 const db=makeD1();
 try{
   const included=[
     task(db,ME,'2026-11-15'),
     task(db,ME,'2026-11-15T16:59:59Z'),
     task(db,ME,'2026-11-15T23:59:59+07:00'),
     task(db,ME,null),
     notion(db,ME,'2026-11-15'),
     notion(db,ME,'2026-11-15T16:59:59Z'),
     notion(db,ME,null),
   ];
   const excluded=[
     task(db,ME,'2026-11-15T17:00:00Z'),
     task(db,ME,'2026-11-15T18:00:00Z'),
     task(db,ME,'2026-11-16'),
     task(db,'another@example.test','2026-11-12'),
     task(db,ME,'2026-11-13',{status:'done'}),
     task(db,ME,'2026-11-13',{deleted:timestamp}),
     notion(db,ME,'2026-11-15T17:00:00Z'),
     notion(db,ME,'2026-11-16'),
     notion(db,'another@example.test','2026-11-12'),
     notion(db,ME,'2026-11-13',{status:'closed'}),
   ];
   const response=await today(db);
   const got=response.tasks.map(x=>x.id);
   for(const id of included)assert.ok(got.includes(id),'Should include '+id);
   for(const id of excluded)assert.ok(!got.includes(id),'Should exclude '+id);
   assert.equal(response.tasks.length,included.length);
   assert.ok(response.tasks.filter(x=>x.source==='notion').every(x=>x.read_only));
 }finally{db.raw.close();}
});

test('Today scores a UTC date crossing Bangkok midnight on the correct local day',async()=>{
 const db=makeD1();
 try{
   const id=task(db,ME,'2026-11-12T20:00:00Z');
   const t=(await today(db)).tasks.find(x=>x.id===id);
   assert.ok(t);
   assert.match(t.reason,/ครบกำหนดวันนี้/);
   assert.doesNotMatch(t.reason,/เลยกำหนดแล้ว/);
 }finally{db.raw.close();}
});

test('Study sorts by actual due instant and labels shifted UTC date in Bangkok',async()=>{
 const db=makeD1();
 try{
   const shifted=notion(db,ME,'2026-11-13T20:30:00Z',{study:true});
   const earlier=notion(db,ME,'2026-11-14T01:00:00+07:00',{study:true});
   const dateOnly=notion(db,ME,'2026-11-14',{study:true});
   db.raw.prepare("UPDATE external_tasks SET study_type='Reading' WHERE user_email=?").run(ME);
   const data=await studyOverview(env(db),ME,new Date('2026-11-13T02:00:00Z'));
   assert.deepEqual(data.tasks.map(x=>x.id),[earlier,shifted,dateOnly]);
   assert.ok(data.tasks.every(x=>x.reason==='ครบกำหนด 2026-11-14'));
   const todayLocally=notion(db,ME,'2026-11-12T20:00:00Z');
   db.raw.prepare("UPDATE external_tasks SET study_type='Reading' WHERE id=?").run(todayLocally);
   const newer=await studyOverview(env(db),ME,new Date('2026-11-13T02:00:00Z'));
   const item=newer.tasks.find(x=>x.id===todayLocally);
   assert.equal(item.reason,'ครบกำหนดวันนี้');
 }finally{db.raw.close();}
});
