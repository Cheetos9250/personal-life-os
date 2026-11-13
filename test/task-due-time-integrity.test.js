import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../src/core/normalize.js';
import { handleApi } from '../src/worker.js';
import { makeD1 } from './d1shim.js';

const ME='synthetic-due-capture@example.test',NOW='2026-11-13T10:00:00+07:00';
const make=(due_phrase)=>normalize({items:[{
 type:'task',confidence:0.99,evidence_span:'ส่งงานตามกำหนด',
 data:{title:'Synthetic accounting task',due_phrase}
}]},{client_time:NOW}).items[0];

test('Date-only deadlines still explicitly default to end of Bangkok day',()=>{
 const due=make('พรุ่งนี้');
 assert.equal(due.data.due,'2026-11-14T23:59:00+07:00');
 assert.ok(!due.missing_fields.includes('due'));
 const stated=make('พรุ่งนี้ 09:30');
 assert.equal(stated.data.due,'2026-11-14T09:30:00+07:00');
 assert.ok(!stated.missing_fields.includes('due'));
});

test('Explicit invalid task-deadline times require clarification instead of fabricated 23:59',()=>{
 for(const phrase of ['พรุ่งนี้ 25:00','พรุ่งนี้บ่าย12โมง','พรุ่งนี้9ทุ่ม','พรุ่งนี้ ตี25','พรุ่งนี้ 23:60','พรุ่งนี้เวลาเก้าโมง']){
  const item=make(phrase);
  assert.equal(item.data.due,undefined,phrase);
  assert.ok(item.missing_fields.includes('due'),phrase);
 }
});

test('Invalid explicit deadline capture is retained in Inbox; no task is saved',async()=>{
 const db=makeD1();
 try{
  const url=new URL('http://localhost/api/captures');
  const raw='ส่งงานพรุ่งนี้บ่าย12โมง';
  const req=new Request(url,{method:'POST',headers:{'content-type':'application/json','x-requested-with':'plos'},body:JSON.stringify({
   text:raw,client_time:NOW,idempotency_key:'invalid-task-due-001'
  })});
  const res=await handleApi(req,{DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME,EXTRACT_MODE:'rules'},url,{
   extract:async()=>normalize({items:[{
     type:'task',confidence:0.99,evidence_span:raw,
     data:{title:'Synthetic accounting task',due_phrase:'พรุ่งนี้บ่าย12โมง'}
   }]},{client_time:NOW})
  });
  assert.equal(res.status,200);
  const result=await res.json();
  assert.ok(!result.items.some(x=>x.status==='saved'));
  assert.ok(result.items[0].missing_fields.includes('due'));
  assert.ok(result.items[0].pending_id);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM tasks').get().n,0);
  assert.equal(db.raw.prepare('SELECT text FROM captures').get().text,raw);
  const confirmUrl=new URL('http://localhost/api/inbox/'+result.items[0].pending_id);
  const confirm=await handleApi(new Request(confirmUrl,{method:'POST',headers:{
    'content-type':'application/json','x-requested-with':'plos'},body:JSON.stringify({action:'confirm'})}),
    {DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME,EXTRACT_MODE:'rules'},confirmUrl);
  assert.equal(confirm.status,422);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM tasks').get().n,0);
 }finally{db.raw.close();}
});
