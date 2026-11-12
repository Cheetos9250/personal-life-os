#!/usr/bin/env node
// READ-ONLY health and unauthorized access smoke for the real staging Worker.
// Never logs cookies, private API responses, tasks, expenses or credentials.
import { performance } from "node:perf_hooks";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

export const STAGING_ORIGIN="https://personal-life-os-staging.kasidit09022550.workers.dev";

export function percentile(nums,p) {
  if(!Array.isArray(nums)||!nums.length || !nums.every(x=>Number.isFinite(x)&&x>=0))
    throw Error("Invalid latency samples");
  const sorted=[...nums].sort((a,b)=>a-b);
  return sorted[Math.min(sorted.length-1,Math.ceil((p/100)*sorted.length)-1)];
}

export async function checkStagingHttp({fetcher=fetch,origin=STAGING_ORIGIN,rounds=15,clock=()=>performance.now()}) {
  if(origin!==STAGING_ORIGIN)throw Error("Non-staging target is forbidden");
  if(!Number.isInteger(rounds)||rounds<1||rounds>30)throw Error("Invalid benchmark rounds");
  const timing=[];
  let probes=0;
  for(let i=0;i<rounds;i++){
    for(const [path,expected] of [["/api/health",200],["/api/today",401]]) {
      const start=clock();
      const response=await fetcher(origin+path,{
        method:"GET", cache:"no-store", redirect:"error",
        headers:{"accept":"application/json"},
        signal:AbortSignal.timeout(12000),
      });
      const ms=clock()-start;
      if(response.status!==expected)throw Error("Unexpected staging "+path+" status: "+response.status);
      if(path==="/api/health"){
        const json=await response.json();
        if(json?.ok!==true)throw Error("Staging health response invalid");
      }
      timing.push(ms);
      probes++;
    }
  }
  return {
    probes, healthChecks:rounds, guestDenied:rounds,
    p50Ms:Math.round(percentile(timing,50)*10)/10,
    p95Ms:Math.round(percentile(timing,95)*10)/10,
    maxMs:Math.round(Math.max(...timing)*10)/10,
  };
}

const direct=process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(direct){
  checkStagingHttp({}).then(r=>{
    const report=[
      "### Live Staging HTTP checks (NOT CPU profiling)",
      "- URL: "+STAGING_ORIGIN,
      "- HTTP requests: **"+r.probes+"** (read-only, no cookies)",
      "- Health 200: **"+r.healthChecks+"/"+r.healthChecks+"**",
      "- Unauthenticated Today rejected with 401: **"+r.guestDenied+"/"+r.guestDenied+"**",
      "- Observed HTTP elapsed time: p50 **"+r.p50Ms+" ms**, p95 **"+r.p95Ms+" ms**, max **"+r.maxMs+" ms**",
      "- HTTP latency includes network and does not measure Cloudflare Worker CPU time",
      "- No user data read or changed; Production not contacted"
    ].join("\n")+"\n";
    console.log("STAGING HTTP BENCHMARK PASS: "+r.probes+" GET requests; p95="+r.p95Ms+" ms");
    if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,report);
  }).catch(e=>{
    console.error("STAGING HTTP BENCHMARK FAILED:", e?.message||"unknown failure");
    process.exitCode=1;
  });
}
