import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { verifyCommittedDiff, verifyLocalRef } from "../scripts/agent-commit-policy.mjs";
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

test("committed diff accounts for both rename paths and executable mode changes",()=>{
 const dir=mkdtempSync(join(tmpdir(),"life-os-rename-"));
 const git=(...args)=>execFileSync("git",args,{cwd:dir,encoding:"utf8"}).trim();
 try{
  git("init");git("config","user.email","test@example.invalid");git("config","user.name","CI");
  mkdirSync(join(dir,"docs"));writeFileSync(join(dir,"docs","before.md"),"same content");
  git("add",".");git("commit","-m","base");const base=git("rev-parse","HEAD");
  const manifest={schema_version:1,enabled:false,task_id:"docs-task-001",base_sha:base,mode:"dry-run",allowed_paths:["docs/before.md","docs/after.md"]};
  git("mv","docs/before.md","docs/after.md");git("commit","-m","rename");const renamed=git("rev-parse","HEAD");
  const result=verifyCommittedDiff(dir,manifest,renamed);
  assert.equal(result.ok,true,JSON.stringify(result.errors));
  assert.deepEqual(result.changedPaths,["docs/before.md","docs/after.md"]);
  assert.equal(verifyCommittedDiff(dir,{...manifest,allowed_paths:["docs/after.md"]},renamed).ok,false);
  git("update-index","--chmod=+x","docs/after.md");git("commit","-m","mode");const mode=git("rev-parse","HEAD");
  const modeResult=verifyCommittedDiff(dir,manifest,mode);
  assert.equal(modeResult.ok,true,JSON.stringify(modeResult.errors));
  assert.ok(modeResult.changedPaths.includes("docs/after.md"));
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test("local branch ref must equal the reviewed commit SHA",()=>{
 const dir=mkdtempSync(join(tmpdir(),"life-os-ref-"));
 const git=(...args)=>execFileSync("git",args,{cwd:dir,encoding:"utf8"}).trim();
 try{
  git("init");git("config","user.email","test@example.invalid");git("config","user.name","CI");
  mkdirSync(join(dir,"docs"));writeFileSync(join(dir,"docs","safe.md"),"base");
  git("add",".");git("commit","-m","base");const base=git("rev-parse","HEAD");
  git("branch","agent/test-task");
  writeFileSync(join(dir,"docs","safe.md"),"new");
  git("add",".");git("commit","-m","change");const head=git("rev-parse","HEAD");
  const manifest={schema_version:1,enabled:false,task_id:"docs-task-001",base_sha:base,mode:"dry-run",allowed_paths:["docs/safe.md"]};
  assert.throws(()=>verifyLocalRef(dir,manifest,head,"refs/heads/agent/test-task"),/differs from reviewed SHA/);
  git("branch","-f","agent/test-task",head);
  assert.equal(verifyLocalRef(dir,manifest,head,"refs/heads/agent/test-task").ok,true);
  assert.throws(()=>verifyLocalRef(dir,manifest,head,"refs/heads/../main"),/Invalid local branch ref/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
