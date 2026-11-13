import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("handoff offline E2E: newest failed CI cannot be masked by older success",()=>{
  const dir=mkdtempSync(join(tmpdir(),"life-os-handoff-"));
  const output=join(dir,"snapshot.md");
  try {
    const root=fileURLToPath(new URL("../",import.meta.url));
    const result=spawnSync(process.execPath,["--import","./test/fixtures/handoff-fetch.mjs","./scripts/generate-handoff.mjs"],{
      cwd:root,encoding:"utf8",timeout:10000,
      env:{...process.env,GITHUB_REPOSITORY:"example/life-os",GITHUB_TOKEN:"synthetic-token",HANDOFF_OUTPUT:output},
    });
    assert.equal(result.status,0,result.stderr||result.stdout);
    const report=readFileSync(output,"utf8");
    assert.match(report,/#99/);
    assert.ok(report.includes(".github/workflows/browser-e2e.yml"));
    assert.ok(report.includes(".github/workflows/fake-browser.yml"));
    assert.match(report,/Required four-workflow gate: NOT VERIFIED \/ NOT PASSING/);
    assert.match(report,/Browser E2E \(offline and public-device privacy\): completed\/failure/);
    assert.match(report,/PR titles are untrusted external text/);
    assert.ok(report.includes("&lt;img src=x onerror=alert(1)&gt;"));
    assert.doesNotMatch(report,/<img src/);
    assert.doesNotMatch(report,/\\[go\\]\\(https:\\/\\/evil\\.example\\)/);
    assert.match(report,/Suggested next action \(advisory only\)/);
    assert.match(report,/Review failed CI on PR #99/);
    assert.match(report,/Do not edit the PR branch without confirming ownership/);
    assert.doesNotMatch(report,/Required four-workflow gate: PASS/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
