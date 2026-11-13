import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../src/core/normalize.js';
import { handleApi } from '../src/worker.js';
import { makeD1 } from './d1shim.js';

const ME='synthetic-invalid-time@example.test';
const NOW='2026-11-13T10:00:00+07:00';
const create=(time_phrase,time_hint)=>normalize({items:[{
 type:'event',confidence:0.99,evidence_span:'วันนี้มีประชุมตามเวลาที่ระบุ',
 data:{title:'Synthetic meeting',date_phrase:'วันนี้',time_phrase,time_hint}
}]},{client_time:NOW}).items[0];

test('Explicit invalid time phrase cannot be overwritten by model-supplied valid hint',()=>{
 for(const phrase of ['บ่าย12โมง','9ทุ่ม','ตี25','เวลายังไม่แน่ใจ',123]){
  const item=create(phrase,'09:00');
  assert.equal(item.data.start,undefined,JSON.stringify(phrase));
  assert.ok(item.missing_fields.includes('start'),JSON.stringify(phrase));
  assert.ok(!item.inferred_fields.includes('start'),JSON.stringify(phrase));
 }
});

test('Only absent time phrase permits bounded proposed hint; valid explicit time wins',()=>{
 const noPhrase=create(null,'09:15');
 assert.equal(noPhrase.data.start,'2026-11-13T09:15:00+07:00');
 assert.ok(noPhrase.inferred_fields.includes('start'));
 const explicit=create('บ่าย3โมง','09:15');
 assert.equal(explicit.data.start,'2026-11-13T15:00:00+07:00');
 assert.ok(!explicit.inferred_fields.includes('start'));
 for(const bad of ['25:00','12:60','-1:00','garbage','9:00',123]){
  const item=create(null,bad);
  assert.equal(item.data.start,undefined,String(bad));
  assert.ok(item.missing_fields.includes('start'));
 }
});

test('Invalid explicit time in a capture stays in Inbox and never inserts an event',async()=>{
 const db=makeD1();
 try{
  const url=new URL('http://localhost/api/captures');
  const req=new Request(url,{method:'POST',headers:{'content-type':'application/json','x-requested-with':'plos'},
    body:JSON.stringify({text:'วันนี้มีประชุมตอนบ่าย12โมง',client_time:NOW,idempotency_key:'invalid-time-capture-001'})});
  const response=await handleApi(req,{DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME,EXTRACT_MODE:'rules'},url,{
    extract:async()=>normalize({items:[{
      type:'event',confidence:0.99,evidence_span:'วันนี้มีประชุมตอนบ่าย12โมง',
      data:{title:'Synthetic meeting',date_phrase:'วันนี้',time_phrase:'บ่าย12โมง',time_hint:'09:00'}
    }]},{client_time:NOW})
  });
  assert.equal(response.status,200);
  const result=await response.json();
  assert.ok(!result.items.some(x=>x.status==='saved'));
  assert.ok(result.items[0].missing_fields.includes('start'));
  assert.ok(result.items[0].pending_id);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM events').get().n,0);
  assert.equal(db.raw.prepare('SELECT text FROM captures').get().text,'วันนี้มีประชุมตอนบ่าย12โมง');
  const confirmURL=new URL('http://localhost/api/inbox/'+result.items[0].pending_id);
  const confirmation=await handleApi(new Request(confirmURL,{method:'POST',headers:{
    'content-type':'application/json','x-requested-with':'plos'},body:JSON.stringify({action:'confirm'})}),
    {DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME,EXTRACT_MODE:'rules'},confirmURL);
  assert.equal(confirmation.status,422);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM events').get().n,0);
 }finally{db.raw.close();}
});
