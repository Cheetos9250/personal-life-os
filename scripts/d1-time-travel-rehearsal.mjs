#!/usr/bin/env node
// Rehearses a destructive D1 Time Travel restore on a UNIQUE disposable database.
// Never uses, restores, queries or deletes plos-db or plos-db-staging.
// Production/Staging are read from D1 inventory ONLY to verify resource isolation.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ACCOUNT=/^[a-f0-9]{32}$/i;
const DB_PREFIX="plos-restore-drill-";
const PROD="plos-db",STAGE="plos-db-staging";

export function disposableName(runId,attempt) {
  if(!/^\d{1,18}$/.test(String(runId)) || !/^\d{1,5}$/.test(String(attempt)))
    throw Error("Refuse ambiguous run ID or attempt; disposable name cannot be derived");
  return DB_PREFIX+runId+"-"+attempt;
}

export function inspectInventory(resources,name) {
  if(!Array.isArray(resources)||resources.some(r=>!r||typeof r.name!=="string"||!UUID.test(r.uuid)))
    throw Error("Invalid or incomplete D1 inventory");
  if(!name.startsWith(DB_PREFIX)||!/^[a-z0-9-]+$/.test(name))throw Error("Disallowed disposable name");
  const prod=resources.filter(x=>x.name===PROD),stage=resources.filter(x=>x.name===STAGE);
  if(prod.length!==1||stage.length!==1||
     prod[0].uuid.toLowerCase()===stage[0].uuid.toLowerCase())
    throw Error("Cannot establish distinct Production and Staging D1 identities");
  const resourceNames=resources.map(x=>x.name);
  if(new Set(resourceNames).size!==resourceNames.length)
    throw Error("D1 inventory contains duplicate database names; refuse ambiguous ownership");
  const ids=resources.map(x=>x.uuid.toLowerCase());
  if(new Set(ids).size!==ids.length)
    throw Error("D1 inventory contains duplicate resource UUIDs; refuse unsafe identity mapping");
  if(resources.some(x=>x.name===name))throw Error("Disposable database name already exists; refuse to reuse");
  if(resources.length>=10)throw Error("D1 inventory has 10+ databases; do not risk exceeding the Free plan limit");
  return {prodId:prod[0].uuid,stageId:stage[0].uuid};
}

export function safeDisposableTarget(name,uuid,prodId,stageId) {
  if(!/^plos-restore-drill-\d{1,18}-\d{1,5}$/.test(name)||!UUID.test(uuid)||
     !UUID.test(prodId)||!UUID.test(stageId)||uuid.toLowerCase()===prodId.toLowerCase()||uuid.toLowerCase()===stageId.toLowerCase())
    throw Error("Refuse unsafe disposable D1 target");
}

export function createCloudflareApi({token,accountId,fetchImpl=globalThis.fetch}) {
  if(typeof token!=="string"||token.length<20||!ACCOUNT.test(String(accountId))||
     typeof fetchImpl!=="function")throw Error("Missing scoped D1 token, account ID, or HTTP implementation");
  const base="https://api.cloudflare.com/client/v4/accounts/"+accountId+"/d1/database";
  return async (method,path,body) => {
    if(typeof path!=="string" || !(
      path==="" ||
      /^\?per_page=100&page=[1-5]$/.test(path) ||
      /^\/[0-9a-f-]{36}(?:\/query|\/time_travel\/bookmark|\/time_travel\/restore\?bookmark=[a-zA-Z0-9%._~-]{1,256})?$/.test(path)
    ))throw Error("Refuse untrusted Cloudflare API path");
    // Reject method/path combinations outside the narrowly scoped D1 drill API.
    const inventory=/^\?per_page=100&page=[1-5]$/.test(path);
    const resource=new RegExp("^/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$","i").test(path);
    const query=new RegExp("^/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/query$","i").test(path);
    const bookmark=new RegExp("^/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/time_travel/bookmark$","i").test(path);
    const restore=new RegExp("^/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/time_travel/restore\\?bookmark=[a-zA-Z0-9%._~-]{1,256}$","i").test(path);
    const permitted=(method==="GET"&&(inventory||resource||bookmark))||
      (method==="POST"&&(path===""||query||restore))||
      (method==="DELETE"&&resource);
    if(!permitted)throw Error("Refuse unsupported D1 method/path combination");
    const url=base+path;
    const response=await fetchImpl(url,{
      method,
      headers:{"authorization":"Bearer "+token,"content-type":"application/json"},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
      // Bounded requests let finally{} attempt cleanup on network stalls.
      signal:AbortSignal.timeout(25000),
    });
    let json;
    try{json=await response.json();}catch{throw Error("Cloudflare API returned non-JSON, HTTP "+response.status);}
    if(!response.ok||json?.success!==true) {
      // Error codes only, never echo remote messages, bearer tokens or SQL contents.
      const code=Number(json?.errors?.[0]?.code);
      throw Error("Cloudflare API operation failed, HTTP "+response.status+
        (Number.isInteger(code)?", code "+code:""));
    }
    return json;
  };
}
async function listAll(api) {
  const found=[];
  let expectedPages;
  for(let page=1;page<=5;page++) {
    const response=await api("GET","?per_page=100&page="+page);
    if(!Array.isArray(response.result))throw Error("D1 inventory response is not an array");
    if(response.result.length>100)throw Error("D1 inventory page exceeds requested page size");
    if(response.result_info?.count!==undefined&&response.result_info.count!==response.result.length)
      throw Error("D1 inventory pagination count differs from returned records");
    if(response.result_info!==undefined&&(
      !response.result_info||typeof response.result_info!=="object"||
      (response.result_info.page!==undefined&&response.result_info.page!==page)||
      (response.result_info.per_page!==undefined&&response.result_info.per_page!==100)
    ))throw Error("D1 inventory pagination page identity is untrusted");
    found.push(...response.result);
    const pages=response.result_info?.total_pages;
    if(pages!==undefined&&(!Number.isInteger(pages)||pages<page||pages>5))throw Error("D1 inventory pagination is untrusted");
    if(page>1&&pages===undefined&&expectedPages!==undefined)
      throw Error("D1 inventory pagination metadata disappeared across pages");
    if(expectedPages!==undefined&&pages!==expectedPages)
      throw Error("D1 inventory pagination changed across pages; refuse inconsistent listing");
    if(pages!==undefined)expectedPages=pages;
    if(pages!==undefined&&page<pages&&response.result.length===0)
      throw Error("D1 inventory has an empty non-final page; refuse incomplete listing");
    if(pages!==undefined&&page<pages&&response.result.length!==100)
      throw Error("D1 inventory has a short non-final page; refuse incomplete listing");
    if(pages!==undefined) {
      if(page>=pages)return found;
    } else if(response.result.length<100)return found;
  }
  throw Error("Inventory exceeded five pages; fail closed");
}
function queryResult(json) {
  if(!Array.isArray(json.result)||json.result.length===0||
     json.result.some(x=>x?.success!==true||!Array.isArray(x.results)))
    throw Error("D1 query returned unsuccessful or malformed result");
  return json.result.at(-1).results;
}

export async function runDisposableDrill({
  api,runId,attempt,approved,migration,logger=()=>{},sleep=ms=>new Promise(r=>setTimeout(r,ms))
}) {
  if(approved!==true)throw Error("A manual and explicit Time Travel drill approval is required");
  if(typeof api!=="function")throw Error("Cloudflare D1 API handler missing");
  if(typeof migration!=="string"||!migration.includes("CREATE TABLE balance_accounts")||
     !migration.includes("CREATE TABLE account_balance_snapshots")||
     migration.length>100000)throw Error("Cannot validate isolated migration 0009");
  const name=disposableName(runId,attempt);
  const inventory=await listAll(api);
  const identities=inspectInventory(inventory,name);
  let created=null,createAttempted=false,restored=false,cleaned=false;
  // Preserve the first failure when cleanup also fails; the second error is retained as its cause.
  let operationError=null;
  const db=(id)=>"/"+id;
  const exec=async(uuid,sql,params)=>{
    safeDisposableTarget(name,uuid,identities.prodId,identities.stageId);
    return queryResult(await api("POST",db(uuid)+"/query",{sql,...(params?{params}:{})}));
  };
  try {
    createAttempted=true;
    const result=await api("POST","",{name,primary_location_hint:"apac"});
    const uuid=result.result?.uuid;
    if(result.result?.name!==name||!UUID.test(uuid))
      throw Error("Created D1 identity could not be verified");
    safeDisposableTarget(name,uuid,identities.prodId,identities.stageId);
    created=uuid;
    const info=await api("GET",db(created));
    if(info.result?.uuid?.toLowerCase()!==created.toLowerCase()||info.result?.name!==name||
       info.result?.version!=="production")throw Error("Disposable D1 lacks production Time Travel backend");

    await exec(created,migration);
    const observed="2026-11-12T09:00:00Z";
    await exec(created,
      "INSERT INTO balance_accounts(id,user_email,name,kind,currency,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
      ["synthetic-wallet","synthetic@example.invalid","Synthetic cash","cash","THB",observed,observed]);
    await exec(created,
      "INSERT INTO account_balance_snapshots(id,user_email,account_id,balance_satang,currency,observed_at,created_at,source,idempotency_key) VALUES (?,?,?,?,?,?,?,?,?)",
      ["synthetic-snapshot","synthetic@example.invalid","synthetic-wallet","74911","THB",observed,observed,"manual","synthetic-only-key"]);
    const read=async()=> {
      const a=await exec(created,"SELECT name FROM balance_accounts WHERE id='synthetic-wallet'");
      const b=await exec(created,"SELECT balance_satang FROM account_balance_snapshots WHERE id='synthetic-snapshot'");
      return {name:a?.[0]?.name??null,amount:Number(b?.[0]?.balance_satang??-1)};
    };
    const original=await read();
    if(original.name!=="Synthetic cash"||original.amount!==74911)
      throw Error("Synthetic D1 seed could not be confirmed");
    const bookmark=(await api("GET",db(created)+"/time_travel/bookmark")).result?.bookmark;
    if(typeof bookmark!=="string"||!bookmark||bookmark.length>256)
      throw Error("Unable to retrieve the disposable D1 Time Travel bookmark");

    await exec(created,"UPDATE balance_accounts SET name='SYNTHETIC-CORRUPTED' WHERE id='synthetic-wallet'");
    await exec(created,"DELETE FROM account_balance_snapshots WHERE id='synthetic-snapshot'");
    const damaged=await read();
    if(damaged.name!=="SYNTHETIC-CORRUPTED"||damaged.amount!==-1)
      throw Error("Disposable synthetic damage did not occur; restore test is invalid");

    safeDisposableTarget(name,created,identities.prodId,identities.stageId);
    const restoration=await api("POST",db(created)+"/time_travel/restore?bookmark="+encodeURIComponent(bookmark));
    if(typeof restoration.result?.bookmark!=="string"||!restoration.result.bookmark||
       restoration.result.bookmark.length>256)
      throw Error("Restore endpoint did not return a valid bookmark");
    for(let n=0;n<15;n++){
      try {
        const restoredData=await read();
        if(restoredData.name==="Synthetic cash"&&restoredData.amount===74911){restored=true;break;}
      }catch(e){/* propagation delay while disposable D1 restarts */}
      await sleep(1000);
    }
    if(!restored)throw Error("Disposable D1 restore failed the wallet/snapshot integrity check");
    logger("VERIFIED: disposable D1 synthetic wallet and 749.11 THB snapshot restored; cleanup pending");
    // Success is finalized only after the finally cleanup successfully deletes the resource.
  } catch(e) {
    operationError=e;
    throw e;
  } finally {
    // Cleanup exclusively the UUID that was newly created by THIS invocation.
    // Never delete Production, Staging, or any existing database.
    if(createAttempted) {
      try {
        // A failed or indeterminate CREATE request does NOT establish
        // ownership. Never guess from a matching name in a refreshed listing:
        // another actor might have created that name after our preflight.
        if(created){
          safeDisposableTarget(name,created,identities.prodId,identities.stageId);
          const info=await api("GET",db(created));
          if(info.result?.uuid?.toLowerCase()!==created.toLowerCase()||info.result?.name!==name)
            throw Error("Cleanup identity changed; refusing deletion");
          await api("DELETE",db(created));
          cleaned=true;
          logger("VERIFIED: disposable D1 DELETE returned success (never Production/Staging)");
        }
      } catch(e) {
        // The run must fail if cleanup fails; never claim the drill is complete.
        logger("ERROR: disposable D1 cleanup not confirmed, temporary name: "+name);
        throw new Error("Disposable D1 cleanup failed: "+String(e.message), {cause: operationError ?? e});
      }
    }
    if(createAttempted&&!cleaned)throw new Error("Disposable D1 was not confirmed deleted", {cause:operationError});
  }
  return {passed:restored,restored,cleaned,name};
}

const direct=process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href;
if(direct) {
  const token=process.env.CLOUDFLARE_API_TOKEN,accountId=process.env.CLOUDFLARE_ACCOUNT_ID;
  const api=createCloudflareApi({token,accountId});
  const migration=readFileSync(new URL("../migrations/0009_account_balances.sql",import.meta.url),"utf8");
  await runDisposableDrill({
    api,runId:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,
    approved:process.env.D1_RESTORE_DRILL_APPROVED==="true",
    migration,logger:message=>console.log(message)
  });
  console.log("PASS: Remote D1 Time Travel rehearsal completed on disposable database only");
}
