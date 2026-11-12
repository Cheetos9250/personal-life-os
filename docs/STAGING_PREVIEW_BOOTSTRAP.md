# Staging preview bootstrap (manual, isolated)

Production Worker source was **not updated** by enabling this workflow.

## Purpose
GitHub requires workflow_dispatch files to exist on the default branch. To keep the unmerged integration code out of Production, this bootstrap workflow lives on main but checks out **pinned tested commit** 5b1f77cb80b4d8a0909f289e1df92b607b07d718 from PR #4. It can deploy only when manually authorized and when staging-only Cloudflare credentials have been configured.

## Workflow
GitHub → repository Actions → **Deploy Staging Preview (pinned; manual)** → Run workflow on main.

Inputs:
- deploy_staging=true (explicit affirmative)
- create_staging_d1=true only on initial setup (creates distinct staging D1 by name; otherwise false)

Secrets required under GitHub Environment "staging" (or repository secrets of these exact unique names if eligible):
- STAGING_CLOUDFLARE_API_TOKEN
- STAGING_CLOUDFLARE_ACCOUNT_ID
- STAGING_APP_PASSPHRASE (12+ chars, distinct from Production)

Use a restricted Cloudflare token from the intended account. Do **not** reuse the Production passphrase or place actual secrets into git, comments, or chat. No Notion token/data-source is configured for Staging.

## Failure behavior
- If staging credentials are missing, the job exits **before Cloudflare changes**.
- If Production and Staging D1 UUIDs overlap, the job aborts.
- No production app, D1, Notion task, or production secrets are modified.
- Staging Worker will run with crons=[].
- The smoke test creates only synthetic passphrase sessions, with no tasks/expenses.
- The bootstrap file is temporary; remove after PR #4 is safely released or update its pinned ref deliberately.

## Current status
Only the release gate on main and this manual bootstrap have been committed. No actual Staging resources or deployments were invoked.

## November 12 privacy patch

The pinned code now includes the explicit stale-session guard preventing a late Quick Capture response from recreating queued private content after Logout. Integration regression suite: 107/107 passed. This update **does not deploy the patch automatically**; the existing Cloudflare Staging Worker still runs its previous deployed version until an explicitly authorized manual staging workflow run is completed. Since `plos-db-staging` already exists, subsequent runs should use `create_staging_d1=false`.

## Current tested candidate (2026-11-12)

Pinned integration head: `5b1f77cb80b4d8a0909f289e1df92b607b07d718`.
- Node regression suite: **119/119 passed**, GitHub Actions run `43224896997`.
- Isolated preflight passed: `43224896889`.
- Real Chromium/Playwright E2E against a LOCAL Wrangler Worker + disposable D1 passed: `43224897050`.
- Fixes normal reconnect after fresh login without breaking manual consent for drafts left pending by expired sessions.
- Fixes late in-flight capture responses repopulating ephemeral memory after logout.

The pin update only changes the **manual deployment candidate**; it has NOT redeployed Staging or Production.

When authorized to update Staging, select `deploy_staging=true` and `create_staging_d1=false` because the isolated Staging D1 already exists. Never turn on Production deployment as part of this operation.
