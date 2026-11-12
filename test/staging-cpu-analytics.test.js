import {test} from "node:test";
import assert from "node:assert/strict";
import {WORKER,GRAPHQL,QUERY,timeWindow,parseWorkerMetrics,fetchStagingCpu} from "../scripts/staging-cpu-analytics.mjs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const account="a".repeat(32),token="synthetic-read-only-analytics-token-123";
const row=(scriptName=WORKER)=>({
  dimensions:{scriptName},
  sum:{requests:15,errors:1},
  quantiles:{cpuTimeP50:150,cpuTimeP99:580},
});
const payload=(rows)=>({data:{viewer:{accounts:[{workersInvocationsAdaptive:rows}]}}});

test("CPU: one Staging Worker only; aggregate counts without inventing a global percentile",()=>{
  const p=parseWorkerMetrics(payload([row(),{...row(),sum:{requests:5,errors:0},quantiles:{cpuTimeP50:90,cpuTimeP99:200}}]));
  assert.deepEqual({
    script:p.script,rows:p.returnedRows,requests:p.reportedRequests,errors:p.reportedErrors,
    maxP50:p.maxReportedCpuP50,maxP99:p.maxReportedCpuP99,
  },{script:WORKER,rows:2,requests:20,errors:1,maxP50:150,maxP99:580});
  assert.equal(p.maybeTruncated,false);
});

test("CPU: refuse Production, other Worker, malformed numbers, GraphQL errors or cross-account results",()=>{
  assert.throws(()=>parseWorkerMetrics(payload([row("personal-life-os")])),/mismatch/);
  assert.throws(()=>parseWorkerMetrics(payload([row("unrelated-worker")])),/mismatch/);
  assert.throws(()=>parseWorkerMetrics(payload([{...row(),quantiles:{cpuTimeP50:null,cpuTimeP99:20}}])),/mismatch/);
  assert.throws(()=>parseWorkerMetrics(payload([{...row(),sum:{requests:-2,errors:0}}])),/mismatch/);
  assert.throws(()=>parseWorkerMetrics({...payload([row()]),errors:[{message:"denied"}]}),/denied/);
  assert.throws(()=>parseWorkerMetrics({data:{viewer:{accounts:[]}}}),/multiple accounts/);
  assert.throws(()=>parseWorkerMetrics({data:{viewer:{accounts:[{workersInvocationsAdaptive:[]},{workersInvocationsAdaptive:[]}]}}}),/multiple accounts/);
});

test("CPU: no invocations is an absence of data, never a fabricated zero P99",()=>{
  const p=parseWorkerMetrics(payload([]));
  assert.equal(p.reportedRequests,0);
  assert.equal(p.returnedRows,0);
  assert.equal(p.maxReportedCpuP99,null);
  assert.equal(p.maxReportedCpuP50,null);
});

test("CPU: warn when the returned analytics page reaches 100 rows",()=>{
  const p=parseWorkerMetrics(payload(Array.from({length:100},()=>row())));
  assert.equal(p.maybeTruncated,true);
  assert.equal(p.returnedRows,100);
  assert.throws(()=>parseWorkerMetrics(payload(Array.from({length:101},()=>row()))),/malformed/);
});

test("CPU: exact read-only analytics query with only staging variable and 24-hour window",async()=>{
  const seen=[];
  const now=new Date("2026-11-12T14:00:00.000Z");
  const r=await fetchStagingCpu({accountId:account,token,now,fetcher:async(url,opts)=>{
    seen.push({url,opts});
    return {ok:true,status:200,json:async()=>payload([row()])};
  }});
  assert.equal(seen.length,1);
  assert.equal(seen[0].url,GRAPHQL);
  assert.equal(seen[0].opts.method,"POST");
  assert.ok(seen[0].opts.headers.Authorization.endsWith(token));
  assert.equal(seen[0].opts.redirect,"error");
  assert.equal(r.reportedRequests,15);
  assert.deepEqual(r.period,{
    datetimeStart:"2026-11-11T14:00:00.000Z",
    datetimeEnd:"2026-11-12T14:00:00.000Z",
  });
  const request=JSON.parse(seen[0].opts.body);
  assert.equal(request.variables.scriptName,WORKER);
  assert.equal(request.variables.accountTag,account);
  assert.ok(request.query.includes("workersInvocationsAdaptive"));
  assert.ok(!request.query.includes("balances"));
  assert.ok(!request.query.includes("transactions"));
  assert.equal(QUERY,request.query);
  assert.deepEqual(timeWindow(now),r.period);
});

test("CPU: refuses missing separate analytics secret and non-200 or invalid GraphQL API replies",async()=>{
  await assert.rejects(()=>fetchStagingCpu({accountId:account,token:""}),/credentials/);
  await assert.rejects(()=>fetchStagingCpu({accountId:"invalid",token}),/credentials/);
  await assert.rejects(()=>fetchStagingCpu({accountId:account,token,fetcher:async()=>({
    ok:false,status:403,
  })}),/HTTP 403/);
  await assert.rejects(()=>fetchStagingCpu({accountId:account,token,fetcher:async()=>({
    ok:true,status:200,json:async()=>({errors:[{message:"Private schema error"}]})
  })}),/denied/);
});

test("CPU CLI: empty analytics must exit inconclusive instead of PASS",()=>{
  // This starts only a local Node process and intercepts fetch; no Cloudflare request.
  const fixture="globalThis.fetch=async()=>({ok:true,status:200,json:async()=>({data:{viewer:{accounts:[{workersInvocationsAdaptive:[]}]}}})})";
  const preload="data:text/javascript,"+encodeURIComponent(fixture);
  const script=fileURLToPath(new URL("../scripts/staging-cpu-analytics.mjs",import.meta.url));
  const proc=spawnSync(process.execPath,["--import",preload,script],{
    encoding:"utf8",
    timeout:10000,
    env:{...process.env,STAGING_CLOUDFLARE_ACCOUNT_ID:account,STAGING_CLOUDFLARE_ANALYTICS_TOKEN:token},
  });
  assert.equal(proc.error,undefined);
  assert.equal(proc.status,2,proc.stderr);
  assert.match(proc.stderr,/INCONCLUSIVE: no observed Staging Worker CPU/);
  assert.doesNotMatch(proc.stdout,/PASS:/);
});
