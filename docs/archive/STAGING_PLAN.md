# Staging readiness: offline preflight, not a live deployment

No actual Cloudflare Worker, database, credentials or Notion resources are created by this PR.

## What is checked
- Separate Production/Staging Worker and D1 names.
- Staging Cron disabled and no Notion task data-source configured.
- Production release requires manual GitHub Actions dispatch on main with deploy_production=true.
- Fresh schema 0001–0008 and upgrade from 0004 with an existing open Notion task, locally in SQLite.
- Wrangler bundles the Staging Worker with two synthetic D1 UUIDs using --dry-run (no deployment).

## Reproduce
1. npm ci && npm test
2. node scripts/staging-preflight.mjs --fixture
3. python3 -B scripts/check-migrations.py
4. npx wrangler deploy --config wrangler.preflight.toml --env staging --dry-run --outdir .wrangler/staging-preflight
5. rm -f wrangler.preflight.toml

## Remaining real-world requirements
- Owner approval to create distinct plos-db-staging and personal-life-os-staging resources.
- Staging-only credentials, passphrase and synthetic Notion data source (never reuse Production).
- Apply migrations in Staging only and verify rollback with a Staging backup.
- Real measurements of 150/1000-task CPU time and D1 usage.
- Mobile Safari, Windows campus PC and Firefox end-to-end acceptance tests.
- Review the production release workflow and its rollback plan before authorizing a deployment.

References:
https://developers.cloudflare.com/workers/wrangler/commands/workers/
https://developers.cloudflare.com/d1/configuration/environments/

### Local Worker + D1 integration test

CI now runs `wrangler d1 migrations apply --local` into an ephemeral directory, starts `wrangler dev --local` with a synthetic passphrase, then executes login/Today/Notion-disabled/session-revocation requests against actual localhost HTTP using `scripts/staging-local-smoke.mjs`. This does NOT contact Cloudflare infrastructure or reveal real credentials, and it does not count as a live Staging deployment.
