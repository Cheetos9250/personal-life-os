# Production deployment runbook (Personal Life OS)

> Status: deployment is **not** authorized by merging code. Production deployment requires a separate manual GitHub Actions invocation on `main` with `deploy_production=true`. Never paste credentials, D1 bookmarks, or user data into issues, pull requests, or logs.

## 1. Before running the workflow

1. Confirm the intended `main` commit and all required PR checks are green. Review the commit SHA and release changes; don't treat missing workflow results as success.
2. Confirm the GitHub `production` environment has the intended protection rules and the repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `APP_PASSPHRASE` are configured. The passphrase must be at least 12 characters. Check required permissions with least privilege; do not disclose values.
3. In Cloudflare, confirm that the existing production D1 database is named `plos-db`, belongs to the intended account, and is not the staging database. The workflow intentionally refuses to create a missing production database.
4. Verify D1 Time Travel is available and a valid bookmark can be retrieved. **A bookmark is not an independent database backup.** Record a protected restore procedure and its retention limits before deployment.
5. Make an independent D1 export/backup, store it in an access-controlled location, and verify it is readable and corresponds to the intended production database. **The current workflow does not perform this export automatically.**
6. Review pending migration SQL for destructive changes and confirm compatibility with existing data. Test migrations against a disposable staging copy first; never test a restore on production.
7. Confirm the intended authentication mode: **passphrase login** when `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, and `ALLOWED_EMAIL` are all unset, or **Cloudflare Access** when all three are configured. A partial Access configuration fails closed. Do not enable Access merely to satisfy deployment checks; it requires separate identity-mode review (LOS-004). Confirm expected health-check behavior. Plan an outage window and rollback decision owner if needed.

## 2. Deploy (manual only)

1. Open GitHub Actions → **Test and Deploy** → **Run workflow**.
2. Select `main`; set `deploy_production=true` only after completing the checklist.
3. Observe the `test` job, then the `deploy` job. The deploy job must pass credential and passphrase checks, authentication-mode validation (passphrase-only or fully configured Access), existing D1 lookup, and bookmark verification before applying remote migrations.
4. Stop and investigate any failed gate. Do **not** bypass a failure by removing a guard or creating a new D1.
5. Confirm Worker deploy, secret configuration, `/api/health`, and that unauthenticated `/api/today` returns HTTP 401 or 403 (not 404, 5xx or a transport failure). Verify an authorized login and a minimal read-only user flow separately without exposing personal information.

## 3. If deployment fails

- **Before migrations:** leave production untouched; fix configuration or permissions and rerun only after reviewing the cause.
- **After migrations:** stop further changes and assess data/schema state before retrying. Rolling back Worker code alone may not reverse schema changes.
- **Data restoration:** follow Cloudflare's current D1 Time Travel recovery guidance or the verified independent backup process. Use the exact verified bookmark and database identity; test recovery on an isolated copy whenever possible. Do not perform a production restore without explicit approval and a validated recovery plan.
- Preserve sanitized incident notes, run ID, commit SHA, migration version, and the outcome.

## 4. Current limitations

- GitHub CI passing is not proof that the production Cloudflare token, D1 bookmark endpoint, migrations, or backup/restore work against the live account.
- The workflow's bookmark check prevents migrations if it cannot retrieve a bookmark, but does **not** export data or verify a restore.
- The GitHub connector used for repository edits cannot trigger a `workflow_dispatch` production deployment; a person with the right access must initiate it.
- A deployment is complete only when the actual production run and smoke tests have succeeded.
