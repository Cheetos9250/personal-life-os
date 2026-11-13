import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { collectGitChanges } from "../scripts/agent-git-diff.mjs";
test("Git collector sees tracked edits, renames, untracked files and blocks symlinks",()=>{
 const dir=mkdtempSync(join(tmpdir(),"life-os-git-"));
 const git=(...args)=>execFileSync("git",args,{cwd:dir,encoding:"utf8"}).trim();
 try{
  git("init");git("config","user.email","test@example.invalid");git("config","user.name","CI");
  mkdirSync(join(dir,"docs"));
  writeFileSync(join(dir,"docs","old.md"),"old");
  writeFileSync(join(dir,"docs","edit.md"),"old");
  git("add",".");git("commit","-m","base");
  const sha=git("rev-parse","HEAD");
  writeFileSync(join(dir,"docs","edit.md"),"changed");
  renameSync(join(dir,"docs","old.md"),join(dir,"docs","new.md"));
  git("add","-A");
  writeFileSync(join(dir,"docs","extra.md"),"new");
  const paths=collectGitChanges(dir,sha);
  for(const path of ["docs/old.md","docs/new.md","docs/edit.md","docs/extra.md"])assert.ok(paths.includes(path),path);
  assert.throws(()=>collectGitChanges(dir,"main"),/Invalid base SHA/);
  symlinkSync("edit.md",join(dir,"docs","link.md"));
  assert.throws(()=>collectGitChanges(dir,sha),/Symlink/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test("Git collector rejects deleted symlinks based on base commit mode",()=>{
 const dir=mkdtempSync(join(tmpdir(),"life-os-git-mode-"));
 const git=(...args)=>execFileSync("git",args,{cwd:dir,encoding:"utf8"}).trim();
 try{
  git("init");git("config","user.email","test@example.invalid");git("config","user.name","CI");
  mkdirSync(join(dir,"docs"));
  writeFileSync(join(dir,"docs","target.md"),"safe");
  symlinkSync("target.md",join(dir,"docs","link.md"));
  git("add",".");git("commit","-m","base");
  const sha=git("rev-parse","HEAD");
  rmSync(join(dir,"docs","link.md"));
  assert.throws(()=>collectGitChanges(dir,sha),/Symlink or gitlink mode forbidden/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test("Git collector rejects a symlink in an ancestor directory",()=>{
 const dir=mkdtempSync(join(tmpdir(),"life-os-ancestor-"));
 const git=(...args)=>execFileSync("git",args,{cwd:dir,encoding:"utf8"}).trim();
 try{
  git("init");git("config","user.email","test@example.invalid");git("config","user.name","CI");
  mkdirSync(join(dir,"docs"));mkdirSync(join(dir,"docs","nested"));
  writeFileSync(join(dir,"docs","nested","base.md"),"base");
  git("add",".");git("commit","-m","base");const sha=git("rev-parse","HEAD");
  renameSync(join(dir,"docs","nested"),join(dir,"external"));
  symlinkSync("../external",join(dir,"docs","nested"));
  writeFileSync(join(dir,"external","base.md"),"changed through symlink");
  // The changed tracked file is regular, but its parent directory is a symlink.
  assert.throws(()=>collectGitChanges(dir,sha),/Symlink path component forbidden/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
