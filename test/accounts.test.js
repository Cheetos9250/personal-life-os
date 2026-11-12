import {test} from "node:test";
import assert from "node:assert/strict";
import {makeD1} from "./d1shim.js";
import {handleApi} from "../src/worker.js";
import {parseBalanceSatang} from "../src/accounts.js";

const ME="balances@example.com";
const env=(db,email=ME)=>({DB:db,AUTH_MODE:"dev",DEV_EMAIL:email,EXTRACT_MODE:"rules"});
const key=()=>crypto.randomUUID();
async function call(e,method,path,body,extraHeaders={}) {
  const url=new URL("http://localhost"+path);
  const request=new Request(url,{
    method,
    headers:{"content-type":"application/json",...(method!=="GET"?{"x-requested-with":"plos"}:{}),...extraHeaders},
    body:body===undefined?undefined:JSON.stringify(body),
  });
  const result=await handleApi(request,e,url);
  return {status:result.status,data:await result.json()};
}
const create=(e,name,kind="bank")=>call(e,"POST","/api/accounts",{name,kind});
const put=(e,accountId,amount,idempotency_key=key(),confirm=true)=>
  call(e,"POST","/api/accounts/"+accountId+"/snapshots",{amount_thb:amount,idempotency_key,confirm});

test("Accounts: create three account types, list scoped active accounts, no invented bank balance",async()=>{
  const db=makeD1(),e=env(db);
  for(const [name,kind] of [["เงินสด","cash"],["ออมทรัพย์","bank"],["Wallet","ewallet"]]) {
    const a=await create(e,name,kind);
    assert.equal(a.status,201);
    assert.equal(a.data.kind,kind);
    assert.equal(a.data.currency,"THB");
  }
  const all=await call(e,"GET","/api/accounts");
  assert.equal(all.status,200);
  assert.equal(all.data.account_count,3);
  assert.equal(all.data.known_account_count,0);
  assert.equal(all.data.known_total_thb,0);
  assert.ok(all.data.accounts.every(x=>x.balance_thb===null && !x.has_snapshot));
  assert.equal((await create(e,"Wallet")).status,409);
  assert.equal((await create(e,"")).status,400);
  assert.equal((await create(e,"USD account","invalid")).status,400);
  assert.equal((await call(e,"POST","/api/accounts",{name:"USD account",kind:"bank",currency:"USD"})).status,400);
});

test("Money: exact integer satang conversion, zero valid, negatives/float/NaN rejected",()=>{
  for(const [input,value] of [["0",0],["0.00",0],["0.05",5],["749.11",74911],["100",10000],["99999999.99",9999999999]])assert.equal(parseBalanceSatang(input),value);
  for(const input of ["-1","1.234","001","1e4","NaN","Infinity","100000000","1,000",null,{},1.005])assert.equal(parseBalanceSatang(input),null,String(input));
});

test("Snapshot: requires explicit confirm, records history & latest without changing income/expenses",async()=>{
  const db=makeD1(),e=env(db);
  const a=(await create(e,"ออมทรัพย์")).data;
  assert.equal((await put(e,a.id,"749.11",key(),false)).status,428);
  assert.equal((await put(e,a.id,"-1")).status,400);
  assert.equal((await put(e,a.id,"749.11","bad")).status,400);
  const initial=(await call(e,"GET","/api/transactions")).data;
  const first=await put(e,a.id,"749.11");
  assert.equal(first.status,201);
  assert.equal(first.data.balance_thb,749.11);
  assert.match(first.data.observed_at,/^\d{4}-\d\d-\d\dT/);
  const second=await put(e,a.id,"0");
  assert.equal(second.status,201);
  const list=await call(e,"GET","/api/accounts");
  assert.equal(list.data.accounts.length,1);
  assert.equal(list.data.accounts[0].balance_thb,0);
  assert.equal(list.data.known_total_thb,0);
  assert.equal(list.data.known_account_count,1);
  const history=await call(e,"GET","/api/accounts/"+a.id+"/snapshots");
  assert.equal(history.data.snapshots.length,2);
  assert.deepEqual(new Set(history.data.snapshots.map(s=>s.balance_satang)),new Set([0,74911]));
  assert.equal((await call(e,"GET","/api/transactions")).data.income_thb,initial.income_thb);
  assert.equal((await call(e,"GET","/api/transactions")).data.expense_thb,initial.expense_thb);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n,0);
});

test("Snapshot: stable idempotency prevents duplicated writes and conflicting requests",async()=>{
  const db=makeD1(),e=env(db),a=(await create(e,"wallet","ewallet")).data;
  const idem="unique-balance-key-2026";
  const first=await put(e,a.id,"749.11",idem);
  const again=await put(e,a.id,"749.11",idem);
  assert.equal(first.status,201);
  assert.equal(again.status,200);
  assert.equal(first.data.id,again.data.id);
  assert.equal(again.data.status,"already_recorded");
  assert.equal((await put(e,a.id,"749.12",idem)).status,409);
  const other=(await create(e,"cash","cash")).data;
  assert.equal((await put(e,other.id,"749.11",idem)).status,409);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM account_balance_snapshots").get().n,1);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='balance_snapshot_saved'").get().n,1);
});

test("Corrections: owner-confirmed snapshot soft deletion restores earlier recorded balance",async()=>{
  const db=makeD1(),e=env(db),a=(await create(e,"my wallet","ewallet")).data;
  const first=await put(e,a.id,"100.25");
  const second=await put(e,a.id,"200.50");
  assert.equal((await call(e,"DELETE","/api/accounts/"+a.id+"/snapshots/"+second.data.id,{confirm:false})).status,428);
  assert.equal((await call(e,"GET","/api/accounts")).data.accounts[0].balance_thb,200.5);
  const deleted=await call(e,"DELETE","/api/accounts/"+a.id+"/snapshots/"+second.data.id,{confirm:true});
  assert.equal(deleted.status,200);
  assert.equal((await call(e,"GET","/api/accounts")).data.accounts[0].balance_thb,100.25);
  assert.equal((await call(e,"GET","/api/accounts/"+a.id+"/snapshots")).data.snapshots.length,1);
  assert.ok(db.raw.prepare("SELECT deleted_at FROM account_balance_snapshots WHERE id=?").get(second.data.id).deleted_at);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='balance_snapshot_deleted'").get().n,1);
  assert.equal((await call(e,"DELETE","/api/accounts/"+a.id+"/snapshots/"+second.data.id,{confirm:true})).status,404);
  assert.equal((await call(e,"DELETE","/api/accounts/"+a.id,{confirm:false})).status,428);
  assert.equal((await call(e,"DELETE","/api/accounts/"+a.id,{confirm:true})).status,200);
  assert.equal((await call(e,"GET","/api/accounts")).data.account_count,0);
  assert.equal((await put(e,a.id,"99")).status,404);
  const exported=(await call(e,"GET","/api/export")).data;
  assert.equal(exported.balance_accounts.length,1);
  assert.equal(exported.account_balance_snapshots.length,2);
});

test("Security: account and snapshot isolation between different signed-in identities",async()=>{
  const db=makeD1(),me=env(db),stranger=env(db,"stranger@example.com");
  const a=(await create(me,"PRIVATE CASH","cash")).data;
  const s=(await put(me,a.id,"749.11")).data;
  assert.equal((await call(stranger,"GET","/api/accounts")).data.account_count,0);
  assert.equal((await call(stranger,"GET","/api/accounts/"+a.id+"/snapshots")).status,404);
  assert.equal((await put(stranger,a.id,"100")).status,404);
  assert.equal((await call(stranger,"DELETE","/api/accounts/"+a.id,{confirm:true})).status,404);
  assert.equal((await call(stranger,"DELETE","/api/accounts/"+a.id+"/snapshots/"+s.id,{confirm:true})).status,404);
  assert.equal((await call(stranger,"GET","/api/export")).data.account_balance_snapshots.length,0);
  assert.equal((await call(me,"GET","/api/accounts")).data.accounts[0].balance_thb,749.11);
  const noCsrf=await call(me,"POST","/api/accounts",{name:"without header",kind:"cash"},{"x-requested-with":""});
  assert.equal(noCsrf.status,403);
});

test("Balance capture: no account is guessed, no snapshot or income auto-written",async()=>{
  const db=makeD1(),e=env(db);
  const a=(await create(e,"my real cash","cash")).data;
  const response=await call(e,"POST","/api/captures",{text:"เงินคงเหลือ 749.11 บาท",idempotency_key:"balance-capture-unique1",client_time:new Date().toISOString()});
  assert.equal(response.status,200);
  assert.equal(response.data.items[0].type,"balance_snapshot");
  assert.equal(response.data.items[0].status,"not_recorded");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM account_balance_snapshots").get().n,0);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n,0);
  assert.equal((await call(e,"GET","/api/accounts")).data.accounts[0].id,a.id);
});

test("Atomicity: failed D1 snapshot insert does not claim success or write audit entry",async()=>{
  const db=makeD1({failOn:/INSERT INTO account_balance_snapshots/}),e=env(db),a=(await create(e,"cash","cash")).data;
  await assert.rejects(()=>put(e,a.id,"10","failure-idempotency-11"),/D1_ERROR/);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM account_balance_snapshots").get().n,0);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='balance_snapshot_saved'").get().n,0);
});

test("Tombstone idempotency: deleted snapshot cannot be reported as an active saved balance",async()=>{
  const db=makeD1(),e=env(db);
  const a=(await create(e,"cash","cash")).data;
  const original=await put(e,a.id,"100.25","deleted-key-unique1");
  assert.equal(original.status,201);
  await call(e,"DELETE","/api/accounts/"+a.id+"/snapshots/"+original.data.id,{confirm:true});
  const replay=await put(e,a.id,"100.25","deleted-key-unique1");
  assert.equal(replay.status,409);
  assert.equal(replay.data.error,"snapshot_deleted");
  assert.equal((await call(e,"GET","/api/accounts")).data.accounts[0].has_snapshot,false);
  assert.equal((await put(e,a.id,"100.25","replacement-key-unique2")).status,201);
});
