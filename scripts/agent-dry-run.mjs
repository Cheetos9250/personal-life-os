#!/usr/bin/env node
// Pure local dry-run: validates task scope, never executes task commands.
import { readFileSync } from "node:fs";
import { validateManifest } from "./agent-manifest.mjs";
const file=process.argv[2];
if(!file){console.error("Usage: node scripts/agent-dry-run.mjs <manifest.json>");process.exitCode=2;}
else {
 try {
  const raw=readFileSync(file,"utf8");
  if(raw.length>16384)throw Error("Manifest exceeds 16 KiB");
  const input=JSON.parse(raw);
  const result=validateManifest(input);
  if(!result.ok){console.error("REJECTED: "+result.errors.join("; "));process.exitCode=1;}
  else console.log("VALID DRY-RUN ONLY: "+input.task_id+" at "+input.base_sha+"; no code execution, GitHub writes, or AI calls.");
 }catch(error){console.error("REJECTED: "+error.message);process.exitCode=1;}
}
