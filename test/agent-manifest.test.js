import test from "node:test";
import assert from "node:assert/strict";
import { validateManifest } from "../scripts/agent-manifest.mjs";
const valid={schema_version:1,enabled:false,task_id:"docs-task-001",base_sha:"a".repeat(40),mode:"dry-run",allowed_paths:["docs/README.md","test/agent.test.js"]};
test("agent manifest accepts only explicit disabled dry-run scope",()=>{
 assert.equal(validateManifest(valid).ok,true);
 for(const patch of [{enabled:true},{mode:"execute"},{base_sha:"main"},{task_id:"x"},{allowed_paths:[]},{unknown:"x"}]){
  assert.equal(validateManifest({...valid,...patch}).ok,false,JSON.stringify(patch));
 }
});
test("agent manifest rejects traversal, credentials and production-sensitive files",()=>{
 for(const path of ["../secrets",".github/workflows/deploy.yml","migrations/0010.sql","wrangler.toml",".env","src/auth.js","src/worker.js","public/app.js","docs/../../x","docs\\foo"]){
  assert.equal(validateManifest({...valid,allowed_paths:[path]}).ok,false,path);
 }
});
test("agent manifest rejects malformed and duplicate scopes",()=>{
 assert.equal(validateManifest(null).ok,false);
 assert.equal(validateManifest({...valid,allowed_paths:["docs/a.md","docs/a.md"]}).ok,false);
});

test("agent manifest blocks Git control files, dependency scripts and session/financial internals",()=>{
 for(const path of [".git/config",".github"," .git/config".trim(),".gitmodules",".gitattributes","package.json","package-lock.json","npm-shrinkwrap.json",".npmrc","scripts/agent-dry-run.mjs","src/session.js","src/store.js","src/accounts.js","src/notion.js","public/sw.js","public/balances.js"]){
  assert.equal(validateManifest({...valid,allowed_paths:[path]}).ok,false,path);
 }
 assert.equal(validateManifest({...valid,allowed_paths:["src/core/normalize.js"]}).ok,true);
});
