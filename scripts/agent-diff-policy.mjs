// Offline-only final-diff scope check; never runs git, executes code, or modifies files.
import { validateManifest } from "./agent-manifest.mjs";

export function validateFinalDiff(manifest, changedPaths) {
 const scope=validateManifest(manifest);
 if(!scope.ok)return {ok:false,errors:["Invalid manifest",...scope.errors]};
 if(!Array.isArray(changedPaths)||changedPaths.length===0)return {ok:false,errors:["No changed paths supplied"]};
 if(changedPaths.length>1000)return {ok:false,errors:["Changed path limit exceeded"]};
 const allowed=new Set(manifest.allowed_paths);
 const errors=[];
 for(const path of changedPaths){
  if(typeof path!=="string"||!allowed.has(path))errors.push("Changed path outside manifest allowlist");
 }
 if(new Set(changedPaths).size!==changedPaths.length)errors.push("Duplicate changed paths");
 return {ok:errors.length===0,errors};
}
