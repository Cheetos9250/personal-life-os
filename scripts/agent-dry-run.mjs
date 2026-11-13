#!/usr/bin/env node
// Pure local dry-run: validates task scope, never executes task commands.
import { readFileSync } from "node:fs";
import { validateManifest } from "./agent-manifest.mjs";
import { validateFinalDiff } from "./agent-diff-policy.mjs";
import { collectGitChanges } from "./agent-git-diff.mjs";
const file=process.argv[2];
const diffFile=process.argv[3];
const gitMode=diffFile==="--git";
if(!file){console.error("Usage: node scripts/agent-dry-run.mjs <manifest.json> [changed-paths.json|--git]");process.exitCode=2;}
else {
 try {
  const raw=readFileSync(file,"utf8");
  if(raw.length>16384)throw Error("Manifest exceeds 16 KiB");
  const input=JSON.parse(raw);
  const result=validateManifest(input);
  if(!result.ok){console.error("REJECTED: "+result.errors.join("; "));process.exitCode=1;}
  else {
   if(diffFile){
    let paths;
    if(gitMode)paths=collectGitChanges(process.cwd(),input.base_sha);
    else {
     const diffRaw=readFileSync(diffFile,"utf8");
     if(diffRaw.length>65536)throw Error("Changed-path input exceeds 64 KiB");
     paths=JSON.parse(diffRaw);
    }
    const diff=validateFinalDiff(input,paths);
    if(!diff.ok)throw Error("Final diff rejected: "+diff.errors.join("; "));
   }
   console.log("VALID DRY-RUN ONLY: "+input.task_id+" at "+input.base_sha+"; "+(diffFile?"final diff paths allowed (source: "+(gitMode?"local Git":"caller JSON")+"); ":"")+"no code execution, GitHub writes, or AI calls.");
  }
 }catch(error){console.error("REJECTED: "+error.message);process.exitCode=1;}
}
