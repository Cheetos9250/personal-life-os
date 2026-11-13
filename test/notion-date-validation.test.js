import test from 'node:test';
import assert from 'node:assert/strict';
import { toBkkDue, mapPage, syncNotionTasks } from '../src/notion.js';
import { makeD1 } from './d1shim.js';

const ME='synthetic-due@example.test';
const env=db=>({DB:db,NOTION_READ_TOKEN:'fixture',NOTION_TASK_DATA_SOURCE:'fixture'});
const date=d=>({date:{start:d}});
const page=(id,d)=>({
 id,properties:{
  Name:{type:'title',title:[{plain_text:id}]},
  Date:date(d),
 }
});
const response=items=>async()=>Response.json({results:items,has_more:false,next_cursor:null});

test('Notion date conversion validates the real calendar and normalizes UTC to Bangkok',()=>{
 assert.equal(toBkkDue(date('2028-02-29')),'2028-02-29T23:59:00+07:00');
 assert.equal(toBkkDue(date('2026-11-13T18:30:00Z')),'2026-11-14T01:30:00+07:00');
 assert.equal(toBkkDue(date('2026-11-13T09:15:00+07:00')),'2026-11-13T09:15:00+07:00');
 assert.equal(toBkkDue({date:null}),null);
 assert.equal(toBkkDue(null),null);
 for(const due of ['2026-02-31','2026-13-01','2026-02-31T09:00:00Z','2026-11-13Tinvalid','invalid',123]){
  assert.equal(toBkkDue(date(due)),null,String(due));
  assert.throws(()=>mapPage(page('malformed',due)),/notion_invalid_page/);
 }
 assert.equal(mapPage({id:'undated',properties:{}}).due,null);
});

test('Invalid Notion deadline aborts snapshot without rewriting or closing cached tasks',async()=>{
 const db=makeD1();
 try{
  const valid=page('source-1','2028-02-29');
  const first=await syncNotionTasks(env(db),ME,response([valid]));
  assert.equal(first.ok,true,JSON.stringify(first));
  // node:sqlite returns null-prototype row objects; compare plain JSON shape.
  const snapshot=()=>db.raw.prepare('SELECT source_id,due,status FROM external_tasks WHERE user_email=?').all(ME).map(row=>({...row}));
  const before=snapshot();
  assert.deepEqual(before,[{source_id:'source-1',due:'2028-02-29T23:59:00+07:00',status:'open'}]);
  const failed=await syncNotionTasks(env(db),ME,response([page('source-1','2026-02-31')]));
  assert.equal(failed.ok,false);
  assert.equal(failed.error,'notion_invalid_page');
  assert.deepEqual(snapshot(),before);
 }finally{db.raw.close();}
});
