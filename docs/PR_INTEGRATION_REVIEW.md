# PR integration review — 2026-11-13

Status: **read-only review; not a combined build or merge**. Exact heads inspected: #14 `58ab29cf`, #15 `d18100b7`, #16 `16d90ff2`, #17 `648955a3`. Each had four successful independent workflows at inspection. This does **not** establish compatibility of a combined release.

## Cross-branch change overlap

| Pair | Files touched by both |
| --- | --- |
| #15 + #16 | `public/app.js`, `scripts/browser-offline-e2e.mjs`, `src/worker.js` |
| #15 + #17 | `public/app.js`, `scripts/browser-offline-e2e.mjs`, `src/worker.js` |
| #16 + #17 | `public/app.js`, `public/index.html`, `public/styles.css`, `public/sw.js`, `scripts/browser-offline-e2e.mjs`, `src/worker.js`, `test/browser-privacy.test.js`, `test/service-worker.test.js` |

#14 only changes the deployment workflow, runbook and deployment tests; no direct changed-file overlap with #15–#17. That does not waive combined CI.

## Integration risks and acceptance gates

1. `src/worker.js`: retain #15 correction/date validation and the authenticated route registration from both #16 Study Hub and #17 Routines. Verify route dispatch ordering, CSRF, owner scope and no-store behavior.
2. `public/app.js`: preserve capture correction, Study Hub navigation and routine session clearing. Ensure logout cancels/clears all in-flight user data and public-device views.
3. `public/index.html`, `public/styles.css`, `public/sw.js`: combine the Study and My Life UI additions without duplicate IDs or stale cached assets; update shell cache revision once for the combined build.
4. `scripts/browser-offline-e2e.mjs`: include both Study Hub and routine scenarios, correction forms and WebKit privacy checks; do not replace one branch's tests with the other's.
5. `migrations/0010_routine_entries.sql`: additive schema must be tested against disposable clean and upgraded D1; review production migration separately with independent backup and operator approval.
6. Run `npm ci && npm test`, offline migration/recovery checks, staging preflight, Worker dry-run and Chromium/WebKit CI **on the combined proposed head**, not only individual PRs.
7. Verify user-confirmed completion cannot be inferred from Study links, notes, calendar plans or AI extraction. Preserve financial integer-satang and owner isolation guarantees.

## Release boundary

This report is a static changed-file and patch-hunk inspection via GitHub. No combined branch was created, no local test suite or browser was run for this report, and no PR was merged. CI success on separate PRs is insufficient to authorize release. Do not merge, deploy or change production D1/secrets without explicit permission.
