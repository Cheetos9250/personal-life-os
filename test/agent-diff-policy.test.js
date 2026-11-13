import test from "node:test";
import assert from "node:assert/strict";
import { validateFinalDiff } from "../scripts/agent-diff-policy.mjs";
const manifest={schema_version:1,enabled:false,task_id:"docs-task-001",base_sha:"a".repeat(40),mode:"dry-run",allowed_paths:["docs/README.md","test/agent.test.js"]};
test("offline final diff permits only explicitly listed files",()=>{
 assert.equal(validateFinalDiff(manifest,["docs/README.md"]).ok,true);
 assert.equal(validateFinalDiff(manifest,["docs/README.md","test/agent.test.js"]).ok,true);
});
test("offline final diff rejects unauthorized, ambiguous and empty changes",()=>{
 for(const paths of [[],[".github/workflows/deploy.yml"],["docs/README.md","src/auth.js"],["docs/README.md/../secrets"],["docs/README.md","docs/README.md"],[null],["docs/README.md","test/AGENT.test.js"]]){
  assert.equal(validateFinalDiff(manifest,paths).ok,false,JSON.stringify(paths));
 }
 assert.equal(validateFinalDiff(manifest,null).ok,false);
});
test("offline final diff refuses malformed or enabled manifest",()=>{
 assert.equal(validateFinalDiff({...manifest,enabled:true},["docs/README.md"]).ok,false);
 assert.equal(validateFinalDiff({...manifest,base_sha:"main"},["docs/README.md"]).ok,false);
});
