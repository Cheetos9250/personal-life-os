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
  if(!config.includes('name = "personal-life-os-staging"') ||
     !config.includes('database_name = "plos-db-staging"') ||
     !config.includes('crons = []')) throw Error("Staging config isolation not proven");
  const placeholder="__STAGING_D1_DATABASE_ID__";
  if(config.split(placeholder).length!==2) throw Error("Staging UUID placeholder missing or repeated");
  if(config.includes('database_id = "'+stageId+'"')) throw Error("Staging UUID already used elsewhere");
  return config.replace(placeholder,stageId);
}

const direct=process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(direct) {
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
