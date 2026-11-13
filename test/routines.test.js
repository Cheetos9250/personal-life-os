import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRoutinesApi } from '../src/routines.js';
import { handleApi } from '../src/worker.js';
import { normalize } from '../src/core/normalize.js';
import { makeD1 } from './d1shim.js';
const ME='routines@example.com',OTHER='other@example.com';
const NOW=new Date('2026-11-13T03:00:00Z');
const plan=(extra={})=>({activity:'อ่านบัญชี',category:'study',status:'planned',entry_date:'2026-11-13',confirm:true,idempotency_key:crypto.randomUUID(),...extra});
async function call(db,method,path,body,email=ME,options={}){
  const url=new URL(path,'http://localhost');
  const response=await handleRoutinesApi(db,email,method,url.pathname.split('/').filter(Boolean),body,url,{now:NOW,...options});
  return {status:response.status,body:await response.json()};
}
async function workerCall(db,method,path,body,extra={}){
  const url=new URL(path,'http://localhost');
  const response=await handleApi(new Request(url,{method,headers:{'content-type':'application/json','x-requested-with':'plos'},...(body?{body:JSON.stringify(body)}:{})}),
    {DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME,EXTRACT_MODE:'rules',...extra},url);
  return {status:response.status,headers:response.headers,body:await response.json()};
}
const count=(db,table)=>db.raw.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;

test('Routine plans never count as completed; explicit completion retains original plan date and actual time',async()=>{
  const db=makeD1();try{
    const created=await call(db,'POST','/api/routines',plan());
    assert.equal(created.status,201);assert.equal(created.body.entry.status,'planned');assert.equal(created.body.entry.occurred_at,null);
    let day=await call(db,'GET','/api/routines?date=2026-11-13');assert.deepEqual(day.body.counts,{planned:1,done:0});
    const nextDay=await call(db,'GET','/api/routines?date=2026-11-14');assert.equal(nextDay.body.entries.length,0);
    const id=created.body.entry.id;
    assert.equal(db.raw.prepare('SELECT status FROM routine_entries WHERE id=?').get(id).status,'planned');
    const complete=await call(db,'POST',`/api/routines/${id}/complete`,{confirm:true,expected_version:1,occurred_at:'2026-11-13T09:30:00+07:00'});
    assert.equal(complete.status,200);assert.equal(complete.body.entry.version,2);
    day=await call(db,'GET','/api/routines?date=2026-11-13');assert.deepEqual(day.body.counts,{planned:0,done:1});
    const reopened=await call(db,'POST',`/api/routines/${id}/reopen`,{confirm:true,expected_version:2});
    assert.equal(reopened.body.entry.status,'planned');assert.equal(reopened.body.entry.occurred_at,null);
    assert.equal(reopened.body.entry.version,3);
    const log=db.raw.prepare("SELECT detail_json FROM activity_log WHERE action='routine_reopen'").get();
    assert.equal(JSON.parse(log.detail_json).before.occurred_at,'2026-11-13T09:30:00+07:00');
  }finally{db.raw.close();}
});

test('Routine creation requires confirmation and valid explicit status/day/completion time',async()=>{
  const db=makeD1();try{
    for(const [change,status] of [
      [{confirm:false},428],[{status:'automatic'},400],[{activity:''},400],[{notes:'x'.repeat(1001)},400],
      [{entry_date:'2026-02-31'},400],[{category:'medical'},400],[{occurred_at:'2026-11-13T09:00:00+07:00'},400],
      [{status:'done'},400],[{status:'done',occurred_at:'2026-11-14T09:00:00+07:00'},400],
      [{status:'done',occurred_at:'2026-11-13T25:00:00+07:00'},400],
      [{status:'done',occurred_at:'2026-11-12T09:00:00+07:00'},400],
    ])assert.equal((await call(db,'POST','/api/routines',plan(change))).status,status,JSON.stringify(change));
    assert.equal(count(db,'routine_entries'),0);assert.equal(count(db,'activity_log'),0);
    const done=await call(db,'POST','/api/routines',plan({status:'done',occurred_at:'2026-11-13T09:00:00+07:00'}));
    assert.equal(done.body.entry.status,'done');
  }finally{db.raw.close();}
});

test('Routine idempotency rejects changed payloads and tombstones without duplicate records or audit entries',async()=>{
  const db=makeD1();try{
    const body=plan(),a=await call(db,'POST','/api/routines',body),b=await call(db,'POST','/api/routines',body);
    assert.equal(a.body.entry.id,b.body.entry.id);assert.equal(b.body.result,'already_recorded');
    assert.equal(count(db,'routine_entries'),1);assert.equal(count(db,'activity_log'),1);
    assert.equal((await call(db,'POST','/api/routines',{...body,activity:'เปลี่ยนกิจกรรม'})).status,409);
    await call(db,'DELETE',`/api/routines/${a.body.entry.id}`,{confirm:true,expected_version:1});
    const retry=await call(db,'POST','/api/routines',body);assert.equal(retry.status,409);assert.equal(retry.body.error,'routine_deleted');
    assert.equal((await call(db,'GET','/api/routines?date=2026-11-13')).body.entries.length,0);
    assert.equal(count(db,'routine_entries'),1);assert.equal(count(db,'activity_log'),2);
  }finally{db.raw.close();}
});

test('Routine mutations enforce owner scope, CSRF/auth and version checks',async()=>{
  const db=makeD1();try{
    const row=(await call(db,'POST','/api/routines',plan())).body.entry;
    assert.equal((await call(db,'POST',`/api/routines/${row.id}/complete`,{confirm:true,expected_version:1,occurred_at:'2026-11-13T09:00:00+07:00'},OTHER)).status,404);
    assert.deepEqual((await call(db,'GET','/api/routines?date=2026-11-13',null,OTHER)).body.entries,[]);
    assert.equal((await call(db,'DELETE',`/api/routines/${row.id}`,{confirm:true,expected_version:8})).status,409);
    assert.equal((await call(db,'DELETE',`/api/routines/${row.id}`,{expected_version:1})).status,428);
    const url=new URL('http://localhost/api/routines');
    let response=await handleApi(new Request(url,{method:'POST',body:'{}'}),{DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME},url);
    assert.equal(response.status,403);
    response=await handleApi(new Request(url),{DB:db,APP_PASSPHRASE:'synthetic-routine-passphrase-1234'},url);
    assert.equal(response.status,401);
    assert.equal((await workerCall(db,'GET','/api/routines?date=2026-11-13')).headers.get('cache-control'),'no-store');
    assert.equal(db.raw.prepare('SELECT status FROM routine_entries').get().status,'planned');
  }finally{db.raw.close();}
});

test('Concurrent routine completion cannot duplicate success or audit a rejected operation',async()=>{
  const db=makeD1();try{
    const row=(await call(db,'POST','/api/routines',plan())).body.entry;
    const request={confirm:true,expected_version:1,occurred_at:'2026-11-13T09:00:00+07:00'};
    const results=await Promise.all([call(db,'POST',`/api/routines/${row.id}/complete`,request),call(db,'POST',`/api/routines/${row.id}/complete`,request)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='routine_complete'").get().n,1);
    assert.equal(db.raw.prepare('SELECT version FROM routine_entries').get().version,2);
  }finally{db.raw.close();}
});

test('Routine insert and audit are atomic when the audit write fails',async()=>{
  const db=makeD1({failOn:/INSERT INTO activity_log/});try{
    await assert.rejects(call(db,'POST','/api/routines',plan()),/simulated outage/);
    assert.equal(count(db,'routine_entries'),0);assert.equal(count(db,'activity_log'),0);
  }finally{db.raw.close();}
});

test('Routine source captures and JSON exports remain owner scoped; capture notes are not auto-completed',async()=>{
  const db=makeD1();try{
    db.raw.prepare("INSERT INTO captures(id,idempotency_key,user_email,source,text,created_at) VALUES ('cap-owned','owned-key',?,'quick_capture','note',?)").run(ME,NOW.toISOString());
    assert.equal((await call(db,'POST','/api/routines',plan({source_capture_id:'cap-owned'}),OTHER)).status,404);
    const row=await call(db,'POST','/api/routines',plan({source_capture_id:'cap-owned'}));assert.equal(row.status,201);
    await call(db,'POST','/api/routines',plan(),OTHER);
    const exported=await workerCall(db,'GET','/api/export');
    assert.equal(exported.body.routine_entries.length,1);assert.equal(exported.body.routine_entries[0].user_email,ME);
    const request={text:'แปรงฟันแล้ว',client_time:NOW.toISOString(),idempotency_key:'capture-routine-note'};
    const url=new URL('http://localhost/api/captures');
    await handleApi(new Request(url,{method:'POST',headers:{'content-type':'application/json','x-requested-with':'plos'},body:JSON.stringify(request)}),
      {DB:db,AUTH_MODE:'dev',DEV_EMAIL:ME,EXTRACT_MODE:'rules'},url,{extract:async()=>normalize({items:[{type:'routine_log',confidence:0.99,evidence_span:request.text,data:{text:request.text}}]},request)});
    assert.equal(count(db,'routine_entries'),2);assert.equal(count(db,'ideas'),1);
  }finally{db.raw.close();}
});

test('Routine day views use actual Bangkok completion day and bound long lists',async()=>{
  const db=makeD1();try{
    const row=(await call(db,'POST','/api/routines',plan({entry_date:'2026-11-12'}))).body.entry;
    await call(db,'POST',`/api/routines/${row.id}/complete`,{confirm:true,expected_version:1,occurred_at:'2026-11-13T00:01:00+07:00'});
    assert.equal((await call(db,'GET','/api/routines?date=2026-11-12')).body.entries.length,0);
    assert.equal((await call(db,'GET','/api/routines?date=2026-11-13')).body.entries[0].entry_date,'2026-11-12');
    for(let i=0;i<101;i++)await call(db,'POST','/api/routines',plan());
    const day=await call(db,'GET','/api/routines');assert.equal(day.body.date,'2026-11-13');
    assert.equal(day.body.entries.length,100);assert.equal(day.body.has_more,true);
    assert.equal((await call(db,'GET','/api/routines?date=2026-13-01')).status,400);
  }finally{db.raw.close();}
});


test('Concurrent identical routine creations have one row and one audit record',async()=>{
  const db=makeD1();try{
    const body=plan();const results=await Promise.all([call(db,'POST','/api/routines',body),call(db,'POST','/api/routines',body)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
    assert.equal(results[0].body.entry.id,results[1].body.entry.id);
    assert.equal(count(db,'routine_entries'),1);assert.equal(count(db,'activity_log'),1);
  }finally{db.raw.close();}
});

test('A failed mutation audit rolls the routine status and version back',async()=>{
  let fail=false;
  const db=makeD1({failOn:{test:sql=>fail&&/INSERT INTO activity_log/.test(sql)}});try{
    const row=(await call(db,'POST','/api/routines',plan())).body.entry;fail=true;
    await assert.rejects(call(db,'POST',`/api/routines/${row.id}/complete`,{confirm:true,expected_version:1,occurred_at:'2026-11-13T09:00:00+07:00'}),/simulated outage/);
    const stored=db.raw.prepare('SELECT status,version,occurred_at FROM routine_entries').get();
    assert.deepEqual({...stored},{status:'planned',version:1,occurred_at:null});
    assert.equal(count(db,'activity_log'),1);
  }finally{db.raw.close();}
});
