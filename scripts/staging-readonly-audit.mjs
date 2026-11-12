#!/usr/bin/env node
// Live Cloudflare D1 Staging audit. SAFE BY DESIGN: HTTPS GET requests only.
// Never logs credentials, SQL row values, or the full recovery bookmark.
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ACCOUNT=/^[0-9a-f]{32}$/i;
const NAME_STAGING="plos-db-staging";
const NAME_PRODUCTION="plos-db";

export function verifyInventory(rows) {
  if(!Array.isArray(rows))throw Error("D1 inventory is not a list");
  const byName=name=>rows.filter(row=>row && row.name===name);
  const prod=byName(NAME_PRODUCTION),stage=byName(NAME_STAGING);
  if(prod.length!==1 || stage.length!==1)throw Error("Expected one production and one staging D1 database");
  if(!UUID.test(prod[0].uuid) || !UUID.test(stage[0].uuid))throw Error("D1 UUID invalid");
  if(prod[0].uuid.toLowerCase()===stage[0].uuid.toLowerCase())
    throw Error("SECURITY: Staging and Production UUIDs overlap");
  return { production:prod[0].uuid, staging:stage[0].uuid };
}

export function verifyDetails(details,stagingUuid) {
  if(!details || details.name!==NAME_STAGING || details.uuid?.toLowerCase()!==stagingUuid.toLowerCase())
    throw Error("D1 staging details do not match the verified resource");
  if(details.version!=="production")
    throw Error("D1 Staging is not on the Time Travel-capable storage subsystem");
  return { version:details.version, sizeBytes:Number.isFinite(details.file_size)?details.file_size:null };
}

export function verifyBookmark(raw) {
  const bookmark=raw?.bookmark;
  if(typeof bookmark!=="string" || !/^[0-9a-f]+(?:-[0-9a-f]+){2,}$/i.test(bookmark))
    throw Error("Staging Time Travel bookmark is missing or invalid");
  return true; // Full bookmark is intentionally not persisted or printed.
}

export async function readOnlyAudit({accountId,token,fetcher=fetch}) {
  if(!ACCOUNT.test(accountId||"") || typeof token!=="string" || token.length<20 ||
     /^Bearer\s+/i.test(token))throw Error("Staging Cloudflare credentials missing or malformed");
  const prefix="https://api.cloudflare.com/client/v4/accounts/"+accountId+"/d1/database";
  let calls=0;
  async function get(url) {
    if(!url.startsWith(prefix))throw Error("External URL blocked");
    calls++;
    const res=await fetcher(url,{method:"GET",headers:{
      Authorization:"Bearer "+token,
      Accept:"application/json",
    },redirect:"error",signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw Error("Cloudflare read-only request failed with HTTP "+res.status);
    const data=await res.json();
    if(data?.success!==true)throw Error("Cloudflare read-only request rejected");
    return data;
  }
  let inventory=[],pages=1;
  for(let page=1;page<=pages;page++){
    if(page>10)throw Error("Too many D1 inventory pages; refuse incomplete check");
    const result=await get(prefix+"?page="+page+"&per_page=100");
    if(!Array.isArray(result.result))throw Error("Unexpected D1 list response");
    inventory.push(...result.result);
    const n=Number(result.result_info?.total_pages);
    if(Number.isFinite(n)&&n>pages)pages=n;
    else if(!result.result_info && result.result.length===100)pages=page+1;
  }
  const {staging}=verifyInventory(inventory);
  const meta=(await get(prefix+"/"+staging)).result;
  const details=verifyDetails(meta,staging);
  const bookmark=(await get(prefix+"/"+staging+"/time_travel/bookmark")).result;
  verifyBookmark(bookmark);
  return {...details,bookmarkAvailable:true,apiGets:calls};
}

const direct=process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(direct){
  readOnlyAudit({
    accountId:process.env.STAGING_CLOUDFLARE_ACCOUNT_ID,
    token:process.env.STAGING_CLOUDFLARE_API_TOKEN,
  }).then(x=>{
    const msg=[
      "### Live Staging D1 — read-only audit",
      "- Environment: **staging only**; Production D1 identity compared, not queried for records",
      "- D1 storage subsystem: **"+x.version+"** (Time Travel capable)",
      "- Current Time Travel bookmark: **available** (not printed)",
      "- Database size: **"+(x.sizeBytes===null?"not reported":(x.sizeBytes/1024).toFixed(1)+" KiB")+"**",
      "- Cloudflare API GET requests: **"+x.apiGets+"**",
      "- No database rows read, changed or restored; no Production Worker deployed",
    ].join("\n")+"\n";
    console.log("STAGING READ-ONLY AUDIT PASS: separate D1, Time Travel bookmark available");
    if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,msg);
  }).catch(e=>{
    // Do not print HTTP bodies or env values, even when requests fail.
    console.error("STAGING READ-ONLY AUDIT FAILED:", e?.message || "Unknown error");
    process.exitCode=1;
  });
}
