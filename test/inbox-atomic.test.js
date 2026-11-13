import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi } from '../src/worker.js';
import { makeD1 } from './d1shim.js';

const ME='inbox-atomic@example.test',OTHER='other-inbox@example.test';
let counter=0;
const ENV=(db,email=ME)=>({DB:db,AUTH_MODE:'dev',DEV_EMAIL:email,EXTRACT_MODE:'rules'});
async function call(db,email,method,path,data,more={}) {
 const url=new URL(path,'http://localhost');
 const response=await handleApi(new Request(url,{method,headers:{
  'x-requested-with':'plos','content-type':'application/json'},
  ...(data?{body:JSON.stringify(data)}:{})}),{...ENV(db,email),...more},url);
 return {status:response.status,body:await response.json()};
}
function seedPending(db,{owner=ME,type='task',status='needs_confirmation',data,missing=[]}={}){
 const i=++counter,id='pend_fixture_'+i,cap='cap_fixture_'+i;
 const payload=data??{title:'Synthetic accounting task',due:'2026-11-14',priority:'medium'};
 const stamp='2026-11-13T03:00:00Z';
 db.raw.prepare(`INSERT INTO captures(id,user_email,idempotency_key,text,created_at)
 VALUES (?,?,?,?,?)`).run(cap,owner,'key-fixture-'+i,'synthetic capture',stamp);
 db.raw.prepare(`INSERT INTO capture_items(id,user_email,capture_id,item_index,type,status,reasons,
 proposed_json,missing_json,created_at,updated_at)
 VALUES (?,?,?,0,? ,?,'[]',?,?,?,?)`)
 .run(id,owner,cap,type,status,JSON.stringify({data:payload,inferred_fields:[]}),
  JSON.stringify(missing),stamp,stamp);
 return id;
}
const query=(db,sql,...args)=>db.raw.prepare(sql).get(...args);

test('Simultaneous Inbox confirms generate exactly one task and two audit entries',async()=>{
 const db=makeD1();
 try{
  const id=seedPending(db);
  const results=await Promise.all(Array.from({length:5},()=>call(db,ME,'POST','/api/inbox/'+id,{action:'confirm'})));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409,409,409,409]);
  const winner=results.find(x=>x.status===200);
  assert.ok(winner.body.record_id.startsWith('tsk_'));
  assert.equal(query(db,'SELECT COUNT(*) n FROM tasks').n,1);
  assert.deepEqual({...query(db,'SELECT record_id,status FROM capture_items WHERE id=?',id)},
   {record_id:winner.body.record_id,status:'confirmed'});
  assert.deepEqual(db.raw.prepare("SELECT action FROM activity_log ORDER BY action").all().map(x=>x.action),
   ['confirm_pending','create']);
  assert.equal((await call(db,ME,'POST','/api/inbox/'+id,{action:'confirm'})).status,409);
 }finally{db.raw.close();}
});

test('Parallel financial confirmations do not multiply the amount or audit records',async()=>{
 const db=makeD1();
 try{
  const id=seedPending(db,{type:'transaction',data:{
   direction:'expense',amount:129.50,category:'Food',
   occurred_at:'2026-11-13',description:'Synthetic expense'
  }});
  const result=await Promise.all(Array.from({length:6},()=>call(db,ME,'POST','/api/inbox/'+id,{action:'confirm'})));
  assert.deepEqual(result.map(x=>x.status).sort(),[200,409,409,409,409,409]);
  assert.equal(query(db,'SELECT COUNT(*) n FROM transactions').n,1);
  assert.equal(query(db,'SELECT SUM(amount_satang) n FROM transactions').n,12950);
  assert.deepEqual(db.raw.prepare("SELECT action FROM activity_log ORDER BY action").all().map(x=>x.action),[
   'confirm_pending','create'
  ]);
  assert.equal(query(db,'SELECT status FROM capture_items WHERE id=?',id).status,'confirmed');
 }finally{db.raw.close();}
});

test('Concurrent confirm vs discard has exactly one winning terminal outcome',async()=>{
 const db=makeD1();
 try{
  const id=seedPending(db);
  const results=await Promise.all([
   call(db,ME,'POST','/api/inbox/'+id,{action:'confirm'}),
   call(db,ME,'POST','/api/inbox/'+id,{action:'discard'}),
  ]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const state=query(db,'SELECT status,record_id FROM capture_items WHERE id=?',id);
  const count=query(db,'SELECT COUNT(*) n FROM tasks').n;
  const audits=query(db,'SELECT COUNT(*) n FROM activity_log').n;
  if(state.status==='confirmed'){
    assert.equal(count,1);
    assert.equal(audits,2);
    assert.equal(results[0].status,200);
    assert.equal(results[1].status,409);
    assert.equal(state.record_id,results[0].body.record_id);
  }else{
    assert.equal(state.status,'discarded');
    assert.equal(count,0);
    assert.equal(audits,1);
    assert.equal(results[0].status,409);
    assert.equal(results[1].status,200);
  }
 }finally{db.raw.close();}
});

test('Confirm against stale discard cannot write a record and discard against confirm cannot erase it',async()=>{
 const db=makeD1();
 try{
  const d=seedPending(db);
  const discard=await call(db,ME,'POST','/api/inbox/'+d,{action:'discard'});
  assert.equal(discard.status,200);
  assert.equal((await call(db,ME,'POST','/api/inbox/'+d,{action:'confirm'})).status,409);
  const c=seedPending(db);
  const confirmed=await call(db,ME,'POST','/api/inbox/'+c,{action:'confirm'});
  assert.equal(confirmed.status,200);
  assert.equal((await call(db,ME,'POST','/api/inbox/'+c,{action:'discard'})).status,409);
  assert.equal(query(db,'SELECT status FROM capture_items WHERE id=?',c).status,'confirmed');
  assert.equal(query(db,'SELECT COUNT(*) n FROM tasks').n,1);
 }finally{db.raw.close();}
});

test('Failed audit statement rolls back record insertion and pending claim atomically',async()=>{
 const db=makeD1({failOn:/INSERT INTO activity_log/});
 try{
  const id=seedPending(db);
  await assert.rejects(call(db,ME,'POST','/api/inbox/'+id,{action:'confirm'}),/simulated outage/);
  assert.equal(query(db,'SELECT status FROM capture_items WHERE id=?',id).status,'needs_confirmation');
  assert.equal(query(db,'SELECT COUNT(*) n FROM tasks').n,0);
  assert.equal(query(db,'SELECT COUNT(*) n FROM activity_log').n,0);
 }finally{db.raw.close();}
});

test('Discard audit outage rolls back pending status; retry is still possible',async()=>{
 const db=makeD1({failOn:{test:sql=>/INSERT INTO activity_log/.test(sql)}});
 try{
  const id=seedPending(db,{type:'transaction',data:{
    direction:'expense',amount:17.50,category:'Food',occurred_at:'2026-11-13'
  }});
  await assert.rejects(call(db,ME,'POST','/api/inbox/'+id,{action:'discard'}),/simulated outage/);
  assert.equal(query(db,'SELECT status FROM capture_items WHERE id=?',id).status,'needs_confirmation');
  assert.equal(query(db,'SELECT COUNT(*) n FROM activity_log').n,0);
  assert.equal(query(db,'SELECT COUNT(*) n FROM transactions').n,0);
 }finally{db.raw.close();}
});

test('Concurrent Discard claims produce one terminal state and only one audit log',async()=>{
 const db=makeD1();
 try{
  const id=seedPending(db,{type:'transaction',data:{
    direction:'expense',amount:47.50,category:'Food',occurred_at:'2026-11-13'
  }});
  const results=await Promise.all(Array.from({length:7},()=>
    call(db,ME,'POST','/api/inbox/'+id,{action:'discard'})));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409,409,409,409,409,409]);
  assert.equal(query(db,'SELECT status FROM capture_items WHERE id=?',id).status,'discarded');
  assert.equal(query(db,'SELECT COUNT(*) n FROM transactions').n,0);
  assert.equal(query(db,'SELECT COUNT(*) n FROM activity_log').n,1);
  const record=query(db,'SELECT action,user_email,entity_id FROM activity_log');
  assert.deepEqual({...record},{action:'discard_pending',user_email:ME,entity_id:id});
 }finally{db.raw.close();}
});

test('Unauthorized owner cannot discard or audit another owner pending item',async()=>{
 const db=makeD1();
 try{
  const id=seedPending(db,{owner:ME});
  const forbidden=await call(db,OTHER,'POST','/api/inbox/'+id,{action:'discard'});
  assert.equal(forbidden.status,404);
  assert.equal(query(db,'SELECT status FROM capture_items WHERE id=?',id).status,'needs_confirmation');
  assert.equal(query(db,'SELECT COUNT(*) n FROM activity_log').n,0);
 }finally{db.raw.close();}
});

test('Inbox confirmed financial record, event and idea retain correct owner, values and audit',async()=>{
 const db=makeD1();
 try{
  const cases=[
   {type:'transaction',data:{direction:'expense',amount:12.35,occurred_at:'2026-11-13',category:'Food'}},
   {type:'event',data:{title:'Study',start:'2026-11-13T11:00:00+07:00',end:'2026-11-13T12:00:00+07:00'}},
   {type:'idea',data:{text:'Synthetic idea',tags:['study']}}
  ];
  const ids=[];
  for(const c of cases){
   const id=seedPending(db,{type:c.type,data:c.data});ids.push(id);
   const response=await call(db,ME,'POST','/api/inbox/'+id,{action:'confirm'});
   assert.equal(response.status,200,JSON.stringify(c));
  }
  assert.equal(query(db,'SELECT amount_satang FROM transactions').amount_satang,1235);
  assert.equal(query(db,'SELECT title FROM events').title,'Study');
  assert.equal(query(db,'SELECT text FROM ideas').text,'Synthetic idea');
  for(const table of ['transactions','events','ideas'])
   assert.equal(query(db,`SELECT user_email FROM ${table}`).user_email,ME);
  assert.equal(query(db,'SELECT COUNT(*) n FROM activity_log').n,6);
  assert.equal(query(db,"SELECT COUNT(*) n FROM capture_items WHERE status='confirmed'").n,3);
 }finally{db.raw.close();}
});

test('Unauthorized owners and unauthorized pending cannot confirm or discard another user record',async()=>{
 const db=makeD1();
 try{
  const id=seedPending(db);
  assert.equal((await call(db,OTHER,'POST','/api/inbox/'+id,{action:'confirm'})).status,404);
  assert.equal((await call(db,OTHER,'POST','/api/inbox/'+id,{action:'discard'})).status,404);
  const denied=seedPending(db,{status:'unauthorized'});
  assert.equal((await call(db,ME,'POST','/api/inbox/'+denied,{action:'confirm'})).status,403);
  const approval=seedPending(db,{status:'needs_approval'});
  const forbidden=await call(db,ME,'POST','/api/inbox/'+approval,{action:'confirm'});
  assert.equal(forbidden.status,403);
  assert.equal(forbidden.body.error,'approval_not_supported');
  assert.equal(query(db,'SELECT status FROM capture_items WHERE id=?',approval).status,'needs_approval');
  assert.equal(query(db,'SELECT COUNT(*) n FROM tasks').n,0);
  assert.equal(query(db,'SELECT COUNT(*) n FROM activity_log').n,0);
  assert.equal((await call(db,ME,'POST','/api/inbox/'+approval,{action:'discard'})).status,200);
  assert.equal(query(db,'SELECT status FROM capture_items WHERE id=?',approval).status,'discarded');
  assert.equal(query(db,'SELECT COUNT(*) n FROM tasks').n,0);
 }finally{db.raw.close();}
});
