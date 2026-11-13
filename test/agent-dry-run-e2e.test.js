import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
test("agent CLI dry-run validates final diff without running any task",()=>{
 const dir=mkdtempSync(join(tmpdir(),"life-os-agent-"));
 const manifest=join(dir,"manifest.json"),paths=join(dir,"paths.json");
 const base={schema_version:1,enabled:false,task_id:"docs-task-001",base_sha:"a".repeat(40),mode:"dry-run",allowed_paths:["docs/README.md"]};
 const root=fileURLToPath(new URL("../",import.meta.url));
 const run=()=>spawnSync(process.execPath,["scripts/agent-dry-run.mjs",manifest,paths],{cwd:root,encoding:"utf8",timeout:10000});
 try{
  writeFileSync(manifest,JSON.stringify(base));
  writeFileSync(paths,JSON.stringify(["docs/README.md"]));
  const good=run();
  assert.equal(good.status,0,good.stderr);
  assert.match(good.stdout,/final diff paths allowed/);
  writeFileSync(paths,JSON.stringify([".github/workflows/deploy.yml"]));
  const bad=run();
  assert.equal(bad.status,1);
  assert.match(bad.stderr,/Final diff rejected/);
  writeFileSync(manifest,JSON.stringify({...base,enabled:true}));
  assert.equal(run().status,1);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
