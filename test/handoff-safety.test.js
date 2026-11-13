import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const file=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");

test("handoff workflow remains read-only and cannot deploy",()=>{
 const y=file(".github/workflows/life-os-handoff.yml");
 assert.match(y,/contents: read/);
 assert.match(y,/actions: read/);
 assert.match(y,/pull-requests: read/);
 assert.doesNotMatch(y,/contents: write|pull-requests: write|wrangler|deploy-production|merge_pull_request|ANTHROPIC_API_KEY/);
 assert.match(y,/workflow_dispatch:/);
 assert.match(y,/upload-artifact@v4/);
});
test("handoff generator only reads GitHub APIs and emits artifact",()=>{
 const js=file("scripts/generate-handoff.mjs");
 assert.match(js,/\/pulls\?state=open/);
 assert.match(js,/head_sha=/);
 assert.match(js,/page=\"\+page/);
 assert.match(js,/pagination limit exceeded/);
 assert.match(js,/run\.created_at/);
 assert.match(js,/expectedWorkflows/);
 assert.match(js,/check\.path===path/);
 assert.match(js,/run\.path/);
 assert.match(js,/NOT VERIFIED \/ NOT PASSING/);
 assert.match(js,/PR titles are untrusted/);
 assert.match(js,/writeFileSync\(/);
 assert.doesNotMatch(js,/method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/);
 assert.match(js,/Never merge, deploy/);
});
