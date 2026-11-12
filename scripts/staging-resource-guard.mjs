#!/usr/bin/env node
// Fail-closed Cloudflare D1 resource guard; accepts only an isolated staging DB.
// This file never calls the network or mutates Cloudflare resources.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROD_NAME="plos-db";
const STAGING_NAME="plos-db-staging";

export function inspectD1Resources(resources,{allowMissing=false}={}) {
  if (!Array.isArray(resources)) throw Error("D1 list must be an array");
  for (const x of resources) {
    if (!x || typeof x.name!=="string" || typeof x.uuid!=="string") {
      throw Error("Unexpected D1 listing shape");
    }
  }
  const named=name=>resources.filter(x=>x.name===name);
  const prod=named(PROD_NAME),stage=named(STAGING_NAME);
  if(prod.length!==1 || !UUID.test(prod[0].uuid)) throw Error("Production D1 identity unavailable or ambiguous");
  if(stage.length>1) throw Error("Multiple staging D1 databases found");
  if(!stage.length) {
    if(!allowMissing) throw Error("Staging D1 missing; creation requires explicit workflow input");
    return {stage:null,production:prod[0].uuid};
  }
  if(!UUID.test(stage[0].uuid)) throw Error("Invalid staging D1 UUID");
  if(stage[0].uuid.toLowerCase()===prod[0].uuid.toLowerCase()) throw Error("Staging D1 MUST differ from production");
  return {stage:stage[0].uuid,production:prod[0].uuid};
}

export function renderStagingConfig(config,stageId,prodId) {
  if(!UUID.test(stageId) || !UUID.test(prodId) || stageId.toLowerCase()===prodId.toLowerCase())
    throw Error("Invalid or overlapping D1 IDs");
  const marker="\n[env.staging]";
  const splitAt=config.indexOf(marker);
  if(splitAt<0 || config.indexOf(marker,splitAt+1)!==-1)
    throw Error("Exactly one staging environment is required");
  const prod=config.slice(0,splitAt);
  const staging=config.slice(splitAt+1);
  // The source may include Production config for reference, but the generated
  // staging runtime config must not. The output starts as a staging-only Worker.
  if(!/^name = "personal-life-os"$/m.test(prod) ||
     !/^\[\[d1_databases\]\]$/m.test(prod) ||
     !/^database_name = "plos-db"$/m.test(prod) ||
     !/^database_id = "__D1_DATABASE_ID__"$/m.test(prod))
    throw Error("Unexpected Production config layout");
  const required=[
    /^\[env\.staging\]$/m,
    /^name = "personal-life-os-staging"$/m,
    /^\[env\.staging\.assets\]$/m,
    /^\[\[env\.staging\.d1_databases\]\]$/m,
    /^database_name = "plos-db-staging"$/m,
    /^database_id = "__STAGING_D1_DATABASE_ID__"$/m,
    /^\[env\.staging\.triggers\]\s*^crons = \[\]$/m,
    /^\[env\.staging\.ai\]$/m,
    /^\[env\.staging\.vars\]$/m
  ];
  if(!required.every(pattern=>pattern.test(staging)))
    throw Error("Incomplete or unsafe Staging config");
  if(staging.split("__STAGING_D1_DATABASE_ID__").length!==2)
    throw Error("Staging UUID placeholder missing or repeated");
  if(staging.includes(stageId)||staging.includes(prodId))
    throw Error("Database UUID already in template");
  const clean=staging.split("\n").filter(line=>!line.trimStart().startsWith("#")).join("\n");
  if(/^\s*(NOTION_TASK_DATA_SOURCE|NOTION_READ_TOKEN|APP_PASSPHRASE|AUTH_MODE)\s*=/m.test(clean))
    throw Error("Staging must not carry Notion or auth secrets");
  const compat=prod.match(/^compatibility_date\s*=\s*"(\d{4}-\d{2}-\d{2})"$/m)?.[1];
  if(!compat || !/^main = "src\/worker.js"$/m.test(prod))
    throw Error("Unexpected Worker entrypoint/compatibility date");
  const standalone=[
    'name = "personal-life-os-staging"',
    'main = "src/worker.js"',
    'compatibility_date = "'+compat+'"',
    'workers_dev = true',
    '',
    clean.replace("__STAGING_D1_DATABASE_ID__",stageId)
  ].join("\n").trim()+"\n";
  if(standalone.includes('database_name = "plos-db"') ||
     standalone.includes("__D1_DATABASE_ID__") ||
     standalone.includes("NOTION_TASK_DATA_SOURCE") ||
     standalone.includes('15 0 * * *'))
    throw Error("SECURITY: Production config leaked into Staging runtime");
  return standalone;
}

const direct=process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(direct) {
  if(process.argv.includes("--fixture")) {
    const config=readFileSync("wrangler.toml","utf8");
    const data=renderStagingConfig(config,
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000001");
    writeFileSync("wrangler.staging.preflight.toml",data);
    console.log("Wrote STAGING-ONLY dry-run config with synthetic UUID");
    process.exit(0);
  }
  const [,,listPath, ...args]=process.argv;
  if(!listPath) throw Error("Usage: staging-resource-guard.mjs D1_LIST.json [--allow-missing] [--runtime-file FILE] [--source FILE]");
  const allowMissing=args.includes("--allow-missing");
  const opt=(key,def)=>{const i=args.indexOf(key);return i<0?def:args[i+1]};
  const data=JSON.parse(readFileSync(listPath,"utf8"));
  const {stage,production}=inspectD1Resources(data,{allowMissing});
  if(!stage) {
    process.stdout.write("STAGING_MISSING\n");
  } else {
    const runtime=opt("--runtime-file",null);
    if(runtime) {
      const original=readFileSync(opt("--source","wrangler.toml"),"utf8");
      writeFileSync(runtime,renderStagingConfig(original,stage,production));
    }
    process.stdout.write("STAGING_VERIFIED\n");
  }
}
