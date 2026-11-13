import test from 'node:test';
import assert from 'node:assert/strict';
import { chatContext, handleApi } from '../src/worker.js';
import { makeD1 } from './d1shim.js';

const ME='synthetic-context@example.test',STAMP='2026-11-13T01:00:00Z';
let n=0;
function addTask(db,owner,due,opts={}){
 const id='tsk_context_'+(++n);
 db.raw.prepare(`INSERT INTO tasks (id,user_email,title,due,status,created_by,created_at,updated_at,deleted_at)
   VALUES (?,?,?,?,?,'user',?,?,?)`)
 .run(id,owner,id,due,opts.status||'todo',STAMP,STAMP,opts.deleted||null);
 return id;
}
function addNotion(db,owner,due,opts={}){
 const id='ext_context_'+(++n);
 db.raw.prepare(`INSERT INTO external_tasks(id,user_email,source,source_id,title,due,status,synced_at)
   VALUES (?,?,'notion',?, ?,?, ?,?)`)
 .run(id,owner,id.padStart(32,'0'),id,due,opts.status||'open',STAMP);
 return id;
}
function addEvent(db,owner,start,end,opts={}){
 const id='evt_context_'+(++n);
 db.raw.prepare(`INSERT INTO events
  (id,user_email,title,start,"end",schedule_type,created_by,created_at,updated_at,deleted_at)
  VALUES (?,?,?,?,?,'fixed','user',?,?,?)`)
 .run(id,owner,id,start,end,STAMP,STAMP,opts.deleted||null);
 return id;
}

test('AI chat context selects upcoming Bangkok-day events regardless of ISO offsets',async()=>{
 const db=makeD1();
 try{
   const early=addEvent(db,ME,'2026-11-13T00:30:00+07:00','2026-11-13T01:30:00+07:00');
   const later=addEvent(db,ME,'2026-11-12T19:00:00Z','2026-11-12T20:00:00Z');
   addEvent(db,ME,'2026-11-12T16:59:00Z','2026-11-12T17:00:00Z');
   addEvent(db,'someone-else@example.test','2026-11-13T01:00:00+07:00','2026-11-13T01:20:00+07:00');
   addEvent(db,ME,'2026-11-13T02:00:00+07:00','2026-11-13T03:00:00+07:00',{deleted:STAMP});
   const context=await chatContext(db,ME,new Date('2026-11-13T03:00:00Z'));
   assert.equal(context.today,'2026-11-13');
   assert.deepEqual(context.upcoming_events.map(x=>x.title),[early,later]);
   assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n,0);
 }finally{db.raw.close();}
});

test('AI and Today both include overnight appointments but exclude midnight-ended ones',async()=>{
 const db=makeD1();
 try{
   const overnight=addEvent(db,ME,'2026-11-12T16:55:00Z','2026-11-12T17:05:00Z');
   const normal=addEvent(db,ME,'2026-11-13T01:00:00+07:00','2026-11-13T02:00:00+07:00');
   const endedAtMidnight=addEvent(db,ME,'2026-11-12T16:00:00Z','2026-11-12T17:00:00Z');
   addEvent(db,'someone-else@example.test','2026-11-12T16:50:00Z','2026-11-12T17:10:00Z');
   addEvent(db,ME,'2026-11-12T16:40:00Z','2026-11-12T17:20:00Z',{deleted:STAMP});
   const current=new Date('2026-11-13T02:00:00Z');
   const ctx=await chatContext(db,ME,current);
   assert.deepEqual(ctx.upcoming_events.map(x=>x.title),[overnight,normal]);
   assert.ok(!ctx.upcoming_events.some(x=>x.title===endedAtMidnight));
   const url=new URL('http://localhost/api/today?date=2026-11-13');
   const res=await handleApi(new Request(url),{DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME},url);
   assert.equal(res.status,200);
   const today=await res.json();
   assert.deepEqual(today.events.map(x=>x.title),[overnight,normal]);
   assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM activity_log').get().n,0);
 }finally{db.raw.close();}
});

test('AI chat context orders local and cached Notion tasks by the same real instants',async()=>{
 const db=makeD1();
 try{
   const localLater=addTask(db,ME,'2026-11-13T20:00:00Z');
   const localEarlier=addTask(db,ME,'2026-11-14T01:00:00+07:00');
   addTask(db,ME,'2026-11-13',{status:'done'});
   addTask(db,'someone-else@example.test','2026-11-12');
   addTask(db,ME,'2026-11-13',{deleted:STAMP});
   const notionLater=addNotion(db,ME,'2026-11-13T20:00:00Z');
   const notionEarlier=addNotion(db,ME,'2026-11-14T01:00:00+07:00');
   addNotion(db,ME,'2026-11-12',{status:'closed'});
   addNotion(db,'someone-else@example.test','2026-11-12');
   const ctx=await chatContext(db,ME,new Date('2026-11-13T03:00:00Z'));
   assert.deepEqual(ctx.open_tasks.map(x=>x.title),[localEarlier,localLater]);
   assert.deepEqual(ctx.notion_tasks.map(x=>x.title),[notionEarlier,notionLater]);
   assert.deepEqual(ctx.spending_this_month_by_category_thb,[]);
   assert.equal(ctx.timezone,'Asia/Bangkok');
 }finally{db.raw.close();}
});
