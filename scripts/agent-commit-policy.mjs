// Read-only commit tree verification; only checks exact committed changes.
import { execFileSync } from "node:child_process";
import { validateFinalDiff } from "./agent-diff-policy.mjs";
const SHA=/^[a-f0-9]{40}$/;
function git(cwd,args){return execFileSync("git",args,{cwd,encoding:"utf8",timeout:10000,maxBuffer:1024*1024}).trim();}
export function verifyCommittedDiff(cwd,manifest,headSha){
 if(!SHA.test(headSha||""))throw Error("Invalid head SHA");
 const base=manifest?.base_sha;
 if(!SHA.test(base||""))throw Error("Invalid base SHA");
 const root=git(cwd,["rev-parse","--show-toplevel"]);
 for(const sha of [base,headSha]){
  if(git(root,["rev-parse","--verify",sha+"^{commit}"])!==sha)throw Error("Commit SHA mismatch");
 }
 if(git(root,["merge-base",base,headSha])!==base)throw Error("Base must be an ancestor of head");
 if(base===headSha)throw Error("No commit changes");
 const raw=execFileSync("git",["diff","--raw","-z","--no-abbrev","--find-renames",base,headSha,"--"],{cwd:root,timeout:10000,maxBuffer:1024*1024}).toString("utf8");
 const parts=raw.split("\0");const changed=[];let i=0;
 while(i<parts.length-1){
  const meta=parts[i++];
  const match=/^:(\d{6}) (\d{6}) [a-f0-9]{40} [a-f0-9]{40} ([A-Z])\d*$/.exec(meta);
  if(!match)throw Error("Malformed committed Git diff");
  const first=parts[i++];
  if(!first)throw Error("Missing committed diff path");
  changed.push(first);
  if(match[3]==="R"||match[3]==="C"){
   const second=parts[i++];
   if(!second)throw Error("Missing rename destination");
   changed.push(second);
  }
  if(["120000","160000"].includes(match[1])||["120000","160000"].includes(match[2]))throw Error("Committed symlink or gitlink forbidden");
 }
 const scope=validateFinalDiff(manifest,changed);
 return {...scope,headSha,baseSha:base,changedPaths:changed};
}

/**
 * Read-only ref check: require the local ref to resolve to the exact reviewed SHA.
 * This is not a remote GitHub verification or permission to push.
 */
export function verifyLocalRef(cwd,manifest,expectedSha,refName){
 if(typeof refName!=="string"||!/^refs\/heads\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(refName)||refName.includes("..")||refName.includes("//")||refName.endsWith(".lock"))throw Error("Invalid local branch ref");
 if(!SHA.test(expectedSha||""))throw Error("Invalid expected SHA");
 const root=git(cwd,["rev-parse","--show-toplevel"]);
 const resolved=git(root,["rev-parse","--verify",refName+"^{commit}"]);
 if(resolved!==expectedSha)throw Error("Local ref SHA differs from reviewed SHA");
 return verifyCommittedDiff(root,manifest,expectedSha);
}
