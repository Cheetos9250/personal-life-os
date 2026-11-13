#!/usr/bin/env node
// Official Cloudflare GraphQL Analytics query for a SINGLE isolated Staging Worker.
// Read-only query, no traffic generation, no user data, no Production metrics.
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

export const WORKER="personal-life-os-staging";
export const GRAPHQL="https://api.cloudflare.com/client/v4/graphql";
export const QUERY=String.raw`query StagingWorkerCpu($accountTag: string, $datetimeStart: string, $datetimeEnd: string, $scriptName: string) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      workersInvocationsAdaptive(
        limit: 100,
        filter: { scriptName: $scriptName, datetime_geq: $datetimeStart, datetime_leq: $datetimeEnd }
      ) {
        dimensions { scriptName }
        sum { requests errors }
        quantiles { cpuTimeP50 cpuTimeP99 }
      }
    }
  }
}`;

const id=/^[a-f0-9]{32}$/i;
const num=n=>typeof n==="number" && Number.isFinite(n) && n>=0;

export function parseWorkerMetrics(payload) {
  if(!payload || (Array.isArray(payload.errors) && payload.errors.length)||
     !Array.isArray(payload.data?.viewer?.accounts)||
     payload.data.viewer.accounts.length!==1)
    throw Error("Cloudflare analytics denied, unavailable or returned multiple accounts");
  const rows=payload.data.viewer.accounts[0].workersInvocationsAdaptive;
  if(!Array.isArray(rows) || rows.length>100)throw Error("Cloudflare Staging metrics malformed or unexpectedly large");
  for(const row of rows) {
    if(row?.dimensions?.scriptName!==WORKER ||
       !num(row?.sum?.requests)||!num(row?.sum?.errors)||
       !num(row?.quantiles?.cpuTimeP50)||!num(row?.quantiles?.cpuTimeP99))
      throw Error("Cloudflare Staging metrics mismatch or invalid CPU fields");
  }
  const totalRequests=rows.reduce((n,x)=>n+x.sum.requests,0);
  const totalErrors=rows.reduce((n,x)=>n+x.sum.errors,0);
  return {
    script:WORKER,returnedRows:rows.length,
    maybeTruncated:rows.length===100,
    reportedRequests:totalRequests,reportedErrors:totalErrors,
    // MAXIMUM of per-row quantiles, NOT a global percentile of all invocations.
    maxReportedCpuP50:rows.length?Math.max(...rows.map(x=>x.quantiles.cpuTimeP50)):null,
    maxReportedCpuP99:rows.length?Math.max(...rows.map(x=>x.quantiles.cpuTimeP99)):null,
  };
}

export function timeWindow(end=new Date()) {
  if(!(end instanceof Date)||!Number.isFinite(end.getTime()))throw Error("Invalid analytics clock");
  const start=new Date(end.getTime()-24*60*60*1000);
  return {datetimeStart:start.toISOString(),datetimeEnd:end.toISOString()};
}

export async function fetchStagingCpu({accountId,token,fetcher=fetch,now=new Date()}) {
  if(!id.test(String(accountId||""))||typeof token!=="string"||token.length<20||
     typeof fetcher!=="function")throw Error("Staging read-only Analytics credentials not configured");
  const variables={accountTag:accountId,scriptName:WORKER,...timeWindow(now)};
  const response=await fetcher(GRAPHQL,{
    method:"POST",
    headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","Accept":"application/json"},
    body:JSON.stringify({query:QUERY,variables}),
    redirect:"error",signal:AbortSignal.timeout(20000),
  });
  if(!response.ok)throw Error("Cloudflare Analytics HTTP "+response.status+" (no secret/body logged)");
  const raw=await response.json();
  return {...parseWorkerMetrics(raw),period:timeWindow(now)};
}

const direct=process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(direct) {
  fetchStagingCpu({
    accountId:process.env.STAGING_CLOUDFLARE_ACCOUNT_ID,
    token:process.env.STAGING_CLOUDFLARE_ANALYTICS_TOKEN,
  }).then(m=>{
    // A successful API response with zero observations is NOT CPU evidence.
    // Keep the local parsing contract (null P99), but fail the manual release gate.
    if(m.returnedRows===0 || m.reportedRequests===0){
      const warning="INCONCLUSIVE: no observed Staging Worker CPU invocations in the 24-hour window; the CPU release gate remains unverified";
      if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,"## CPU evidence unavailable\n"+warning+"\n");
      console.error(warning);
      process.exitCode=2;
      return;
    }
    const text=[
      "## Cloudflare Staging Workers CPU — official GraphQL metrics",
      "- Script: \`"+m.script+"\` ONLY (Production not queried)",
      "- Window: "+m.period.datetimeStart+" to "+m.period.datetimeEnd,
      "- Rows returned: "+m.returnedRows+(m.maybeTruncated?" (100-row cap reached; incomplete sample)":""),
      "- Reported invocation count: "+m.reportedRequests,
      "- Reported error count: "+m.reportedErrors,
      "- Highest returned cpuTimeP50: "+(m.maxReportedCpuP50??"no observations"),
      "- Highest returned cpuTimeP99: "+(m.maxReportedCpuP99??"no observations"),
      "- GraphQL quantile units are passed through raw; this is NOT a 1,000-Notion-task CPU stress test.",
      "- Quantiles are per returned row: maximum of row P99s must NOT be relabelled global P99.",
      "- Analytics is adaptively sampled. No Staging user records, D1 rows, or Production data accessed.",
    ].join("\n")+"\n";
    if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,text);
    console.log("PASS: read-only Staging CPU Analytics query; rows="+m.returnedRows+" reported_requests="+m.reportedRequests+
      (m.maybeTruncated?" (TRUNCATED sample)":""));
  }).catch(e=>{console.error("STAGING CPU QUERY FAILED:",e.message);process.exitCode=1;});
}
