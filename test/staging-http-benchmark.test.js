import {test} from "node:test";
import assert from "node:assert/strict";
import {checkStagingHttp,percentile,STAGING_ORIGIN} from "../scripts/staging-http-benchmark.mjs";

const rsp=(status,json={ok:true})=>({status,json:async()=>json});
test("HTTP: p50 and p95 are computed from sorted nonnegative samples",()=>{
  assert.equal(percentile([5,1,3,4,2],50),3);
  assert.equal(percentile([5,1,3,4,2],95),5);
  assert.throws(()=>percentile([],50),/Invalid/);
});

test("HTTP: only explicit Staging URL and bounded probe count accepted",async()=>{
  await assert.rejects(()=>checkStagingHttp({origin:"https://personal-life-os.kasidit09022550.workers.dev"}),/Non-staging/);
  await assert.rejects(()=>checkStagingHttp({rounds:1000}),/Invalid/);
});

test("HTTP: read-only health and guest-denied probes pass without credentials",async()=>{
  let tick=0;
  const seen=[];
  const r=await checkStagingHttp({rounds:2,clock:()=>{tick+=10;return tick;},fetcher:async(url,opts)=>{
    seen.push({url,method:opts.method,headers:opts.headers});
    return url.endsWith("/api/health")?rsp(200):rsp(401,{error:"login_required"});
  }});
  assert.equal(r.probes,4);
  assert.equal(r.p95Ms,10);
  assert.equal(r.healthChecks,2);
  assert.equal(r.guestDenied,2);
  for(const x of seen){
    assert.ok(x.url.startsWith(STAGING_ORIGIN));
    assert.equal(x.method,"GET");
    assert.deepEqual(x.headers,{accept:"application/json"});
  }
});

test("HTTP: refuses a readable private Today endpoint",async()=>{
  await assert.rejects(()=>checkStagingHttp({rounds:1,fetcher:async(url)=>
    url.endsWith("/api/health")?rsp(200):rsp(200,{date:"secret"})}),/status: 200/);
});

test("HTTP: refuses health endpoint error and bad JSON",async()=>{
  await assert.rejects(()=>checkStagingHttp({rounds:1,fetcher:async()=>rsp(503)}),/status: 503/);
  await assert.rejects(()=>checkStagingHttp({rounds:1,fetcher:async()=>rsp(200,{ok:false})}),/health response invalid/);
});
