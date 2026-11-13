import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  disposableName,inspectInventory,safeDisposableTarget,
  createCloudflareApi,runDisposableDrill
} from "../scripts/d1-time-travel-rehearsal.mjs";

const U1="00000000-0000-4000-8000-000000000001";
const U2="00000000-0000-4000-8000-000000000002";
const U3="00000000-0000-4000-8000-000000000003";
const migration=readFileSync(new URL("../migrations/0009_account_balances.sql",import.meta.url),"utf8");
const names=[{name:"plos-db",uuid:U1},{name:"plos-db-staging",uuid:U2}];
const options=(api)=>({api,runId:"123456",attempt:"1",approved:true,migration,sleep:async()=>{}});

function fakeRemote({failRestore=false,failCleanup=false,initial=names,wrongCreatedIdentity=false}={}){
  const state={calls:[],created:null,deleted:false,seeded:false,wallet:null,amount:null,
    restoreCalls:0};
  async function api(method,path,body){
    state.calls.push({method,path,body});
    if(method==="GET"&&path.startsWith("?per_page=")){
      return {success:true,result:initial.concat(state.created&&!state.deleted?
        [{name:state.created.name,uuid:state.created.uuid}]:[]),result_info:{total_pages:1}};
    }
    if(method==="POST"&&path===""){
      if(state.created)throw Error("Two create calls are not allowed");
      state.created={name:body.name,uuid:wrongCreatedIdentity?U2:U3};
      return {success:true,result:{...state.created,version:"production"}};
    }
    if(!state.created)throw Error("Unknown API operation before disposable creation");
    const root="/"+state.created.uuid;
    if(method==="GET"&&path===root)
      return {success:true,result:{...state.created,version:"production"}};
    if(method==="GET"&&path===root+"/time_travel/bookmark")
      return {success:true,result:{bookmark:"00000085-0000024c-synthetic-bookmark"}};
    if(method==="POST"&&path===root+"/time_travel/restore?bookmark=00000085-0000024c-synthetic-bookmark"){
      state.restoreCalls++;
      if(failRestore)throw Error("Simulated Cloudflare restore unavailable");
      state.wallet="Synthetic cash";state.amount=74911;
      return {success:true,result:{bookmark:"synthetic-restored-bookmark",previous_bookmark:"synthetic-damaged"}};
    }
    if(method==="POST"&&path===root+"/query"){
      const sql=body.sql;
      let results=[];
      if(sql.includes("CREATE TABLE balance_accounts"))state.seeded=true;
      else if(sql.startsWith("INSERT INTO balance_accounts")){
        assert.equal(state.seeded,true);state.wallet=body.params[2];
      }else if(sql.startsWith("INSERT INTO account_balance_snapshots")){
        assert.equal(state.seeded,true);state.amount=Number(body.params[3]);
      }else if(sql.startsWith("SELECT name FROM balance_accounts")){
        if(state.wallet!==null)results=[{name:state.wallet}];
      }else if(sql.startsWith("SELECT balance_satang FROM account_balance_snapshots")){
        if(state.amount!==null)results=[{balance_satang:state.amount}];
      }else if(sql.startsWith("UPDATE balance_accounts")){
        state.wallet="SYNTHETIC-CORRUPTED";
      }else if(sql.startsWith("DELETE FROM account_balance_snapshots")){
        state.amount=null;
      }else throw Error("Unexpected SQL operation in recovery script");
      return {success:true,result:[{success:true,results}]};
    }
    if(method==="DELETE"&&path===root){
      if(failCleanup)throw Error("Simulated cleanup failed");
      state.deleted=true;
      return {success:true,result:{}};
    }
    throw Error("Unexpected D1 call "+method+" "+path);
  }
  return {api,state};
}

test("D1 drill: requires explicit opt-in before any remote operation",async()=>{
  const remote=fakeRemote();
  await assert.rejects(()=>runDisposableDrill({...options(remote.api),approved:false}),/approval/i);
  assert.equal(remote.state.calls.length,0);
});

test("D1 drill: creates only a run-specific disposable D1 and completes real-flow simulated restore and deletion",async()=>{
  const f=fakeRemote();
  const r=await runDisposableDrill(options(f.api));
  assert.equal(r.passed,true);
  assert.equal(r.restored,true);
  assert.equal(r.cleaned,true);
  assert.equal(r.name,disposableName("123456","1"));
  assert.equal(f.state.created.name,r.name);
  assert.equal(f.state.restoreCalls,1);
  assert.equal(f.state.deleted,true);
  assert.equal(f.state.wallet,"Synthetic cash");
  assert.equal(f.state.amount,74911);
  const mutators=f.state.calls.filter(x=>x.method!=="GET");
  assert.ok(mutators.every(x=>!x.path.includes(U1)&&!x.path.includes(U2)));
  assert.equal(mutators.filter(x=>x.method==="DELETE").length,1);
});

test("D1 drill: rejected pre-existing resource, full free quota, or unknown Production/Staging identity never mutates anything",async()=>{
  const cases=[
    names.concat([{name:disposableName("123456","1"),uuid:U3}]),
    names.concat(Array.from({length:8},(_,i)=>({name:"other"+i,uuid:"00000000-0000-4000-8000-"+String(i+20).padStart(12,"0")}))),
    [{name:"plos-db",uuid:U1},{name:"plos-db-staging",uuid:U1}],
  ];
  for(const initial of cases){
    const f=fakeRemote({initial});
    await assert.rejects(()=>runDisposableDrill(options(f.api)));
    assert.ok(f.state.calls.every(x=>x.method==="GET"),"Inventory errors must not create databases");
  }
});

test("D1 drill: failed Time Travel restoration still deletes disposable DB and reports failure",async()=>{
  const f=fakeRemote({failRestore:true});
  await assert.rejects(()=>runDisposableDrill(options(f.api)),/Simulated Cloudflare restore unavailable/);
  assert.equal(f.state.deleted,true);
  assert.equal(f.state.restoreCalls,1);
  assert.ok(f.state.calls.every(x=>x.method==="GET"||!x.path.includes(U1)&&!x.path.includes(U2)));
});

test("D1 drill: failed disposable cleanup never returns a success claim",async()=>{
  const f=fakeRemote({failCleanup:true});
  await assert.rejects(()=>runDisposableDrill(options(f.api)),/cleanup failed/i);
  assert.equal(f.state.deleted,false);
  assert.equal(f.state.restoreCalls,1);
});

test("D1 drill: target and name guards reject shared databases and invalid run identifiers",()=>{
  assert.throws(()=>safeDisposableTarget("plos-restore-drill-123-1",U1,U1,U2),/unsafe/);
  assert.throws(()=>safeDisposableTarget("plos-restore-drill-123-1",U2,U1,U2),/unsafe/);
  assert.throws(()=>safeDisposableTarget("plos-db",U3,U1,U2),/unsafe/);
  assert.throws(()=>disposableName("../../prod","1"),/ambiguous/);
  assert.throws(()=>disposableName("123","1/2"),/ambiguous/);
  assert.deepEqual(inspectInventory(names,disposableName("123","1")),{prodId:U1,stageId:U2});
});

test("D1 Cloudflare client: only D1 paths allowed, never leaks token into errors",async()=>{
  const calls=[],token="temporary-synthetic-testing-token-123";
  const api=createCloudflareApi({token,accountId:"a".repeat(32),fetchImpl:async(url,opts)=>{
    calls.push({url,method:opts.method,authorization:opts.headers.authorization});
    return {ok:true,status:200,json:async()=>({success:true,result:{bookmark:"safe"}})};
  }});
  const url=await api("GET",U3?"/"+U3+"/time_travel/bookmark":"");
  assert.equal(url.result.bookmark,"safe");
  await api("POST","/"+U3+"/time_travel/restore?bookmark=00000085-0000024c");
  assert.equal(calls.length,2);
  assert.ok(calls.every(x=>x.url.startsWith("https://api.cloudflare.com/client/v4/accounts/")));
  assert.ok(calls.every(x=>x.authorization==="Bearer "+token));
  await assert.rejects(()=>api("DELETE","/"+U1+"/../../token"),/untrusted/);
  await assert.rejects(()=>api("GET","https://example.com"),/untrusted/);
  assert.equal(calls.length,2);
  assert.throws(()=>createCloudflareApi({token:"",accountId:"a".repeat(32)}),/Missing/);
});

test("D1 drill: ambiguous CREATE must never delete a matching name belonging to someone else",async()=>{
  const observed=[];
  const api=async(method,path,body)=>{
    observed.push({method,path,body});
    if(method==="GET"&&path.startsWith("?per_page="))
      return {success:true,result:names,result_info:{total_pages:1}};
    if(method==="POST"&&path==="")throw Error("Synthetic CREATE timeout / conflict");
    // Any post-failure lookup, DELETE or restore would violate ownership.
    throw Error("Unexpected operation after ambiguous create: "+method+" "+path);
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),e=>{
    assert.match(e.message,/not confirmed deleted/);
    assert.match(e.cause?.message??"",/Synthetic CREATE timeout \/ conflict/);
    return true;
  });
  assert.deepEqual(observed.map(x=>x.method),["GET","POST"]);
  assert.equal(observed.some(x=>x.method==="DELETE"),false);
});

test("D1 drill: malicious CREATE response pointing at Production or Staging never causes delete",async()=>{
  for(const uuid of [U1,U2]){
    const seen=[];
    const api=async(method,path,body)=>{
      seen.push({method,path});
      if(method==="GET"&&path.startsWith("?per_page="))
        return {success:true,result:names,result_info:{total_pages:1}};
      if(method==="POST"&&path==="")
        return {success:true,result:{name:disposableName("123456","1"),uuid}};
      throw Error("Unsafe followup: "+method+" "+path);
    };
    await assert.rejects(()=>runDisposableDrill(options(api)),/not confirmed deleted/);
    assert.ok(seen.every(x=>x.method==="GET"||(x.method==="POST"&&x.path==="")));
  }
});

test("D1 drill: no deletions after partial Cloudflare resource identity mismatch",async()=>{
  const f=fakeRemote();
  const original=f.api;
  const api=async(method,path,body)=>{
    if(method==="GET"&&path==="/"+U3)
      return {success:true,result:{name:"unrelated-database",uuid:U3,version:"production"}};
    return original(method,path,body);
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),/cleanup failed/);
  assert.equal(f.state.deleted,false);
  assert.ok(f.state.calls.every(x=>x.method!=="DELETE"));
});

test("D1 drill: duplicate UUIDs and case-variant Production/Staging UUIDs fail closed",async()=>{
  const cases=[
    [{name:"plos-db",uuid:U1},{name:"plos-db-staging",uuid:U2},{name:"other-db",uuid:U1}],
    [{name:"plos-db",uuid:"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"},{name:"plos-db-staging",uuid:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}],
  ];
  for(const initial of cases){
    const remote=fakeRemote({initial});
    await assert.rejects(()=>runDisposableDrill(options(remote.api)),/distinct|duplicate/i);
    assert.ok(remote.state.calls.every(x=>x.method==="GET"),"Ambiguous D1 inventory must never mutate Cloudflare");
  }
});

test("D1 drill: simultaneous restore and cleanup failures retain original restore error as cause",async()=>{
  const f=fakeRemote({failRestore:true,failCleanup:true});
  await assert.rejects(
    ()=>runDisposableDrill(options(f.api)),
    e=>{
      assert.match(e.message,/cleanup failed/i);
      assert.match(e.cause?.message??"",/Simulated Cloudflare restore unavailable/);
      return true;
    }
  );
  assert.equal(f.state.deleted,false);
  assert.equal(f.state.restoreCalls,1);
  assert.ok(f.state.calls.every(x=>x.method==="GET"||!x.path.includes(U1)&&!x.path.includes(U2)));
});

test("D1 drill: malformed successful CREATE response is indeterminate and never deletes by guessed UUID",async()=>{
  const observed=[];
  const api=async(method,path,body)=>{
    observed.push({method,path,body});
    if(method==="GET"&&path.startsWith("?per_page="))
      return {success:true,result:names,result_info:{total_pages:1}};
    if(method==="POST"&&path==="")
      return {success:true,result:{name:body.name,uuid:null}};
    throw Error("Unexpected operation after malformed CREATE");
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),e=>{
    assert.match(e.message,/not confirmed deleted/);
    assert.match(e.cause?.message??"",/identity could not be verified/);
    return true;
  });
  assert.deepEqual(observed.map(x=>x.method),["GET","POST"]);
});

test("D1 drill: equivalent uppercase UUID in resource detail does not block verified disposable cleanup",async()=>{
  const f=fakeRemote();
  const api=async(method,path,body)=>{
    const response=await f.api(method,path,body);
    if(method==="GET"&&path==="/"+U3)
      return {...response,result:{...response.result,uuid:U3.toUpperCase()}};
    return response;
  };
  const result=await runDisposableDrill(options(api));
  assert.equal(result.cleaned,true);
  assert.equal(result.restored,true);
  assert.equal(f.state.deleted,true);
});

test("D1 Cloudflare client: rejects unsupported method/path pairs before network access",async()=>{
  const calls=[];
  const api=createCloudflareApi({
    token:"synthetic-test-token-1234567890",
    accountId:"a".repeat(32),
    fetchImpl:async(url,opts)=>{
      calls.push({url,method:opts.method});
      return {ok:true,status:200,json:async()=>({success:true,result:{}})};
    }
  });
  for(const [method,path] of [
    ["DELETE",""],["DELETE","?per_page=100&page=1"],
    ["POST","/"+U3+"/time_travel/bookmark"],
    ["GET","/"+U3+"/query"],["PATCH","/"+U3],
    ["DELETE","/"+U3+"/query"],["GET",""]
  ])await assert.rejects(()=>api(method,path),/unsupported/i);
  assert.equal(calls.length,0);
  await api("GET","?per_page=100&page=1");
  await api("POST","/"+U3+"/query",{sql:"SELECT 1"});
  await api("DELETE","/"+U3);
  assert.deepEqual(calls.map(x=>x.method),["GET","POST","DELETE"]);
});

test("D1 Cloudflare client: malformed 36-character database IDs cannot reach network",async()=>{
  let requests=0;
  const api=createCloudflareApi({
    token:"synthetic-test-token-1234567890",accountId:"a".repeat(32),
    fetchImpl:async()=>{requests++;return {ok:true,status:200,json:async()=>({success:true,result:{}})};}
  });
  const malformed=[
    "a".repeat(36),
    "000000000000-4000-8000-000000000003",
    "00000000-0000-4000-8000-00000000000z",
    "00000000-0000-4000-8000-000000000003/../../x"
  ];
  for(const id of malformed)
    for(const [method,suffix] of [["GET",""],["DELETE",""],["POST","/query"],["GET","/time_travel/bookmark"]])
      await assert.rejects(()=>api(method,"/"+id+suffix),/untrusted|unsupported/i);
  assert.equal(requests,0);
});

test("D1 drill: malformed restore bookmark response fails closed and still cleans up",async()=>{
  for(const bad of [null,123,{}, "", "x".repeat(257)]){
    const f=fakeRemote();
    const api=async(method,path,body)=>{
      const result=await f.api(method,path,body);
      if(method==="POST"&&path.includes("/time_travel/restore?bookmark="))
        return {success:true,result:{bookmark:bad}};
      return result;
    };
    await assert.rejects(()=>runDisposableDrill(options(api)),/valid bookmark/);
    assert.equal(f.state.deleted,true,"Disposable DB must be cleaned up even if restore response is malformed");
  }
});

test("D1 Cloudflare client: HTTP failures and non-JSON replies do not leak credentials",async()=>{
  const token="synthetic-secret-token-never-log-12345";
  const accountId="a".repeat(32);
  const scenarios=[
    {ok:false,status:403,json:async()=>({success:false,errors:[{code:9109,message:"secret remote detail"}]})},
    {ok:true,status:200,json:async()=>{throw Error("secret parser detail");}},
    {ok:false,status:500,json:async()=>({success:false,errors:[{message:"secret remote detail"}]})}
  ];
  for(const response of scenarios){
    const api=createCloudflareApi({token,accountId,fetchImpl:async()=>response});
    await assert.rejects(()=>api("GET","?per_page=100&page=1"),e=>{
      assert.doesNotMatch(String(e.message),/synthetic-secret-token|secret remote detail|secret parser detail/);
      assert.match(String(e.message),/Cloudflare API/);
      return true;
    });
  }
});

test("D1 drill: inconsistent paginated inventory fails before any write",async()=>{
  const calls=[];
  const api=async(method,path)=>{
    calls.push({method,path});
    if(path==="?per_page=100&page=1")
      return {success:true,result:Array.from({length:100},(_,i)=>({
        name:"other-"+i,uuid:"00000000-0000-4000-8000-"+String(i+100).padStart(12,"0")
      })),result_info:{total_pages:2}};
    if(path==="?per_page=100&page=2")
      return {success:true,result:[],result_info:{total_pages:1}};
    throw Error("Unexpected mutation or page");
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),/pagination is untrusted/);
  assert.deepEqual(calls.map(x=>x.method),["GET","GET"]);
});

test("D1 drill: invalid initial Time Travel bookmark never attempts restore and cleans up",async()=>{
  for(const bad of [null,0,{}, "", "x".repeat(257)]){
    const f=fakeRemote();
    const api=async(method,path,body)=>{
      const result=await f.api(method,path,body);
      if(method==="GET"&&path.endsWith("/time_travel/bookmark"))
        return {success:true,result:{bookmark:bad}};
      return result;
    };
    await assert.rejects(()=>runDisposableDrill(options(api)),/Unable to retrieve/);
    assert.equal(f.state.restoreCalls,0);
    assert.equal(f.state.deleted,true);
  }
});

test("D1 drill: duplicate non-target database names reject creation",async()=>{
  const initial=names.concat([
    {name:"unrelated-duplicate",uuid:U3},
    {name:"unrelated-duplicate",uuid:"00000000-0000-4000-8000-000000000004"}
  ]);
  const f=fakeRemote({initial});
  await assert.rejects(()=>runDisposableDrill(options(f.api)),/duplicate database names/);
  assert.ok(f.state.calls.every(x=>x.method==="GET"));
  assert.equal(f.state.created,null);
});

test("D1 drill: cleanup detail request failure must not issue DELETE",async()=>{
  const f=fakeRemote();
  let detailReads=0;
  const api=async(method,path,body)=>{
    if(method==="GET"&&path==="/"+U3&&++detailReads===2)
      throw Error("Synthetic cleanup identity lookup unavailable");
    return f.api(method,path,body);
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),e=>{
    assert.match(e.message,/cleanup failed/i);
    assert.match(e.cause?.message??"",/identity lookup unavailable/);
    return true;
  });
  assert.equal(f.state.deleted,false);
  assert.equal(f.state.calls.filter(x=>x.method==="DELETE").length,0);
});

test("D1 drill: successful restore with failed DELETE cannot report success",async()=>{
  const f=fakeRemote({failCleanup:true});
  const logs=[];
  await assert.rejects(
    ()=>runDisposableDrill({...options(f.api),logger:x=>logs.push(x)}),
    /cleanup failed/i
  );
  assert.equal(f.state.restoreCalls,1);
  assert.equal(f.state.deleted,false);
  assert.ok(logs.some(x=>x.includes("cleanup not confirmed")));
  assert.ok(!logs.some(x=>x.includes("deleted after test")));
});

test("D1 drill: transient post-restore read errors are retried and disposable DB is deleted",async()=>{
  const f=fakeRemote();
  let postRestoreReadFailures=2;
  const api=async(method,path,body)=>{
    if(f.state.restoreCalls>0&&method==="POST"&&path==="/"+U3+"/query"&&
       body.sql.startsWith("SELECT")&&postRestoreReadFailures-->0)
      throw Error("Synthetic transient read during restore propagation");
    return f.api(method,path,body);
  };
  let sleeps=0;
  const result=await runDisposableDrill({...options(api),sleep:async()=>{sleeps++;}});
  assert.equal(result.restored,true);
  assert.equal(result.cleaned,true);
  assert.equal(f.state.deleted,true);
  assert.ok(sleeps>=1);
});

test("D1 drill: empty non-final inventory page blocks all mutations",async()=>{
  const calls=[];
  const api=async(method,path)=>{
    calls.push({method,path});
    if(path==="?per_page=100&page=1")
      return {success:true,result:[],result_info:{total_pages:2}};
    throw Error("Unexpected pagination continuation or mutation");
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),/empty non-final page/);
  assert.deepEqual(calls,[{method:"GET",path:"?per_page=100&page=1"}]);
});

test("D1 drill: short non-final inventory page blocks all writes",async()=>{
  const calls=[];
  const api=async(method,path)=>{
    calls.push({method,path});
    if(path==="?per_page=100&page=1")
      return {success:true,result:names,result_info:{total_pages:2}};
    throw Error("Unexpected continuation or mutation");
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),/short non-final page/);
  assert.deepEqual(calls,[{method:"GET",path:"?per_page=100&page=1"}]);
});

test("D1 drill: changing pagination totals across pages blocks CREATE",async()=>{
  const calls=[];
  const firstPage=Array.from({length:100},(_,i)=>({
    name:"inventory-"+i,
    uuid:"00000000-0000-4000-8000-"+String(i+100).padStart(12,"0")
  }));
  const api=async(method,path)=>{
    calls.push({method,path});
    if(path==="?per_page=100&page=1")
      return {success:true,result:firstPage,result_info:{total_pages:2}};
    if(path==="?per_page=100&page=2")
      return {success:true,result:names,result_info:{total_pages:3}};
    throw Error("Unexpected D1 operation");
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),/pagination changed across pages/);
  assert.deepEqual(calls.map(x=>x.method),["GET","GET"]);
});

test("D1 drill: disappearing pagination metadata blocks all writes",async()=>{
  const calls=[];
  const firstPage=Array.from({length:100},(_,i)=>({
    name:"inventory-"+i,
    uuid:"00000000-0000-4000-8000-"+String(i+100).padStart(12,"0")
  }));
  const api=async(method,path)=>{
    calls.push({method,path});
    if(path==="?per_page=100&page=1")
      return {success:true,result:firstPage,result_info:{total_pages:2}};
    if(path==="?per_page=100&page=2")
      return {success:true,result:names};
    throw Error("Unexpected D1 operation");
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),/pagination metadata disappeared/);
  assert.deepEqual(calls.map(x=>x.method),["GET","GET"]);
});

test("D1 drill: oversized inventory page blocks CREATE and all other mutations",async()=>{
  const calls=[];
  const oversized=Array.from({length:101},(_,i)=>({
    name:"inventory-"+i,
    uuid:"00000000-0000-4000-8000-"+String(i+100).padStart(12,"0")
  }));
  const api=async(method,path)=>{
    calls.push({method,path});
    if(method==="GET"&&path==="?per_page=100&page=1")
      return {success:true,result:oversized,result_info:{total_pages:1}};
    throw Error("Unexpected remote mutation");
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),/exceeds requested page size/);
  assert.deepEqual(calls,[{method:"GET",path:"?per_page=100&page=1"}]);
});

test("D1 drill: mismatched pagination page identity prevents all writes",async()=>{
  for(const info of [{page:2,per_page:100,total_pages:1},{page:1,per_page:50,total_pages:1}]){
    const calls=[];
    const api=async(method,path)=>{
      calls.push({method,path});
      if(method==="GET"&&path==="?per_page=100&page=1")
        return {success:true,result:names,result_info:info};
      throw Error("Unexpected mutation");
    };
    await assert.rejects(()=>runDisposableDrill(options(api)),/pagination page identity is untrusted/);
    assert.deepEqual(calls,[{method:"GET",path:"?per_page=100&page=1"}]);
  }
});

test("D1 drill: mismatched pagination record count prevents CREATE",async()=>{
  const calls=[];
  const api=async(method,path)=>{
    calls.push({method,path});
    if(method==="GET"&&path==="?per_page=100&page=1")
      return {success:true,result:names,result_info:{page:1,per_page:100,count:3,total_pages:1}};
    throw Error("Unexpected D1 operation");
  };
  await assert.rejects(()=>runDisposableDrill(options(api)),/pagination count differs/);
  assert.deepEqual(calls,[{method:"GET",path:"?per_page=100&page=1"}]);
});

test("D1 drill: no premature PASS log when cleanup fails after successful restore",async()=>{
  const f=fakeRemote({failCleanup:true});
  const logs=[];
  await assert.rejects(
    ()=>runDisposableDrill({...options(f.api),logger:message=>logs.push(message)}),
    /cleanup failed/i
  );
  assert.equal(f.state.restoreCalls,1);
  assert.ok(logs.some(x=>x.startsWith("VERIFIED: disposable D1 synthetic wallet")));
  assert.ok(logs.some(x=>x.startsWith("ERROR: disposable D1 cleanup not confirmed")));
  assert.ok(!logs.some(x=>x.startsWith("PASS:")));
});
