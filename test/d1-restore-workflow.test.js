import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=readFileSync(new URL("../.github/workflows/d1-restore-disposable.yml",import.meta.url),"utf8");
test("D1 manual workflow: default branch, explicit owner opt-in, isolated staging environment, immutable review SHA",()=>{
  for(const p of [
    /workflow_dispatch:/,
    /approve_disposable_d1_restore:/,
    /default: false/,
    /github\.ref == 'refs\/heads\/main'/,
    /inputs\.approve_disposable_d1_restore == true/,
    /environment: staging/,
    /permissions:\s+contents: read/,
    /ref: [0-9a-f]{40}/,
    /node --test test\/d1-time-travel-rehearsal\.test\.js/,
    /D1_RESTORE_DRILL_APPROVED: "true"/,
  ]) assert.match(src,p);
  assert.doesNotMatch(src,/\bon:\s*\n\s+push:/);
  assert.doesNotMatch(src,/wrangler\s+deploy|d1 time-travel restore\s+plos-db\b|d1 delete\s+plos-db\b/);
  const p=src.match(/ref: ([a-f0-9]{40})/);
  assert.equal(p[1],"69f5fa4a5ef683ce8adc00705a3e9d22757fceab");
});
