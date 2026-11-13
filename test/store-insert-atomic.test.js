import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../src/worker.js';
import { makeD1 } from './d1shim.js';

const EMAIL='atomic-create@example.test';
const env=DB=>({DB,AUTH_MODE:'dev',DEV_EMAIL:EMAIL,EXTRACT_MODE:'rules'});
async function request(DB,method,path,body,deps={}){
 const url=new URL(path,'http://localhost');
 return handleApi(new Request(url,{method,headers:{
  'x-requested-with':'plos','content-type':'application/json'},
  ...(body?{body:JSON.stringify(body)}:{})}),env(DB),url,deps);
}

test('Manual task creation rolls back if its audit insert fails',async()=>{
 const db=makeD1({failOn:/INSERT INTO activity_log/});
 try{
  await assert.rejects(request(db,'POST','/api/tasks',{title:'Synthetic accounting task'}),/simulated outage/);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM tasks').get().n,0);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM activity_log').get().n,0);
 }finally{db.raw.close();}
});

test('Failed auto-save audit cannot leave a hidden THB transaction',async()=>{
 let failFirst=true;
 const db=makeD1({failOn:{test:sql=>{
  if(failFirst&&/INSERT INTO activity_log/.test(sql)){failFirst=false;return true;}
  return false;
 }}});
 try{
  const body={text:'กาแฟ 45.50 บาท',idempotency_key:'audit-failure-synthetic-001',
    client_time:'2026-11-13T10:00:00+07:00'};
  const response=await request(db,'POST','/api/captures',body,{
   extract:async()=>({schema_version:'cap.v1',items:[{
    type:'transaction',confidence:0.99,evidence_span:body.text,
    data:{direction:'expense',amount:45.50,occurred_at:'2026-11-13',
      category:'Food',description:'กาแฟ'}
   }]})
  });
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.items[0].status,'failed');
  assert.equal(result.items[0].reason,'db_error');
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM transactions').get().n,0,
    'Failed audit must not leave an expense that UI claims was not saved');
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM captures').get().n,1,
    'Raw message remains available for recovery');
  assert.deepEqual(db.raw.prepare("SELECT action FROM activity_log").all().map(r=>r.action),
    ['capture_processed']);
 }finally{db.raw.close();}
});

test('Successful manual inserts retain their single creation audit and owner',async()=>{
 const db=makeD1();
 try{
  const response=await request(db,'POST','/api/tasks',{title:'Synthetic study task',due:'2026-11-14'});
  assert.equal(response.status,201);
  const created=await response.json();
  const task=db.raw.prepare('SELECT id,user_email,due FROM tasks').get();
  assert.equal(task.id,created.id);
  assert.equal(task.user_email,EMAIL);
  assert.equal(task.due,'2026-11-14');
  const audit=db.raw.prepare("SELECT actor,action,entity_id FROM activity_log").get();
  assert.equal(audit.actor,'user');
  assert.equal(audit.action,'create');
  assert.equal(audit.entity_id,created.id);
 }finally{db.raw.close();}
});
