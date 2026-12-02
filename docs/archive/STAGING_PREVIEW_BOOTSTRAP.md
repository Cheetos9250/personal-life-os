# Staging preview bootstrap (manual, isolated)

Production Worker source was **not updated** by enabling this workflow.

## Purpose
GitHub requires workflow_dispatch files to exist on the default branch. To keep the unmerged integration code out of Production, this bootstrap workflow lives on main but checks out **pinned tested commit** 66956df68bbdc452ea3e42029a838b1bd1f54c84 from PR #4. It can deploy only when manually authorized and when staging-only Cloudflare credentials have been configured.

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

## Prior tested candidate (2026-11-12)

Pinned integration head: `5b1f77cb80b4d8a0909f289e1df92b607b07d718`.
- Node regression suite: **119/119 passed**, GitHub Actions run `43224896997`.
- Isolated preflight passed: `43224896889`.
- Real Chromium/Playwright E2E against a LOCAL Wrangler Worker + disposable D1 passed: `43224897050`.
- Fixes normal reconnect after fresh login without breaking manual consent for drafts left pending by expired sessions.
- Fixes late in-flight capture responses repopulating ephemeral memory after logout.

The pin update only changes the **manual deployment candidate**; it has NOT redeployed Staging or Production.

When authorized to update Staging, select `deploy_staging=true` and `create_staging_d1=false` because the isolated Staging D1 already exists. Never turn on Production deployment as part of this operation.

## Earlier tested candidate (2026-11-12)

- Current manual preview pin: `64cf50d95a2ea1ead69884c40d562d1d9e55567c`.
- Node regressions: **129/129** passed (run `43227802306`).
- Real Chromium/Playwright including a **real Service Worker**: passed (run `43227802100`).
- Isolated Staging preflight: passed (run `43227802214`).
- PWA cache hardened: only seven public shell paths; no API, arbitrary private page or external origin caching. Offline app shell verified in Chromium.
- Node synthetic Notion conversion at 1,000 tasks: CPU median 5.943 ms, p95 7.427 ms (run `43227802528`); **not Cloudflare Worker CPU time**.

**Important:** The running Staging Worker is still the older deployed version. This pin update is not a deployment. To update isolated Staging only, manually run on `main` with `deploy_staging=true` and `create_staging_d1=false`. Do not merge/deploy Production without the remaining release checks.

## 12 November — Finance balance / income fix

- Staging-only release candidate `64cf50d95a2ea1ead69884c40d562d1d9e55567c`: **134/134 Node tests** passed (run `43232491331`); **real Chromium E2E** passed (run `43232491303`); isolated preflight passed (run `43232491209`).
- A balance snapshot is never booked as income or expense, even when AI guesses the wrong transaction direction.
- Finance now offers a user-initiated **ลบ** button with browser confirmation; server requires a second explicit confirmation bit and performs soft deletion with activity log. Existing erroneous UAT transactions remain unchanged until the owner elects to remove them.
- This pin update does **not** deploy automatically. For the existing `plos-db-staging` database select `deploy_staging=true` and `create_staging_d1=false` from the manual Staging workflow. Do not deploy or modify Production.

## 12 November — prior balance-classification guard

The staging candidate is pinned to `64cf50d95a2ea1ead69884c40d562d1d9e55567c` (verified by GitHub Actions).
- Node tests **138/138 PASS**, Test and Deploy run `43236992688`; Production deploy skipped.
- Real Chromium Browser E2E run `43236986619`: PASS.
- Staging Preflight `43236986911`: PASS; no deployment.
- Cash balance (e.g. `เงินคงเหลือ 749.11 บาท`) is not income/expense, even when the LLM misclassifies it. Mixed utterances containing a real scholarship or received income do not suppress the separate income; incomes still require confirmation.
- The Finance UI includes a user-confirmed soft-delete for past misclassified transactions. The old incorrectly saved `749.11` item **has not been touched**; only the owner should confirm removal after Staging is updated.

Updating this SHA pin is **NOT** a deployment. Manually run `Deploy Staging Preview (pinned; manual)` from main with `deploy_staging=true`, `create_staging_d1=false` when ready. Keep all Production tasks/D1 unchanged.

## Previous finance-safe Staging candidate (12 November 2026)

**Pinned SHA:** `4c773ca8cbc4b016b8c810ee55371a85e4019620` (from Draft PR #4; not merged to Production).

- Node regressions: **141/141 passed** — [Test and Deploy #43238271612](https://github.com/Cheetos9250/personal-life-os/actions/runs/43238271612), with Production deploy **skipped**.
- Real Chromium E2E, including finance correction confirmation and offline shell: **passed** — [#43238271471](https://github.com/Cheetos9250/personal-life-os/actions/runs/43238271471).
- Isolated Staging preflight: **passed** — [#43238271394](https://github.com/Cheetos9250/personal-life-os/actions/runs/43238271394).
- Covers standalone balance, balance plus scholarship income, balance plus coffee expense with no whitespace after Thai conjunctions, and an expense followed by remaining cash. The balance is never counted as income, actual expenses remain captured and real income requires confirmation.
- Existing Staging balance misclassification of `749.11` is **not automatically deleted**. After Staging deployment, owner can use Finance → ลบ → confirm to remove exactly that incorrect transaction. The database backend performs a soft delete and records an activity-log entry.

This updates the **manual staging release pin only**; it does not redeploy or touch Production or any database. Manual next deployment on `main` requires `deploy_staging=true`, `create_staging_d1=false`.

## Account Balance / Wallet Tracking MVP — next manual staging candidate

- **Pinned tested SHA:** `66956df68bbdc452ea3e42029a838b1bd1f54c84` from Draft PR #5.
- CI: Node tests **139/139 passed**, run https://github.com/Cheetos9250/personal-life-os/actions/runs/43245649892 (deploy skipped).
- Real Chromium E2E passed including wallet creation, confirmed snapshot, refresh persistence, soft-delete, duplicate account errors and Quick Capture balance shortcut: https://github.com/Cheetos9250/personal-life-os/actions/runs/43245651353
- Staging preflight (no deploy), local SQL migrations 0001–0009 and synthetic recovery tests passed: https://github.com/Cheetos9250/personal-life-os/actions/runs/43245649587
- New migration `0009_account_balances.sql` adds balance_accounts and account_balance_snapshots without changing existing transactions.
- Balances are manually entered, confirmed, THB-only, never imported from banks or reconciled with cash-flow transactions.
- **Staging Worker has NOT been deployed by this pin change.** Manual deployment on `main` requires `deploy_staging=true` and `create_staging_d1=false`. No Production merge or deployment.
- Validate with synthetic account/amounts before entering real balances.
