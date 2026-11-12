import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=readFileSync(new URL("../.github/workflows/staging-cpu-analytics-readonly.yml",import.meta.url),"utf8");
test("CPU audit workflow is manual, opt-in, default branch and uses separate Analytics Read credentials",()=>{
  for(const regex of [
    /workflow_dispatch:/,
    /query_staging_cpu:/,
    /default: false/,
    /github.ref == 'refs\/heads\/main'/,
    /inputs.query_staging_cpu == true/,
    /environment: staging/,
    /contents: read/,
    /STAGING_CLOUDFLARE_ANALYTICS_TOKEN/,
    /STAGING_CLOUDFLARE_ACCOUNT_ID/,
    /node --test test\/staging-cpu-analytics.test.js/,
  ]) assert.match(src,regex);
  assert.doesNotMatch(src,/\n\s+push:/);
  assert.doesNotMatch(src,/D1_WRITE|CLOUDFLARE_API_TOKEN:|wrangler deploy|d1 migrations/);
  const sha=src.match(/ref: ([a-f0-9]{40})/);
  assert.ok(sha);
  assert.equal(sha[1],"43ea5a1d9cd96e1ec7167f7d77a8f4b147af6baa");
});
