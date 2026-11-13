import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { verifyCommittedDiff } from "../scripts/agent-commit-policy.mjs";
test("committed diff verifies exact allowlisted commit and rejects forbidden paths",()=>{
 const dir=mkdtempSync(join(tmpdir(),"life-os-commit-"));
 const git=(...args)=>execFileSync("git",args,{cwd:dir,encoding:"utf8"}).trim();
 try{
  git("init");git("config","user.email","test@example.invalid");git("config","user.name","CI");
  mkdirSync(join(dir,"docs"));writeFileSync(join(dir,"docs","safe.md"),"base");
  git("add",".");git("commit","-m","base");const base=git("rev-parse","HEAD");
  const manifest={schema_version:1,enabled:false,task_id:"docs-task-001",base_sha:base,mode:"dry-run",allowed_paths:["docs/safe.md"]};
  writeFileSync(join(dir,"docs","safe.md"),"changed");
  git("add",".");git("commit","-m","allowed");const good=git("rev-parse","HEAD");
  assert.equal(verifyCommittedDiff(dir,manifest,good).ok,true);
  assert.throws(()=>verifyCommittedDiff(dir,manifest,base),/No commit changes/);
  writeFileSync(join(dir,"docs","extra.md"),"not allowed");
  git("add",".");git("commit","-m","outside");const bad=git("rev-parse","HEAD");
  assert.equal(verifyCommittedDiff(dir,manifest,bad).ok,false);
  symlinkSync("safe.md",join(dir,"docs","link.md"));
  git("add",".");git("commit","-m","link");const link=git("rev-parse","HEAD");
  assert.throws(()=>verifyCommittedDiff(dir,{...manifest,allowed_paths:["docs/safe.md","docs/extra.md","docs/link.md"]},link),/symlink or gitlink/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
