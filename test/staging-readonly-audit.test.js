import {test} from "node:test";
import assert from "node:assert/strict";
import {readOnlyAudit,verifyInventory,verifyDetails,verifyBookmark} from "../scripts/staging-readonly-audit.mjs";

const PROD="00000000-0000-4000-8000-000000000001";
const STAGE="00000000-0000-4000-8000-000000000002";
const ACCOUNT="0123456789abcdef0123456789abcdef";
const TOKEN="this-is-a-synthetic-test-token-only";
const bookmark="00000001-00000002-00004e2f-0a83ea2fceebc654de0640c422be4653";
const inventory=[{name:"plos-db",uuid:PROD},{name:"plos-db-staging",uuid:STAGE}];
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
const ok=result=>response({success:true,result});

test("AUDIT: validates exact distinct production/staging IDs",()=>{
  assert.deepEqual(verifyInventory(inventory),{production:PROD,staging:STAGE});
  assert.throws(()=>verifyInventory([inventory[0]]),/Expected one/);
  assert.throws(()=>verifyInventory([inventory[0],inventory[0],inventory[1]]),/Expected one/);
  assert.throws(()=>verifyInventory([inventory[0],{name:"plos-db-staging",uuid:PROD}]),/overlap/);
});

test("AUDIT: only staging D1 detail is accepted and Time Travel storage is required",()=>{
  assert.deepEqual(verifyDetails({name:"plos-db-staging",uuid:STAGE,version:"production",file_size:1024},STAGE),
    {version:"production",sizeBytes:1024});
  assert.throws(()=>verifyDetails({name:"plos-db",uuid:STAGE,version:"production"},STAGE),/do not match/);
  assert.throws(()=>verifyDetails({name:"plos-db-staging",uuid:STAGE,version:"alpha"},STAGE),/Time Travel/);
});

test("AUDIT: never accepts absent or malformed bookmark",()=>{
  assert.equal(verifyBookmark({bookmark}),true);
  assert.throws(()=>verifyBookmark({}),/missing/);
  assert.throws(()=>verifyBookmark({bookmark:"not a real bookmark"}),/invalid/);
});

test("AUDIT: uses exactly three safe GET requests; never requests records or Production database",async()=>{
  const seen=[];
  const fetcher=async(url,init)=>{
    const u=new URL(url);
    seen.push({url,method:init.method,auth:init.headers.Authorization});
    if(u.searchParams.has("page"))return ok(inventory);
    if(u.pathname.endsWith("/time_travel/bookmark"))return ok({bookmark});
    if(u.pathname.endsWith(STAGE))return ok({name:"plos-db-staging",uuid:STAGE,version:"production",file_size:2048});
    throw Error("Unexpected URL: "+url);
  };
  const result=await readOnlyAudit({accountId:ACCOUNT,token:TOKEN,fetcher});
  assert.deepEqual(result,{version:"production",sizeBytes:2048,bookmarkAvailable:true,apiGets:3});
  assert.equal(seen.length,3);
  for(const x of seen){
    assert.equal(x.method,"GET");
    assert.equal(x.auth,"Bearer "+TOKEN);
    assert.doesNotMatch(x.url,/query|restore|export|\/plos-db$/);
  }
});

test("AUDIT: partial inventories and failed Cloudflare API requests fail closed",async()=>{
  const fetcher=async()=>ok([{name:"plos-db",uuid:PROD}]);
  await assert.rejects(()=>readOnlyAudit({accountId:ACCOUNT,token:TOKEN,fetcher}),/Expected one/);
  await assert.rejects(()=>readOnlyAudit({accountId:ACCOUNT,token:"Bearer "+TOKEN,fetcher}),/malformed/);
  const denied=async()=>response({errors:[{message:"secret response not to log"}]},403);
  await assert.rejects(()=>readOnlyAudit({accountId:ACCOUNT,token:TOKEN,fetcher:denied}),/HTTP 403/);
});

test("AUDIT: paginated listings are combined, never accepted without both D1 identities",async()=>{
  const seen=[];
  const fetcher=async(url)=>{
    const u=new URL(url);seen.push(u);
    if(u.searchParams.has("page")){
      const n=u.searchParams.get("page");
      return response({success:true,result:n==="1"?[inventory[0]]:[inventory[1]],result_info:{total_pages:2}});
    }
    if(u.pathname.endsWith("/time_travel/bookmark"))return ok({bookmark});
    return ok({name:"plos-db-staging",uuid:STAGE,version:"production"});
  };
  const result=await readOnlyAudit({accountId:ACCOUNT,token:TOKEN,fetcher});
  assert.equal(result.apiGets,4);
  assert.equal(seen.filter(x=>x.searchParams.has("page")).length,2);
});
