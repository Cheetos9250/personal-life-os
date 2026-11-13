// Local Git working-tree inspection for offline dry-run; never runs checkout or writes.
import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { resolve, sep } from "node:path";
function git(cwd,args){return execFileSync("git",args,{cwd,encoding:"utf8",timeout:10000,maxBuffer:1024*1024});}
export function collectGitChanges(cwd,baseSha){
 if(!/^[a-f0-9]{40}$/.test(baseSha||""))throw Error("Invalid base SHA");
 const root=git(cwd,["rev-parse","--show-toplevel"]).trim();
 const actual=git(root,["rev-parse","--verify",baseSha+"^{commit}"]).trim();
 if(actual!==baseSha)throw Error("Base SHA mismatch");
 const entries=git(root,["diff","--name-status","-z","--find-renames",baseSha,"--"]).split("\0");
 const changed=new Set();
 for(let i=0;i<entries.length-1;){
  const status=entries[i++];
  if(!/^(?:[ACDMRTUXB]|R\d{1,3}|C\d{1,3})$/.test(status))throw Error("Unknown Git diff status");
  const first=entries[i++];
  if(!first)throw Error("Malformed Git diff");
  changed.add(first);
  if(status.startsWith("R")||status.startsWith("C")){
   const second=entries[i++];
   if(!second)throw Error("Malformed Git rename/copy");
   changed.add(second);
  }
 }
 const untracked=git(root,["ls-files","--others","--exclude-standard","-z"]).split("\0").filter(Boolean);
 for(const file of untracked)changed.add(file);
 if(changed.size===0)throw Error("No local Git changes");
 for(const file of changed){
  const absolute=resolve(root,file);
  if(!absolute.startsWith(root+sep))throw Error("Path outside repository");
  try{if(lstatSync(absolute).isSymbolicLink())throw Error("Symlink changed path forbidden");}
  catch(e){if(e.code!=="ENOENT")throw e;}
 }
 return [...changed].sort();
}
