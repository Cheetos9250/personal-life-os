import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=readFileSync(new URL("../.github/workflows/staging-cpu-analytics.yml",import.meta.url),"utf8");
test("CPU workflow: manual and staging-only, separate Analytics Read token, fixed reviewed SHA",()=>{
  for(const r of [
    /workflow_dispatch:/,/inspect_staging_cpu:/,/default: false/,
    /github.ref == 'refs\/heads\/main'/,
    /inputs.inspect_staging_cpu == true/,
    /environment: staging/,
    /STAGING_CLOUDFLARE_ANALYTICS_TOKEN:/,
    /node --test test\/staging-cpu-analytics\.test\.js/,
    /ref: 454c6743f106f62b858b6894067d2973dceb5945/,
  ])assert.match(src,r);
  assert.doesNotMatch(src,/\bon:\s*\n\s+push:/);
  assert.doesNotMatch(src,/secrets.STAGING_CLOUDFLARE_API_TOKEN|secrets.CLOUDFLARE_API_TOKEN|wrangler deploy|\/time_travel\/restore/);
});
