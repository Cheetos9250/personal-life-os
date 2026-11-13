import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {inspectD1Resources,renderStagingConfig} from "../scripts/staging-resource-guard.mjs";
import {validateStagingUrl,runStagingSmoke} from "../scripts/staging-smoke.mjs";

const prod="00000000-0000-4000-8000-000000000001";
const stage="00000000-0000-4000-8000-000000000002";
const resources=[{name:"plos-db",uuid:prod},{name:"plos-db-staging",uuid:stage}];
const conf=readFileSync("wrangler.toml","utf8");
const workflow=readFileSync(".github/workflows/deploy-staging.yml","utf8");

test("STAGING: exact verified D1 names and distinct UUIDs",()=>{
  const result=inspectD1Resources(resources);
  assert.deepEqual(result,{production:prod,stage});
});

test("STAGING: missing DB is explicitly blocked unless creation allowed",()=>{
  const onlyProd=[resources[0]];
  assert.throws(()=>inspectD1Resources(onlyProd),/Staging D1 missing/);
  assert.deepEqual(inspectD1Resources(onlyProd,{allowMissing:true}),{production:prod,stage:null});
});

test("STAGING: never accept the production database as staging",()=>{
  assert.throws(()=>inspectD1Resources([{name:"plos-db",uuid:prod},
    {name:"plos-db-staging",uuid:prod}]),/MUST differ/);
  assert.throws(()=>inspectD1Resources([{name:"plos-db",uuid:prod},
    {name:"plos-db-staging",uuid:stage},{name:"plos-db-staging",uuid:stage}]),/Multiple staging/);
  assert.throws(()=>inspectD1Resources([{name:"plos-db-staging",uuid:stage}]),/Production D1/);
});

test("STAGING: invalid or malformed D1 listings are rejected",()=>{
  assert.throws(()=>inspectD1Resources({result:resources}),/array/);
  assert.throws(()=>inspectD1Resources([{name:"plos-db",uuid:"x"}]),/Production D1/);
  assert.throws(()=>inspectD1Resources([{name:"plos-db",uuid:prod},{name:"plos-db-staging",uuid:"nope"}]),/Invalid staging/);
  assert.throws(()=>inspectD1Resources([{name:"plos-db",uuid:prod},{name:"plos-db-staging"}]),/Unexpected/);
});

test("STAGING: standalone runtime cannot contain ANY production D1 binding or Notion source",()=>{
  const rendered=renderStagingConfig(conf,stage,prod);
  assert.match(rendered,/^name = "personal-life-os-staging"$/m);
  assert.match(rendered,/database_name = "plos-db-staging"\s+database_id = "00000000-0000-4000-8000-000000000002"/);
  assert.doesNotMatch(rendered,/database_name = "plos-db"|"__D1_DATABASE_ID__"|NOTION_TASK_DATA_SOURCE|15 0 \* \* \*/);
  assert.doesNotMatch(rendered,/^name = "personal-life-os"$/m);
  assert.match(rendered,/\[env.staging.triggers\]\s*crons = \[\]/);
  assert.match(rendered,/\[env.staging.assets\]/);
  assert.doesNotMatch(rendered,/__STAGING_D1_DATABASE_ID__/);
});

test("STAGING: runtime config cannot be generated using production UUID",()=>{
  assert.throws(()=>renderStagingConfig(conf,prod,prod),/overlapping D1/);
  assert.throws(()=>renderStagingConfig(conf,"not-uuid",prod),/Invalid/);
});

test("STAGING: URL allowlist excludes Production and malicious origins",()=>{
  assert.equal(validateStagingUrl("https://personal-life-os-staging.demo.workers.dev"),
    "https://personal-life-os-staging.demo.workers.dev");
  for(const u of ["https://personal-life-os.demo.workers.dev/",
    "http://personal-life-os-staging.demo.workers.dev/",
    "https://personal-life-os-staging.demo.workers.dev.evil.example/",
    "https://personal-life-os-staging.demo.workers.dev/api/today",
    "https://personal-life-os-staging.demo.workers.dev/?token=1"]) {
    assert.throws(()=>validateStagingUrl(u),/non-staging/);
  }
});

test("STAGING: workflow is manual-only, staging-environment-only and uses isolated secrets",()=>{
  assert.match(workflow,/^on:\s*\n\s*workflow_dispatch:/m);
  assert.doesNotMatch(workflow,/^\s*push:|^\s*pull_request:/m);
  assert.match(workflow,/inputs\.deploy_staging == true/);
  assert.match(workflow,/inputs\.create_staging_d1/);
  assert.match(workflow,/environment: staging/);
  assert.match(workflow,/secrets\.STAGING_CLOUDFLARE_API_TOKEN/);
  assert.match(workflow,/secrets\.STAGING_CLOUDFLARE_ACCOUNT_ID/);
  assert.match(workflow,/secrets\.STAGING_APP_PASSPHRASE/);
  assert.doesNotMatch(workflow,/secrets\.CLOUDFLARE_API_TOKEN[^A-Z_]|secrets\.APP_PASSPHRASE[^A-Z_]/);
  assert.match(workflow,/d1 migrations apply plos-db-staging --config wrangler\.staging\.runtime\.toml --env staging --remote/);
  assert.match(workflow,/wrangler deploy --config wrangler\.staging\.runtime\.toml --env staging/);
  assert.match(workflow,/wrangler secret put APP_PASSPHRASE --config wrangler\.staging\.runtime\.toml --env staging/);
});

function simulatedWorker({notionConfigured=false,guestReadable=false}={}) {
  const active=new Set(),history=[],seen=[];
  let next=0;
  return {seen,fetcher:async(url,init={})=>{
    const p=new URL(url).pathname;
    seen.push(p);
    const cookie=(init.headers||{}).cookie;
    const valid=active.has(cookie);
    const answer=(status,obj,headers={})=>new Response(JSON.stringify(obj),
      {status,headers:{"content-type":"application/json",...headers}});
    if(p==="/api/health") return answer(200,{ok:true,version:"staging"});
    if(p==="/api/login"){
      const body=JSON.parse(init.body||"{}");
      if(body.public_device!==true) return answer(400,{error:"wrong_mode"});
      const session="plos_session=mock-"+(++next);
      active.add(session);history.push(session);
      return answer(200,{ok:true,mode:"public"},
        {"set-cookie":session+"; Path=/; HttpOnly; Secure; SameSite=Strict"});
    }
    if(p==="/api/today")return answer(valid||guestReadable?200:401,valid||guestReadable?{date:"2026-11-12"}:{error:"login_required"});
    if(p==="/api/notion/status")return answer(valid?200:401,{configured:notionConfigured});
    if(p==="/api/logout"){
      if(!valid)return answer(401,{error:"not_authorized"});
      active.delete(cookie);return answer(200,{ok:true});
    }
    if(p==="/api/logout-all"){
      if(!valid)return answer(401,{error:"not_authorized"});
      active.clear();return answer(200,{ok:true});
    }
    return answer(404,{error:"not_found"});
  }};
}

test("STAGING: end-to-end synthetic smoke exercises revoke current and all",async()=>{
  const fake=simulatedWorker();
  const result=await runStagingSmoke("https://personal-life-os-staging.demo.workers.dev",
    "staging-only-demo-secret",fake.fetcher);
  assert.equal(result.ok,true);
  assert.equal(result.checks,10);
  assert.equal(fake.seen.filter(x=>x==="/api/login").length,2);
  assert.equal(fake.seen.filter(x=>x==="/api/today").length,5);
  assert.ok(fake.seen.includes("/api/notion/status"));
});

test("STAGING: smoke aborts if guest can read private data",async()=>{
  const fake=simulatedWorker({guestReadable:true});
  await assert.rejects(()=>runStagingSmoke("https://personal-life-os-staging.demo.workers.dev",
    "staging-only-demo-secret",fake.fetcher),/unauthenticated Today was readable/);
  assert.equal(fake.seen.includes("/api/login"),false);
});

test("STAGING: smoke aborts if Notion is connected without isolation",async()=>{
  const fake=simulatedWorker({notionConfigured:true});
  await assert.rejects(()=>runStagingSmoke("https://personal-life-os-staging.demo.workers.dev",
    "staging-only-demo-secret",fake.fetcher),/NOT be connected to production Notion/);
});

test("STAGING: smoke refuses weak/missing passphrase before contacting Worker",async()=>{
  const fake=simulatedWorker();
  await assert.rejects(()=>runStagingSmoke("https://personal-life-os-staging.demo.workers.dev",
    "short",fake.fetcher),/Missing staging-only passphrase/);
  assert.equal(fake.seen.length,0);
});
