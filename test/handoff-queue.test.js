import test from "node:test";
import assert from "node:assert/strict";
import { chooseNextTask } from "../scripts/handoff-queue.mjs";
const sha="a".repeat(40);
const pr=(number,passing,checks=[])=>({number,sha,head:"test/branch",passing,checks});
test("queue refuses to infer tasks from titles or green CI",()=>{
 assert.equal(chooseNextTask([pr(3,true),pr(4,false)]).kind,"manual-review");
});
test("queue triages confirmed failure without authorizing branch edits",()=>{
 const failure=[{status:"completed",conclusion:"failure"}];
 const selected=chooseNextTask([pr(9,false,failure),pr(4,false,failure),pr(2,true,failure)]);
 assert.deepEqual({kind:selected.kind,pr:selected.pr,sha:selected.sha},{kind:"triage",pr:4,sha});
 assert.match(selected.reason,/do not automatically modify/);
});
test("queue fails closed for invalid inputs and ignores malformed records",()=>{
 assert.throws(()=>chooseNextTask(null),TypeError);
 assert.equal(chooseNextTask([{number:1,sha:"invalid",head:"x",passing:false,checks:[{status:"completed",conclusion:"failure"}]}]).kind,"manual-review");
});
