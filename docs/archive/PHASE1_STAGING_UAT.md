# Phase 1 — Staging User Acceptance Test (2026-11-12)

## Verified by the owner in the LIVE isolated Staging Worker
URL: https://personal-life-os-staging.<your-subdomain>.workers.dev

The owner supplied screenshots while using the Staging app. These are manual UAT observations, **not** substitutes for security audits or end-to-end browser automation.

| Case | Observed |
| --- | --- |
| Public-device login after 5 failed attempts / expiry | Login eventually succeeded; rate-limit and exact unlock time were not independently measured |
| Quick Capture: "พรุ่งนี้อ่านหนังสือบัญชี 30 นาที" | Task created; due 2026-11-13; displayed in Today |
| Task start | State became in progress |
| Task complete | Pending tasks became 0, completed-today became 1 |
| Quick Capture: "วันนี้ซื้อข้าว 50 บาท" | Expense 50 THB in Food, finance summary 50 THB |
| Browser refresh | Expense remained 50 THB with 1 item (no duplicate observed) |
| Logout | Login page displayed |
| Login again | Finance 50 THB, 1 item and completed task persisted |

**User-facing staging scope:** No real Notion source attached. Synthetic test task and expense were intentionally saved to the staging database. Do not erase or restore the staging database merely to test recovery.

## Automated evidence
- First staging deployment `43208664037`: D1 created and migrations 0001–0008 applied; smoke 10/10 passed.
- Integration CI `43215198512`: 107/107 passed, deployed job skipped.
- Staging isolation/backup capability `43215643443`: Cloudflare D1 identity validated and **current Time Travel bookmark confirmed** using read-only GET; no restore.
- Staging HTTP health/unauthorized GET `43216067449`: 30/30 passed; HTTP p95 154 ms, **not Cloudflare CPU time**.
- Main test CI `43216067364`: tests passed and Production deploy skipped.

## New privacy fix awaiting staging redeployment
After this UAT, code review discovered that a late response from an in-flight capture could accidentally repopulate an ephemeral queue after Logout. Commit `3617974` introduces an explicit stale-session guard and four regression tests. **Staging still runs older deployed commit `ba1c1f7` until the staging deployment workflow is deliberately rerun.** Production remains unchanged.

## Gates not yet passed
1. Stage deploy the latest tested privacy patch and repeat logout-during-upload scenario.
2. Rehearse a *destructive* D1 Time Travel restore **only on a separate disposable test database**. Current staging DB holds owner-entered test records and must not be overwritten. Read-only bookmark verification has passed.
3. Measure actual Worker CPU under realistic Notion data loads; HTTP p95 is not CPU usage.
4. Repeat UAT on iPad/iPhone browsers with offline/reconnect, cache/PWA and public-computer browser close.
5. Review auth token rotation, staging secret expiry (the staging deploy token was configured for a 7-day expiry), and sustainable least-privilege production release controls.
6. Obtain explicit owner approval before merging or deploying Phase 1 to Production.

### Release rule
Do not call Phase 1 Production-ready based only on successful UAT and automated tests. No Production merge or deploy performed.
