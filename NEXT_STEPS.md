# Next steps

## Latest safe resume queue — 2026-11-13
1. Verify the **new exact head of PR #13** after this handoff commit across four CI workflows (including Chromium/WebKit); do not infer its result from PR #19 checks.
2. Review [PR #19](https://github.com/Cheetos9250/personal-life-os/pull/19) at `98c959a0e308c91b3110474057539ceb4ec2f7d7`: **282/282 Node tests and 4/4 workflows passed**. Audit the atomic Inbox and `store.insert` D1 batches, financial idempotency, owner-scoped race outcomes, L3 approval restrictions, browser UI for explicit `due:null`, and PWA shell v10 update. **Do not merge/deploy** without separate authorization.
3. Follow-up safe engineering candidates: examine the discard path's activity-log failure behavior and late AI re-read vs Inbox races using synthetic D1; preserve data isolation and explicit approvals. Changes to `migrations` must be separately reviewed before any live application.
4. Human release gates remain: protected production backup and independently validated restore plan; real iPad Safari session, offline, PWA upgrade and logout UAT; real staging CPU; explicit PR merge and deploy authorization.
5. Preserve separate PR #20 JWT security work already incorporated as matching `src/auth.js`/`test/api.test.js` blobs in #19. The offline autonomous writing agent is **disabled**, its dry-run prototype in docs PR #13 is not a running agent; do not activate without an approval and cost-control plan.

## Latest autonomous resume instructions — 2026-11-13
1. **Check the final exact commit of this PR #13 documentation update** across Test and Deploy (deploy skipped), Staging preflight, synthetic CPU and Chromium/WebKit E2E. Repair any CI failure on this PR rather than relying on previous commit checks.
2. **PR #19** at `69fdc92b40e0c73fb3f2b41a9c6728918417e8f7`: **272/272 Node tests, 4/4 workflows passed**. Review overnight event continuity, Gregorian due parser, Thai time phrase handling, explicit-vs-inferred `time_hint`, and Inbox required-field confirmation. Verify no change to user ownership, JSON export, local money semantics or Notion read-only boundary; retain draft/unmerged status.
3. Preserve independent #20 JWT security source already incorporated in #19 (do not duplicate merge). All source proposals remain separate draft PRs; production/main unchanged.
4. **Human-gated:** real iPad Safari sessions/offline/lock UAT, protected production D1 backup and separate safe restore validation, approved staging/production release and merge authorization. Synthetic SQLite migration compatibility is not a live D1 backup.
5. Next autonomous-safe engineering: inspect a specific unclaimed P1 validation/privacy issue with synthetic tests, avoid duplicating Study OS or VocaBloom, use exact-head CI and persist durable handoff. The independent autonomous agent remains disabled/dry-run only; no unattended production writes.

## Latest actionable handoff — 2026-11-13
1. Verify all four workflows for the **new head of PR #13** after this documentation refresh. Previous exact-head checks on `983570f` were successful but do not automatically attest a subsequent commit.
2. [PR #19](https://github.com/Cheetos9250/personal-life-os/pull/19) at `235edecb4a10c84c116d16e6fed31755563fbbc8`: **261/261 Node tests and 4/4 CI passed**, including the new disposable 0009 → 0010 Routine migration upgrade and Browser E2E hydration fix. Compare feature integration, user scoping, migrations, offline/CSRF/privacy, and external Notion read-only contracts before proposing release; **do not merge**.
3. Independent [PR #20](https://github.com/Cheetos9250/personal-life-os/pull/20) JWT security edits are already incorporated as exact Git blobs in #19. Avoid duplicate merges.
4. Remaining risk gates: real iPad/iPhone Safari UAT, operator-approved isolated D1 backup/restore, independent protected production backup and recovery validation, real staging Worker CPU evidence, and explicit separate authorization for any merge or deploy.
5. Further safe work: inspect remaining time-zone comparisons and assess performance of SQLite instant-based filters against larger synthetic data; use focused tests, isolated branches and exact-head CI. The read-only handoff schedule and autonomous writing agent remain inactive on `main`.

## Current resume queue — 2026-11-13
1. Check **this PR #13 docs branch's newest exact commit** against all four workflows, including Chromium/WebKit; repair CI failures before claiming the handoff is green.
2. Combined draft [PR #19](https://github.com/Cheetos9250/personal-life-os/pull/19) at `9088583f05d18ef11ca17d72c58f51b6dd20d7f0` passed **259/259** Node tests plus staging preflight, synthetic CPU and Chromium/WebKit. It proposes Today/Study deadline time-zone fixes, fixed-event conflict detection, AI context chronology and Notion invalid-date import protection. Review integrated PR diff, consistency of day-only deadline semantics, real device mobile behavior, user-scoped reads and migration `0010`.
3. Preserve independent PR #20 JWT security source identity already included on #19; do **not** duplicate or merge that change blindly. All PRs remain draft/unmerged.
4. Next independent engineering candidate: review any remaining raw ISO-string time comparisons (e.g. scheduling/summary queries) with synthetic mixed-offset cases. Keep owner isolation, audit events, and cache/no-store privacy intact.
5. Human-gated release tasks: disposable D1 upgrade/recovery drill, independently protected production backup, physical iPad/iPhone Safari session/offline UAT, then **separate explicit** merge and deploy approval. No staging or production changes are authorized by CI alone.

## Protected-manifest CI follow-up — 2026-11-13
- Check the exact newest PR #13 CI, including `test/agent-manifest.test.js` protection regressions, and self-heal any failures on that branch. Do not describe old CI as testing this commit.
- Before enabling future autonomous code writes, isolate test execution, require immutable head SHA checks and a human-approved sandbox/provider/budget/permissions policy. The current manifest is disabled-only and not authorization to execute.

## Active handoff — 2026-11-13 (most recent)
1. Verify exact-head CI for the latest documentation PR #13 commit after this update. Its previous head was `0e1ec74bf7adc274b4a631a82faf68d97b91f85c`; previously green runs cannot be applied to the new commit.
2. Combined [PR #19](https://github.com/Cheetos9250/personal-life-os/pull/19) at `2186ca742b3755e15e19b8745b482c7d01e254e3` passed all four workflows and **249/249** Node tests, including Chromium/WebKit and the synthetic SQLite event-benchmark regression. Independently review event sorting, authorized user scoping, JWT/CSRF, Routine state transitions, Study read-only boundaries and migration 0010 before any release.
3. Separate [PR #20](https://github.com/Cheetos9250/personal-life-os/pull/20) at `0630125284d0e22b5ea0b6cbd33ae9c3377c157d` passed all four workflows and **195/195** Node tests. It remains a draft unmerged security fix and must not be double-applied when reviewing the combined candidate.
4. Next unclaimed safe work: inspect source and exact CI for a specific correctness/security regression; add synthetic tests on a focused branch and update this checkpoint. Do not duplicate Study OS, VocaBloom or the existing Routine MVP.
5. Human-gated tasks: physical iPad Safari UAT (shared-device/logout/offline), independently protected D1 backup and isolated restoration verification, final review of additive migration, explicit separate permission to merge or deploy. The autonomous write-capable runner and recurring handoff workflow are **not active on main**.

## Focused Access JWT regression follow-up — 2026-11-13
1. Check draft PR #20 exact head `106d76447f918cea3b0531aa3f4342db84c3bc24` for all four CI workflows. Inspect signed-token regression failures and fix on its own branch if necessary; do not edit the shared #19 branch for this independent change.
2. Review Cloudflare Access JWT `exp` and optional `nbf` behavior under strict NumericDate semantics. Ensure the production Access configuration remains unchanged; no real tokens or secrets are used in tests.
3. Re-fetch #19 and #13 heads before any other changes; both advanced during this session. Keep every PR unmerged, and do not deploy or run live D1 migrations.

## Latest exact-head follow-up — 2026-11-13
1. Check combined PR #19 exact head `4bae1e187f1e9176bb5a2aafc9aa642a2594b104` across all four workflows, especially the corrected synthetic event-overlap test and WebKit E2E. Inspect failure logs and repair on PR #19 if needed.
2. Check this PR #13's own new documentation head CI separately after the docs commit. The prior `26c272f84b35` docs head passed four workflows but that does not verify the next head.
3. Review Today event overlap performance (instant-aware SQLite predicates do not use the original lexical index) with synthetic representative row counts before release. Keep owner scoping, half-open midnight boundaries and mixed-offset correctness.
4. Do not merge/deploy without separate explicit authorization and protected D1 backup/recovery readiness. Preserve Study OS/VocaBloom separation.


## Current verified work queue — 2026-11-13
1. **PR #19:** exact head `a8e9edefe6d59e8fb90b760ac1cbcef060e730f4` passed 4/4 GitHub workflows and 246/246 Node tests. Review its two Today-integrity fixes alongside #14–#17; compare migration `0010`, owner scope, CSRF, client privacy and offline behavior before any proposed release. Keep unmerged until separately approved.
2. **PR #13:** re-fetch this documentation branch's head after this update and verify its own 4-workflow CI; prior success cannot be transferred to the new head. Read-only handoff scheduling remains inactive on the default branch and a write-capable agent is explicitly disabled.
3. **Next autonomous coding:** pick an unclaimed high-value regression from inspected source/PRs, write synthetic unit/integration/browser coverage, commit to a focused branch, and update handoff after exact CI. Avoid duplicate Study OS/VocaBloom engines or the existing #17 Routine MVP.
4. **Human-gated follow-ups:** real iPad Safari public-device/offline UAT, disposable D1 upgrade/recovery rehearsal, independent protected production backup, and explicit release authorization. No live migration, production/staging deploy, merge, credentials or paid actions are authorized.
5. **Integration ownership:** source PRs #14–#17 stay independent; decide later whether to deliver via a reviewed integration PR or compatible ordered changes. Do not equate success of branch-local synthetic tests with deployed correctness.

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

## Final-diff gate next actions
- Check exact-head CI for PR #13 after offline diff policy and CLI regression additions; inspect failed jobs and repair if needed.
- Build trusted Git diff collection with rename/untracked/symlink handling before considering the gate enforceable for a real runner. Continue keeping AI credentials and write access disabled pending user-selected provider, budget and approval policy.

## Git-backed dry-run verification
- Verify PR #13 exact-head CI after `agent-git-diff.mjs`, CLI integration and temporary-repository regression test. Fix failing tests using job logs.
- Improve symlink ancestor and Git mode handling, ensure final committed diff is checked in a sandbox before any future write-capable agent is enabled. Keep deployment and merge explicitly approval-gated.

## Git mode hardening verification
- Check PR #13 exact-head CI for the Git mode parser and deleted-symlink regression; inspect job logs and fix failures if necessary.
- Before any real agent execution, add trusted final commit inspection, sandbox restrictions and explicit user-approved provider/budget. Continue treating the dry-run as non-authoritative for production permissions.

## Exact committed-diff follow-up
- Verify PR #13 latest exact-head CI after `agent-commit-policy.mjs` and its regression tests; inspect failures and repair.
- Consider additional regression coverage for renamed files, changed executable mode, untracked changes and nested symlink ancestors; final runner remains disabled pending sandbox/provider/budget approval.

## Commit policy regression checkpoint
- Check exact-head CI for PR #13 after rename/mode regression test and inspect Test and Deploy logs if failed. Keep Browser E2E verification separate from unit-test results.
- Next safety work: test nested symlink ancestors and ensure any future write-capable agent verifies final pushed SHA against its approved manifest. No provider or spending authority granted.

## Current CI gate
- Recheck exact PR #13 head after nested symlink test. If Test and Deploy fails, inspect the job logs and fix the regression on the same branch. Do not infer Browser E2E passed from the unit-test workflow.

## Local-ref guard next steps
- Recheck exact-head PR #13 CI and repair any failing test logs. Verify remote GitHub ref SHA independently in any future write-capable runner; this local-only guard is not a remote attestation.
- Keep provider, budget, sandbox and GitHub write credentials disabled until separately authorized.
