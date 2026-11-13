# Next steps

## Current priority queue — verified 2026-11-13
1. Verify **exact-head CI** for this newest PR #13 documentation commit after the handoff refresh. PR #13's previously verified code head `27e9554` passed 4/4 workflows and 201/201 tests; do not reuse that result for a newer SHA.
2. PR #19 combined candidate `3e36fec` already passed 4/4 workflows and 242/242 tests, including Chromium/WebKit. Review the combined diff, ownership/CSRF, #14 fail-closed smoke shell and database migration safety; keep **all** PRs unmerged. PRs #14–#17 remain independent proposals.
3. Next safe feature work should address a specific unclaimed issue/regression from code review, with isolated tests and a draft PR. Do not recreate #17 routines or duplicate the existing Study Hub.
4. Real iPad Safari UAT, independent protected production D1 backup/recovery verification, release approvals and any remote migration/deployment remain outside this autonomous code-only scope.
5. The read-only handoff workflow on PR #13 cannot run on a schedule until an explicitly approved merge to default branch. No unattended write-capable agent or ChatGPT Work quota failover is installed.

## Resume procedure
1. Repository: `Cheetos9250/personal-life-os`. Read PROJECT.md, PROGRESS.md, this file and the latest PR heads/CI. These root docs are on `docs/life-os-project-status` (PR #13), not main until an authorized merge.
2. Inspect PR #14 (`fix/production-smoke-auth-status`) and PR #15 (`fix/capture-money-calendar-integrity`), plus PR #16 (`feat/study-hub-readonly`) at their current exact SHA. Fix failures on the existing branch. Do not open duplicate fixes or append stale continuation instructions.
3. Check final PR #13 documentation CI, then refresh evidence only if source or CI changes. A documentation commit cannot contain its own future CI result; use GitHub Actions for that head.

## Prioritized backlog
| Priority | Work | Concrete next action / completion evidence |
| --- | --- | --- |
| P0 | Finish current review | Review #14 smoke-shell behavior, #15 capture integrity and #16 Study Hub; require all four current-head workflows, including Chromium/WebKit. Keep unmerged without permission. |
| P0 | Production release readiness | Authorized operator validates Cloudflare Access/environment protections, database identity, independent protected backup and isolated recovery evidence. Health-only GET and local SQLite recovery are insufficient. No live changes in this development scope. |
| P1 | Study hub follow-up | Core hub is implemented in unmerged PR #16. Verify its exact-head CI and docs/STUDY_HUB.md. Future work: explicit study metadata for local capture tasks and course-specific links after inspecting source contracts. Do not rebuild the existing learning engines or infer progress from opening links. |
| P1 | Personal Life/routines | Next safe feature: design and implement an additive routine-log contract (activity, planned/done status, user-confirmed completion time, notes and source capture). Distinguish plans from completed logs and preserve correction/audit history. Current routine captures are notes. Build/test against synthetic local data before proposing migrations; do not migrate live D1. |
| P1 | Real-device UAT | Repeat offline/reconnect, logout during upload, correction forms, Study navigation and public-device/PWA behavior on iPad/iPhone against an approved isolated build. CI WebKit is a proxy. |
| P2 | Finance additions | Plan budget summaries and deduplicated slip/statement ingestion; protect cash-flow vs balance distinction. No bank actions or inferred balances. |
| P2 | Scheduling/intelligence | Expand deterministic priority scoring using deadlines, available time and user-confirmed routines. Preserve reasons, permissions, Emergency Stop and audit history. Add notifications only with a defined delivery and consent model. |
| P2 | Operational evidence | Measure real staging Worker CPU using read-only analytics with appropriate credentials; synthetic CPU/HTTP timing is not actual Worker CPU. Rehearse Time Travel only on a separate approved disposable database. |
| Maintenance | Historical PRs | Compare #2/#3 with integrated #4 before proposing closure. Do not merge superseded branches or change their state merely to tidy the list. |

## Release boundary
No merge, production deploy, live database migration/correction/deletion/restore or secrets changes are authorized. The release runbook still requires an independent backup and explicit approval. Continue safe implementation and isolated verification without repeatedly asking whether to continue.

## Current verified development checkpoint

Study Hub branch `feat/study-hub-readonly` is based on main and does not require merging #14/#15 to review. API/client tests: 204/204; combined proposed #14/#15/#16 tests: 224/224 in a separate local snapshot. Overlapping app/API/browser changes applied cleanly without merging a Git branch. Read canonical PROGRESS.md plus live CI before further work. Root documents remain on #13; this feature's detailed contract is in PR #16's docs/STUDY_HUB.md.

## Routine foundation handoff — 2026-11-13
- Inspect draft PR #18 (`feat/routine-contract-validation`), its CI, and `docs/ROUTINES_CONTRACT.md`. Repair any validation edge cases on that branch. It is only a pure validator, not a functioning routine tracker.
- Next feature increment: implement owner-scoped disposable D1 persistence, explicit user-confirmed transitions, idempotency, audit corrections and authenticated endpoints, then browser UX. Avoid live migrations, merge and deploy without approval.

## Correction: existing routine MVP
- PR #17 already contains the routine MVP and passed four workflows at `648955a`. PR #18 was closed unmerged as redundant. Review #17 and its `docs/ROUTINES_MVP.md` before adding any routine validation work; do not implement a second routine model. No merge/deploy authorized.

## Current ordered actions — 2026-11-13
1. Verify exact head and four CI workflows for PR #13–#17; all were green at the SHAs recorded in PROGRESS.md before this documentation commit.
2. Review #17 `docs/ROUTINES_MVP.md`, owner isolation, idempotency, status transitions and migration compatibility. Do not duplicate #17; #18 is closed.
3. Run a disposable integration overlay of #15 + #16 + #17 and #14 where applicable; resolve conflicts before proposing any merge.
4. Keep all PRs unmerged without explicit authorization. Production release requires independent D1 backup, validated recovery and operator approval; never infer production safety from CI alone.
5. When working next, update the existing docs rather than appending stale repeated checkpoints; use exact GitHub CI evidence.

## Cross-PR integration work queue
- Read `docs/PR_INTEGRATION_REVIEW.md` for exact overlap and release gates. Create a disposable combined branch only after inspecting branch heads and conflicts, then run all suites on the combined head. Independent 4/4 CI on #14–#17 does not prove combined compatibility.
- Preserve both Study Hub and Routine UI, correction forms, privacy and owner scoping. Keep all PRs unmerged pending explicit permission.

## Active combined test branch
- Draft PR #19 is the integration candidate for #15 + #16 + #17. Inspect all CI jobs for the exact head, fix failed tests on #19, and verify both Study and Routine UI, capture corrections and privacy. It is not a release PR and must not be merged without explicit authorization.
- Reconcile source diffs and ensure no feature/test regressions, including offline PWA cache and WebKit. No staging or production deployment or D1 migration.

## Exact-head CI follow-up — 2026-11-13
- Check PR #19 at `786e94e84be9c65ccde95629dbfb5bd0e0082372`: new integration contract tests must pass plus Chromium and WebKit. If failed, inspect the failing job logs and fix on the same integration branch.
- Check PR #13 documentation CI at latest head after these docs edits; avoid describing earlier-head results as latest.

## New PR #19 validation checkpoint
- Check CI on latest PR #19 head after Study future-timestamp fix and integration validation doc; confirm both Chromium and WebKit before calling it passed.
- Inspect `docs/INTEGRATION_VALIDATION.md` on PR #19. Complete iPad Safari UAT and disposable D1 migration checks before seeking explicit merge/deploy approval.

## Autonomous handoff next actions
- Check exact-head PR #13 CI for the new read-only workflow/script/tests. Verify the workflow's GitHub token can read Actions runs and artifact output before activation.
- Manual GitHub Actions workflow and six-hour schedule will become usable only after an explicitly approved merge into default branch. Do not merge on CI success alone.
- For actual unattended coding, select a provider, budget and approval policy first; implement a sandboxed PR-only agent separately. Never assume ChatGPT Work quota is exposed to GitHub Actions.

## Handoff hardening verification
- Verify exact-head CI for PR #13 after `d103def`, including Browser E2E. The scheduled snapshot workflow remains inactive until separately authorized merge to `main`.
- After approval, manually dispatch the read-only workflow and inspect its artifact. Do not claim an end-to-end artifact was produced before that test.

## Latest handoff CI gate verification
- Re-fetch PR #13 exact-head SHA and verify all four workflows after CI-gate and safety-test commits. Passing CI does not activate scheduled workflow or authorize release.
- Once merge is separately approved, run manual handoff workflow and inspect generated artifact for complete PR listing and no false-green statuses.

## Handoff E2E checkpoint
- Verify PR #13 latest exact-head CI after synthetic GitHub API fixture and generator-spawn test. If it fails, inspect logs and repair tests.
- Once explicitly authorized to merge, test the manual GitHub Actions handoff workflow and inspect its real downloadable artifact. This has not been run in production GitHub Actions yet.

## PR-only agent implementation prerequisites
- Review `docs/AGENT_RUNNER_DESIGN.md` and choose a provider, spending ceiling and sandbox before implementing a writing agent. Default is disabled.
- Verify PR #13 exact-head CI after the new design documentation. The snapshot workflow is still inactive until explicitly approved merge into main.

## Safe triage queue next steps
- Recheck latest PR #13 exact-head CI after deterministic queue tests. Fix any failures on the same docs branch.
- Next stage: design an explicit operator-approved task manifest and a local dry-run executor before connecting any AI provider or write-capable GitHub token. Keep autonomous execution disabled by default.

## Exact-workflow handoff follow-up
- Verify PR #13 CI at the new head and the false-green regression for a spoofed GitHub Actions display name. Confirm the trusted workflow path/name pairs still match the real GitHub Actions API.
- If a workflow is intentionally moved or renamed, review the change and update the path/name allowlist and tests deliberately, never silently accept an unknown check as passing.
- The read-only scheduled handoff remains inactive until authorized merge; the write-capable coding-agent design remains disabled pending provider, budget, and security approvals.

## Handoff untrusted-content verification
- At the latest PR #13 head, inspect CI Test and Deploy results for both workflow-path spoof resistance and sanitized untrusted PR title regressions. Keep the generator read-only; do not invoke workflows on main or merge without approval.

## Offline manifest verification
- Recheck PR #13 exact-head CI after manifest validator/CLI/tests/docs changes. Inspect and fix any failed test jobs.
- Before a future coding runner is authorized, add final-diff path enforcement, ephemeral sandbox isolation, per-run budgets and human-reviewed draft PR creation. The manifest remains disabled-only.
