// Offline task manifest validation. This module NEVER runs commands or writes code.
const SHA=/^[a-f0-9]{40}$/;
const TASK_ID=/^[a-z][a-z0-9-]{2,63}$/;
const SAFE_PATH=/^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*\\)[a-zA-Z0-9._/-]+$/;
// Safety-default scope for the disabled-only prototype. A future agent must
// also sandbox executable tests and verify the final diff before any writes.
const BLOCKED=[
 /^\.git/, /^migrations(?:\/|$)/, /^wrangler(?:\.|$)/,
 /^\.env(?:\.|$)/, /^\.dev\.vars(?:\.|$)/,
 /^(?:\.npmrc|\.nvmrc|\.node-version)$/,
 /^(?:package(?:-lock)?|npm-shrinkwrap)\.json$/,
 /^scripts\//,
 /^src\/(?:auth|session|store|worker|accounts|notion|extract|reprocess)\.js$/,
 /^public\/(?:app|balances|offline-queue|sw)\.js$/,
];
export function validateManifest(input){
 const errors=[];
 if(!input||typeof input!=="object"||Array.isArray(input))return {ok:false,errors:["Manifest must be an object"]};
 if(input.schema_version!==1)errors.push("schema_version must equal 1");
 if(input.enabled!==false)errors.push("enabled must be false for dry-run");
 if(!TASK_ID.test(input.task_id||""))errors.push("Invalid task_id");
 if(!SHA.test(input.base_sha||""))errors.push("Invalid base_sha");
 if(input.mode!=="dry-run")errors.push("Only dry-run mode is supported");
 if(!Array.isArray(input.allowed_paths)||input.allowed_paths.length<1||input.allowed_paths.length>20)errors.push("allowed_paths must contain 1–20 entries");
 else {
  for(const path of input.allowed_paths){
   if(typeof path!=="string"||!SAFE_PATH.test(path)||BLOCKED.some(re=>re.test(path)))errors.push("Unsafe allowed_path");
  }
  if(new Set(input.allowed_paths).size!==input.allowed_paths.length)errors.push("Duplicate allowed_path");
 }
 if(Object.keys(input).some(k=>!["schema_version","enabled","task_id","base_sha","mode","allowed_paths"].includes(k)))errors.push("Unknown manifest field");
 return {ok:errors.length===0,errors};
}
