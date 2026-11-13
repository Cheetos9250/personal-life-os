# Combined integration validation

## Candidate
Draft PR #19 combines #14 fail-closed production smoke guards, #15 capture integrity, #16 read-only Study Hub, and #17 manual Routines. The new #14 overlay is intentionally proposed only; it is not a deploy. The branch is **not** deployed and is not an authorization to merge.

## Verification
- Added PR #14's four non-overlapping files to this disposable branch, including the manual-only deploy gate and ten synthetic HTTP/curl smoke regression cases. Sources were copied from exact #14 head `58ab29cf2ec601d79781019acea6471d3293b374`. New combined-head CI must be checked separately before reporting PASS.
- Exact combined head `786e94e84be9c65ccde95629dbfb5bd0e0082372` completed four successful GitHub workflows: Test and Deploy, Staging preflight (no deploy), Synthetic Notion CPU profile, and Browser E2E (Chromium/WebKit).
- A later commit adds a Study freshness fix and regression test: Notion sync timestamps more than five minutes in the future are marked stale, while cached tasks remain read-only. CI on the new head must be checked separately.
- CI uses synthetic credentials and isolated test environments; it does not establish a successful production deployment, real Notion connectivity, or iPad Safari UAT.

## Release gates
1. Verify all four workflows pass on the **latest** PR #19 commit, including the actual #14 smoke behavior tests; confirm its production deploy job is skipped on PR events.
2. Review branch diff for capture, Study and Routine regressions, including owner isolation, no-store and logout cleanup.
3. Test manual routine completion on iPad Safari, and Study links/navigation at mobile widths.
4. Verify migration `0010_routine_entries.sql` against a disposable upgrade copy; production migration needs separate authorization and backup.
5. Resolve PR ordering, perform human review and request explicit approval before any merge/deployment.

## Safety
No production D1 changes, secrets edits, merge or deployment were performed as part of this validation.

## Today endpoint safety hardening (unmerged)
- The Today API now rejects malformed/non-calendar `date` filters with HTTP 400, instead of running queries with an invalid day.
- Imported Notion URLs never become navigation targets in Today: canonical links are derived from valid 32-hex page IDs. Malformed IDs have no link; the browser also allowlists canonical Notion links in both the next-action card and task list, with `noopener noreferrer` and `no-referrer`.
- Added synthetic SQLite and client-rendering regression tests for hostile imported URLs, cross-owner isolation, valid links, and invalid day filters. Changes are proposed on PR #19 only, with no live Notion writes or migration. Exact-head CI must be checked after this commit.

## Bangkok day-completion correctness (unmerged)
- Corrected `GET /api/today?date=YYYY-MM-DD` to apply an inclusive Bangkok start and exclusive next-day boundary to `done_today`. Previously a historical date could count all later completions as done that day. Added synthetic SQLite tests for both midnight edges and cross-user isolation.
- Previous combined commit `eff717f152860d6211e694f75c92fd6382288fff` passed all four GitHub workflows: tests (245/245), staging preflight (no deploy), synthetic CPU, and Chromium/WebKit Browser E2E. Re-check exact CI after this follow-up commit; no production deployment or database mutation was performed.

## Event-day timezone and overlap correctness (unmerged)
- Today event overlap now uses SQLite instant comparisons (`julianday`) rather than lexicographic strings with mixed `Z` and `+07:00` offsets. The local day is half-open, excluding events ending exactly at its start or starting exactly at the following midnight. `next_event` also compares parsed instants and does not label historical ended events as upcoming.
- Added disposable SQLite regression coverage for midnight boundaries, mixed offsets, chronological ordering, and cross-owner isolation. Verify new exact-head CI before calling it green. No live migration or deployment.

## Access JWT security integration — 2026-11-13
- Imported exact `src/auth.js` and `test/api.test.js` blobs from draft PR #20 (`106d76447f918cea3b0531aa3f4342db84c3bc24`), which adds exclusive JWT expiration, integer NumericDate checks, and optional not-before validation.
- The import is part of a disposable, unmerged integration branch. Verify the **new exact head** with all four CI workflows and synthetic authentication tests. The earlier 247/247 combined tests do not establish this new build.
- Keep PR #20 independent; do not merge, modify Cloudflare Access settings, deploy, or change credentials without explicit authorization.

## Local SQLite Today event performance regression — 2026-11-13
- Added `scripts/today-event-query-benchmark.mjs` and `test/today-event-query-benchmark.test.js` for synthetic, in-memory SQLite only. The fixture exercises thousands of events across two owners, both `Z` and `+07:00` timestamp formats, soft-deleted records and a real `events_start` index.
- The benchmark checks the **exact** Today events SQL contract, query-plan owner-index selection, chronological sorting and a separate JavaScript instant-overlap oracle. It reports timing without asserting machine-specific latency thresholds; timing is not Cloudflare D1 production performance.
- The local synthetic trial was completed independently before this change: 8,000 rows with four query rounds passed both contract tests. Recheck CI for this newer combined PR head; no live API, database, migration, merge or deploy.

## Malformed signed JWT rejection hardening — 2026-11-13
- Refreshed `src/auth.js` and `test/api.test.js` from latest separate PR #20 (`0630125284d0e22b5ea0b6cbd33ae9c3377c157d`), preserving exclusive `exp` validation and optional `nbf` checks, and rejecting signed arrays, null and scalar JSON claims/headers with `malformed` instead of throwing a 503.
- This is proposed code only; recheck full integration CI at the exact new head. No Cloudflare settings, credentials or production authentication were changed.

## Bangkok deadline time-zone integrity — 2026-11-13
- `src/core/due.js` supplies a shared instant-aware SQLite expression and Bangkok local-date conversion. Date-only deadlines are interpreted as **23:59 on that Bangkok date**; timestamps with `Z` or offsets are compared as real instants.
- Today local and read-only Notion deadline windows now use an **exclusive** start of day +3 boundary, rather than lexicographic ISO strings. The two-upcoming-day planning window is unchanged; no-user deadlines and owner scoping are preserved.
- Study Hub sorts due dates chronologically using real instants and gives local-day due reasons. Tests in `test/due-timezone.test.js` cover UTC crossing local midnight, date-only deadlines, owner isolation, closed/deleted rows, and the exclusive boundary.
- Proposed on unmerged draft PR #19 only. Exact-head CI must be inspected before PASS; no live Notion/D1 modifications, migrations, staging or production deployment.

## Mixed-timezone fixed-event conflict guard — 2026-11-13
- Updated `src/store.js` fixed-event conflict lookup to compare UTC/offset event instants using SQLite `julianday`, not lexicographic ISO strings.
- Retained owner scoping, active/not-deleted and fixed-only filtering. Overlap intervals remain half-open so adjacent meetings do not generate false conflicts.
- `test/event-conflict-timezone.test.js` covers cross-midnight UTC/Bangkok conflicts, other-owner isolation, flexible/deleted events, and exact-edge non-overlap.
- Synthetic, unmerged proposal only. Inspect new exact-head CI; no live calendar, Notion or D1 writes.

## AI-answer context time-zone alignment — 2026-11-13
- `chatContext` (the read-only context passed to AI question answering) now selects and orders upcoming events by SQLite instant, avoiding missing late-night UTC events that belong to the Bangkok calendar day.
- Local and read-only Notion task context uses the same Bangkok end-of-day date-only and instant-aware deadline order as Today and Study Hub. An optional injected clock enables deterministic tests; normal runtime still uses the actual time.
- Two synthetic tests verify UTC/Bangkok ordering, user isolation, closed/deleted rows and no activity-log writes. No model/provider API calls, live data, credentials, migration or deployment.

## Notion deadline fail-closed import — 2026-11-13
- Validate a Notion date-only field against the real Gregorian calendar before converting it to 23:59 Bangkok time. Invalid strings and invalid timestamp days are not silently normalized to a different day.
- When a Notion page **supplies** an invalid date, `mapPage` rejects the complete imported snapshot (`notion_invalid_page`), preserving previously cached due dates and statuses instead of treating invalid data as undated.
- Undated pages remain supported. Local synthetic tests cover leap days, UTC-to-Bangkok conversion and safe cache preservation on an invalid later import; no real Notion writes or sync were triggered.

## Disposable 0009 → 0010 routine schema upgrade regression — 2026-11-13
- Added `test/routine-upgrade-compat.test.js`: boots real migrations 0001–0009 into a new SQLite `:memory:` database with synthetic task, THB transaction, cross-owner transaction, calendar, Notion cache, capture, public-device session and account-balance snapshot rows.
- Applies the actual `0010_routine_entries.sql` only inside that disposable memory database and verifies **byte-equivalent JSON snapshots of pre-existing rows**, empty new routine table (no silent backfill), expected indexes, SQLite integrity check and foreign-key check.
- Exercises new routine constraints, optional source-capture FK, per-owner idempotency, and planned-vs-done exclusivity without any authenticated user data or Cloudflare credentials.
- Complements existing fresh-install and older partial-upgrade tests; **not** proof of production D1 Time Travel restoration or a backup. Exact new-head CI still required; merge/deploy/live migration remain prohibited without explicit approval.

## Overnight appointments in AI context — 2026-11-13
- The read-only `chatContext` event selection now tests event **end** against the selected Bangkok-day start, including events that started before midnight and continue into the day, rather than filtering solely on start.
- This matches the half-open interval semantics of `GET /api/today`: events ending exactly at local midnight are excluded, and events ending later are included. Sorting by real start instant, owner scoping, soft-deletion and the 20-event bound are unchanged.
- A synthetic integration test compares the exact overnight events in AI context and Today response, checking unrelated users, deleted events and the midnight boundary. No model calls, Notion writes or live D1 activity. Verify the new exact-head CI independently.

## Defensive Gregorian due-date normalization — 2026-11-13
- `dueBangkokDay` now requires a valid Gregorian day plus an explicit `Z` or numeric UTC offset for timestamp deadlines. JavaScript's permissive `Date.parse` must not silently turn impossible 31 February into another month or infer timezone from a local-looking timestamp.
- Existing date-only and canonical offset-bearing timestamp deadlines continue to work, including leap-day dates and millisecond fractions. Malformed cached values return no due day, rather than a misleading displayed due reason.
- Added deterministic regression cases in `test/due-timezone.test.js`; all tests are synthetic and this remains an unmerged PR #19 proposal. Check exact-head CI, no deployment or live-data migration.

## Thai time resolver hour-bound checks — 2026-11-13
- `src/core/dateResolver.js` now rejects Thai colloquial time phrases that previously generated impossible 24-hour times (such as `บ่าย12โมง` and `9ทุ่ม`) instead of returning `24:00` or `27:00`. Midnight with `ครึ่ง` now resolves explicitly to 00:30.
- New deterministic `test/thai-time-resolver.test.js` validates normal colloquial forms and checks all parsed times against the shared Bangkok timestamp validator.
- Invalid or ambiguous words remain unconfirmed, never silently saved with an impossible clock time. Synthetic only; check the exact integration head CI before claiming success.

## Time-hint proposal cannot override an explicit invalid phrase — 2026-11-13
- `normalize.js` now treats a present but unparseable time phrase as missing information. A model-supplied `time_hint` is considered **only** when no time phrase was provided, and only if the hint is a valid bounded HH:MM clock value.
- New `test/invalid-time-hint-capture.test.js` covers user words vs model hints, unsafe/integer hints and end-to-end capture/inbox confirmation. Raw user input remains saved for review, while no event is created without explicit correction.
- This is synthetic CI-only work on draft PR #19. No AI provider, production data, Notion or deployment touched.

## Explicit malformed task-deadline times require review — 2026-11-13
- `normalize.js` distinguishes a **date-only** deadline (defaults to 23:59 Bangkok) from a deadline with an explicit but unparsable clock phrase. The latter is flagged as missing `due` and left in Inbox for user correction.
- This avoids silently turning a request such as `พรุ่งนี้บ่าย12โมง` into a 23:59 deadline when the intended hour is invalid.
- Added `test/task-due-time-integrity.test.js` with valid end-of-day and explicit-time cases, invalid hours and end-to-end capture/inbox no-write verification. Isolated synthetic tests only, not permission to merge/deploy.

## Inbox confirmation requires explicit resolution of originally missing fields — 2026-11-13
- Revalidation alone allowed AI-proposed task captures with invalid stated deadlines to be confirmed as undated, because `due` is optional on normal manually created tasks. `src/worker.js` now checks the pending item's stored `missing_json` field list against **explicit user corrections** before accepting an Inbox confirmation.
- A valid due-date correction saves the task, while a user may explicitly choose `{due:null}` to remove the deadline; omitting the field entirely is rejected. This avoids silently changing the user's expressed deadline.
- Synthetic API tests verify missing and corrected due, row and Inbox statuses, and explicit deadline clearing. Exact-head CI verification required. No live data, credentials, Notion write or deployment.

## Inbox confirm is a single atomic D1 batch — 2026-11-13
- Previous Inbox confirmation performed a read, unguarded record insert, status update, and two audit writes separately. Concurrent confirmations could create duplicate records, and a failed audit could leave partially recorded approvals.
- `d1Store.confirmPending` now performs an owner-scoped compare-and-swap on the pending item, a **winner-only conditional INSERT** of the approved record and both matching audit entries in one D1 `batch` transaction. Each record and audit step is tied to that request's unique claimed `record_id`, preventing late losing confirmations from adding data. Results require an exact single-row claim and successful read-back.
- Discard now uses a pending-status and owner-scoped compare-and-swap, so a stale discard cannot overwrite a confirmed record.
- Synthetic regression tests exercise duplicate confirmations, confirm-vs-discard, owner scope, unsupported/blocked states, and forced D1 audit failure; GitHub CI is the verification source. This proposal remains unmerged and is **not** an authorization to migrate, merge or deploy.

## Inbox explicit no-deadline UI and browser regression — 2026-11-13
- New `public/app.js` checkbox **ยืนยันว่าไม่กำหนดวันส่ง** appears alongside task due-date correction. It disables the date input only when selected and sends `{due:null}` explicitly; leaving the date field empty does **not** silently remove a deadline.
- Chromium/WebKit browser E2E now drives the real controls with synthetic capture/Inbox API responses, asserts blank due is rejected and preserves the controls, then asserts an explicit checkbox submit contains `due:null` and the existing title.
- This closes the client-side gap after the pending `missing_json` backend integrity fix. No authentic private data, real D1/Notion writes or deployment.

## PWA cached-shell update for new Inbox controls — 2026-11-13
- Increased `public/sw.js` shell cache from `plos-shell-v9` to `plos-shell-v10` after modifying `public/app.js`. Installed PWA users receive the new shell assets upon Service Worker lifecycle update, rather than retaining a stale offline UI.
- Updated Service Worker activation and integration-contract tests to expect v10; the allowlist continues to cache **public shell assets only**, never private API responses, authenticated routes or query-dependent assets.
- Runtime offline install/update behavior remains subject to browser and physical iPad Safari UAT. No production deployment or live data changes.

## Phase-1 L3 Inbox approval guard — 2026-11-13
- Requests originally classified as `needs_approval` were blocked by the browser button, but the direct Inbox API `POST confirm` still accepted them as normal records. The API now returns `approval_not_supported` (403) on L3, consistent with the Phase-1 UI; `d1Store.confirmPending` additionally restricts its claim predicate to L1/L2 only.
- Users may still explicitly **discard** unsupported pending requests; owner authorization and the atomic confirm transaction remain intact. New synthetic tests cover direct API calls, zero unintended records and safe discard.
- This proposal does not implement or authorize privileged automatic actions, transfers, external writes or deployment.

## Concurrent financial and opposing Inbox actions — 2026-11-13
- Expanded synthetic Inbox atomicity regressions: six simultaneous confirmations of the same THB financial proposal must produce **exactly one** 12,950-satang transaction and two matching audit records; no duplicate charge is recorded in the local database.
- A simultaneous confirm/discard race must produce exactly one terminal outcome, consistent item status, and the appropriate number of records and audit entries. No external financial service or actual user account is involved.

## Atomic creation audit for auto-captured and manual records — 2026-11-13
- `d1Store.insert` previously inserted a record and wrote its creation audit in separate D1 transactions. Under an audit outage, an auto-captured expense could be persisted while the API reported a failed save, causing silent money divergence or duplicate retries.
- All four supported `store.insert` types (transaction, task, event, idea) now commit their record insert and mandatory `create` activity log together through one atomic D1 `batch`. Source capture/pending semantics remain otherwise unchanged.
- New `test/store-insert-atomic.test.js` checks manual task rollback on a simulated audit failure, expense failure leaving its raw capture intact but **no hidden transaction**, and normal successful owner-scoped creation. CI-only synthetic fixtures; no real bank, production D1, provider or deployment touched.

## Atomic user terminal actions and passphrase deployment preflight — 2026-11-13
- **Discard** now executes the pending-item compare-and-swap and a winner-only activity audit in one D1 batch, using SQLite `changes()` from the immediately preceding update. An audit failure must roll back the discard. Concurrent or repeated discard requests cannot create additional audit entries.
- **Undo and explicit delete** now share a conditional, owner-scoped soft-delete + audit batch. The update checks `deleted_at IS NULL` and records the audit only if this request wins. Other owners cannot delete or audit another user's row.
- Added three simulated Inbox tests to `test/inbox-atomic.test.js` and five synthetic record tests in `test/soft-delete-atomic.test.js`; tests cover audit failure, status rollback, concurrency, retry behavior and owner isolation. These use in-memory SQLite only.
- Synced exactly matching code blobs of the corrected PR #14 `e317d2319c29db87bbdb56906f67f93137aa219e` into the combined branch for `.github/workflows/deploy.yml`, `docs/PRODUCTION_DEPLOY_RUNBOOK.md`, `test/production-deploy-guardrails.test.js`, and new `test/production-auth-config-behavior.test.js`. The original integration overlay's Access-only guard would wrongly block the owner's passphrase-mode production setup; the corrected guard accepts fully absent or fully configured Access fields and rejects partial settings.
- These changes remain **proposed on Draft PR #19**. No production/staging deployment, backup, live D1 mutation, credentials or Cloudflare Access mode change occurred. CI must be checked for the latest exact head, and independent review and release authorization remain outstanding.

## Task edits and state transitions: atomic audit and version-gated writes — 2026-11-13
- `src/worker.js` changes both `POST /api/tasks/:id/action` and `PATCH /api/tasks/:id` to **D1 transactional batches**, containing the version-checked Task UPDATE and a winner-only `activity_log` INSERT. A failed audit rolls back the Task mutation.
- Updates include an `updated_at` optimistic compare-and-swap, with `nextTaskRevision` guaranteed to advance at least one millisecond even if two requests arrive in the same millisecond. Stale concurrent actions/edits return HTTP **409** instead of silently overwriting.
- Idempotent duplicate actions/unchanged edits return the current Task without changing the revision or adding a false Audit Log entry. Audit details preserve before/after Task state for a successful update.
- `test/task-mutation-atomic.test.js` adds **8 synthetic SQLite tests** covering failed audit rollback, simultaneous conflicting edits, simultaneous state changes, action/edit races, idempotent retries, cross-owner rejection, and inherited Object prototype action names (`constructor`, `__proto__`, etc.). The API now checks own-action keys explicitly and rejects all unsupported actions with HTTP 400.
- Initial exact-head `711959bc340ebe04964aeeecb173cbd808c73f96` [Test and Deploy](https://github.com/Cheetos9250/personal-life-os/actions/runs/43410374883) succeeded: `npm ci`, `npm test` (**320/320 passed**), deploy skipped. Other workflows must be checked independently. Any documentation follow-up creates a *new head* that needs its own CI result.
- All evidence is from disposable SQLite/CI only. No real Cloudflare D1 write, production deployment, migration, secret change or physical iPad Safari test was performed. **PR #19 remains draft/unmerged**, and these protections are not yet in production.
