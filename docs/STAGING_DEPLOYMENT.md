# Staging Deployment — safe manual release plan

Status: **prepared only; not executed on Cloudflare**. The production site, D1, and Notion remain unchanged.

## Operational prerequisites

- The `integration/phase1-safety-foundation` branch must be merged to default `main` only after review of the changed production-release workflow. Its deploy job is then manually gated, not triggered by ordinary pushes.
- Add a protected GitHub Environment named `staging` with appropriate required reviewers (recommended).
- Set Environment secrets **STAGING_CLOUDFLARE_API_TOKEN**, **STAGING_CLOUDFLARE_ACCOUNT_ID**, **STAGING_APP_PASSPHRASE** (12+ chars, never reuse production passphrase). A Cloudflare API token should use minimum permissions to edit the target Worker and D1 database.
- No production `APP_PASSPHRASE`, `NOTION_READ_TOKEN`, or Production D1 ID is passed to this workflow.

## Manual sequence (future, only after staging secrets exist)

1. GitHub Actions → **Deploy Staging (manual)** → Run workflow on `main`.
2. Select `deploy_staging=true`. First run with `create_staging_d1=true` only if `plos-db-staging` does not already exist; otherwise leave it false.
3. The workflow verifies production `plos-db` and staging D1 names/UUIDs are different, creates a staging DB only on explicit opt-in, patches only the runtime staging config, then runs migrations **0001–0008** on the staging database name.
4. Worker `personal-life-os-staging` is deployed with staging-only bindings and no Cron; passphrase secret is applied to this environment only.
5. Automated smoke test uses synthetic sessions: guest denied → login public mode → Today → no Notion binding → per-session logout → logout all. Test does not write tasks, expenses, or user content.
6. If any gate fails, workflow stops. A failed run may leave an isolated staging Worker or D1 that must be inspected; **never automatically delete it**.

## Important boundaries
- Staging is **not connected to Notion**; full Notion Sync testing requires a separate synthetic test data-source and explicit configuration in a later change.
- D1 migrations can be irreversible in general. Never run them against Production during staging.
- Staging CPU, D1 query costs and real browser UAT remain unverified until a live test.
- The production deployment workflow is still on `main` in its old form until the integration PR is safely merged. Do not merge simply to enable manual staging without checking the release gate.

References:
https://developers.cloudflare.com/d1/wrangler-commands/
https://developers.cloudflare.com/d1/configuration/environments/
https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/

## Recovery rehearsal (offline)

`python3 -B scripts/check-staging-recovery.py` now creates a synthetic post-migration database, records an independent SQLite backup, deliberately deletes temporary test records, then restores to an independent database and also checks SQL-dump import. This proves the local recovery scripts work; **it does not exercise D1 Time Travel or production backup/restore**.
