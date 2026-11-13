import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");

test("production deployment requires explicit manual authorization", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /deploy_production:\s*\n/);
  assert.match(workflow, /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' && inputs\.deploy_production == true/);
  assert.match(workflow, /environment: production/);
});

test("production database must exist and must never be automatically created", () => {
  assert.match(workflow, /Production D1 plos-db not found; refusing to create or migrate/);
  assert.doesNotMatch(workflow, /wrangler d1 create\s+plos-db/);
  assert.match(workflow, /wrangler d1 migrations apply plos-db --remote/);
});

test("production changes fail closed without credentials and login secret", () => {
  assert.match(workflow, /Cloudflare credentials missing; refusing production deployment/);
  assert.match(workflow, /APP_PASSPHRASE must be set and at least 12 characters/);
});

test("D1 bookmark must be verified before any migration", () => {
  const bookmark = workflow.indexOf("Verify D1 Time Travel restore bookmark before migrating");
  const migration = workflow.indexOf("Apply migrations");
  assert.ok(bookmark > -1 && migration > bookmark);
  assert.match(workflow, /\/time_travel\/bookmark/);
  assert.match(workflow, /\.success == true and \(\.result\.bookmark/);
  assert.match(workflow, /D1 Time Travel bookmark unavailable; refusing migrations/);
  assert.doesNotMatch(workflow, /could not read time-travel bookmark/);
});

test("production smoke test rejects missing auth, 5xx, and transport failures", () => {
  assert.match(workflow, /CODE=\$\(curl --silent --show-error --max-time 15/);
  assert.match(workflow, /401\|403\) echo "Authentication boundary verified/);
  assert.match(workflow, /Expected 401 or 403 from unauthenticated/);
  assert.doesNotMatch(workflow, /case "\$CODE" in 200\)/);
});

test("production auth gate preserves passphrase mode but rejects partial Access config", () => {
  const passphrase = workflow.indexOf("Require production login secret before any D1 changes");
  const guard = workflow.indexOf("Validate authentication configuration before any D1 changes");
  const migration = workflow.indexOf("Apply migrations");
  assert.ok(passphrase > -1 && guard > passphrase && migration > guard);
  const gate = workflow.slice(guard, workflow.indexOf("Verify existing production D1 database", guard));
  assert.match(gate, /ACCESS_FIELDS=0/);
  assert.match(gate, /Passphrase login configured; Cloudflare Access not enabled/);
  assert.match(gate, /Complete Cloudflare Access configuration found/);
  assert.match(gate, /Partial Cloudflare Access configuration; refusing production changes/);
  assert.doesNotMatch(gate, /Cloudflare Access domain, audience and allowed email must be configured before production changes/);
});

test("D1 lookup and smoke test fail closed on command errors", () => {
  const d1 = workflow.slice(workflow.indexOf("Verify existing production D1 database (never create)"), workflow.indexOf("Verify D1 Time Travel restore bookmark"));
  const smoke = workflow.slice(workflow.indexOf("      - name: Smoke test"));
  assert.match(d1, /set -euo pipefail/);
  assert.match(d1, /expected exactly one production D1 database/);
  assert.match(smoke, /set -euo pipefail/);
  assert.match(smoke, /curl --silent --show-error --max-time 15/);
});

test("Worker deployment pipeline fails if wrangler fails through tee", () => {
  const deploy = workflow.slice(workflow.indexOf("      - name: Deploy Worker"), workflow.indexOf("      - name: Set secrets"));
  assert.match(deploy, /set -euo pipefail/);
  assert.match(deploy, /npx wrangler deploy \$ARGS \| tee deploy\.log/);
});
