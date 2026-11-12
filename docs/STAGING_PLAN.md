# Staging configuration prepared — NOT DEPLOYED

Status: configuration on PR branch only; **no staging resources exist yet**.
The production workflow currently deploys on pushes to `main`. Do NOT merge PR #1 before changing that release policy and authorizing an independent staging environment.

## Isolation guards
- Worker: `personal-life-os-staging`; D1: `plos-db-staging`; binding ID is an invalid placeholder.
- Staging has `crons = []`: NO scheduled import or daily reprocessing.
- Staging `vars` are explicitly separate; NOTION_TASK_DATA_SOURCE is intentionally absent.
- Staging login secret must be independent of Production; never copy Production D1 ID, auth secrets, Notion token or actual user task database.
- `wrangler deploy --env staging` is NOT to be run without explicit owner approval and access review.
- A future staging manual GitHub workflow should use GitHub Environment `staging`, isolated secrets and manual approval; there is **no live workflow yet**.

## Owner-approved future steps (NOT EXECUTED)
1. Create a distinct D1 `plos-db-staging` and synthetic Notion data source (not the original Task database).
2. Replace `__STAGING_D1_DATABASE_ID__` with that staging database UUID in a local copy of Wrangler config only, after verifying it differs from Production.
3. Apply migrations `0001`–`0006` to STAGING only; test schema and seeded data.
4. Set a unique `APP_PASSPHRASE` for the staging Worker and synthetic `NOTION_READ_TOKEN` / `NOTION_TASK_DATA_SOURCE` only when testing the Notion integration.
5. Manually deploy `npx wrangler deploy --env staging` only after explicit owner approval.
6. Record CPU time, D1 query counts/row reads/writes for 150 and 1000 mock tasks, 429 errors, suspicious 6→2 drops, concurrent sync, and cold-start behavior.
7. Test D1 Time Travel restore against staging and verify login/security/session settings.
8. Prevent auto-Production deploy from `main` before considering a merge; enforce explicit production release approval.

## Limits verified from official Cloudflare docs (Nov 2026)
- Free Workers CPU limit: 10 ms per HTTP/Cron invocation.
- D1 Free: 50 queries per Worker invocation; `db.batch()` counts as ONE query for this limit.
- D1 Free Time Travel: 7 days; free D1 max 500 MB per database.
- Free D1 rows written: 100,000/day. Record real use before relying on it.

References:
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/limits/
- https://developers.cloudflare.com/d1/platform/pricing/
- https://developers.cloudflare.com/d1/configuration/environments/
- https://developers.cloudflare.com/workers/wrangler/configuration/

Review required: Cloudflare Wrangler config syntax / env inheritance, staging routes and secrets, non-duplication of automatic Cron tasks. No staging test outcome can be claimed until an actual staging deploy is authorized and run.
