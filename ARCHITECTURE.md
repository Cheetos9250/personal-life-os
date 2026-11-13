# Architecture

## Draft atomic capture/inbox and PWA consistency — 2026-11-13
- `d1Store.confirmPending` commits a user-claim CAS, winner-only row INSERT, and two conditioned audit records within **one Cloudflare D1 batch**. Race losers cannot create duplicate financial, task, event or idea rows. Stale discards use an owner- and status-guarded update.
- `d1Store.insert` uses a single atomic D1 batch for each new record plus its mandatory create-audit. A failed audit cannot leave an invisible persisted expense; raw Capture source remains available for diagnosis and later recovery.
- The HTTP API rejects unsupported Phase-1 `needs_approval` pending confirmations (403), matching the disabled UI. Ordinary pending due fields require user correction or an explicit no-due choice.
- `public/app.js` has an explicit **ยืนยันว่าไม่กำหนดวันส่ง** checkbox that sends `due:null` only on opt-in. The public-only Service Worker shell version is v10 after the UI edit; private API data is never cached.
- All are **draft CI-tested proposals**, not operational production behavior; no merge, deployment, live-data access or real iPad Safari UAT.

## Proposed explicit time and confirmation integrity (draft PR #19, not released)
- The date-only and instant-aware deadline contract is shared across Today, Study and chat context; overnight events are included if their **end** is after the start of the selected Bangkok day.
- Thai relative time normalization rejects clock values outside 00:00–23:59, keeps unparseable explicit phrases unresolved instead of accepting AI-proposed hint hours, and treats an invalid stated task deadline as missing due rather than silently defaulting to 23:59.
- Inbox confirmation rechecks the originally stored `capture_items.missing_json` against the user's **explicit** correction fields, in addition to current data validation. A task can intentionally be made undated via `due:null`, but omission cannot erase the original missing-due problem.
- All checks were verified in disposable CI tests; they are not live deployed behavior until separately approved.

## Disposable routine migration compatibility evidence (unmerged)
The existing D1 upgrade path remains additive: routine migration `0010` introduces its own table/indexes without backfilling historical task, transaction, Notion or balance rows. `test/routine-upgrade-compat.test.js` uses a local SQLite `:memory:` database seeded after migrations 0001–0009 and verifies the old rows stay untouched after 0010, along with FK/idempotency/status constraints. This is **synthetic schema compatibility evidence**, not real Cloudflare D1 Time Travel/restore readiness or permission to apply migrations.

## Proposed time-zone integrity boundary (draft PR #19, not released)
- Shared `src/core/due.js`: date-only due means 23:59 in Asia/Bangkok; timestamp due is an absolute instant. Both `src/worker.js` Today and `src/study.js` order/filter use real-instant SQLite `julianday`, with an exclusive Bangkok planning window.
- `src/store.js` compares fixed-event conflict intervals by instants, preserving half-open boundary, authenticated owner, soft-delete and fixed-only checks.
- `chatContext` supplies the AI question-answering path with the same instant-aware chronology and no extra user-data writes.
- `src/notion.js` validates Gregorian calendar dates and rejects a supplied malformed deadline for the whole cache snapshot instead of erasing previously valid due dates.
- Synthetic local tests and Browser E2E passed on PR #19, not production data or physical iPad Safari UAT.

## Runtime and boundaries
- `public/`: framework-free PWA. `app.js` handles Today, Capture, Inbox and settings; `balances.js` handles manually confirmed wallet snapshots. Main still has Study/My Life/Progress placeholders. PR #16 replaces Study with a hub and cached read-only learning tasks; My Life/Progress remain placeholders.
- `src/worker.js`: authenticated API, explicit task actions and inbox confirmation; serves static assets through ASSETS.
- `src/extract.js`: Workers AI or configured provider; rule fallback is confirmation-only. Model output is a proposal, never authority to perform privileged actions.
- `src/core/`: deterministic date resolution, normalization, validation, balance-intent guard, permission decisions and capture pipeline.
- `src/store.js`: user-scoped D1 persistence, idempotency lookup, audit records and read-back before reporting saved.
- `src/accounts.js`: separate THB balance accounts/snapshots, explicit confirmation and soft-delete correction. Transactions store integer satang; snapshots do not mutate cash flow.
- `src/auth.js` / `src/session.js`: Access JWT verification and revocable passphrase sessions; public-device mode defaults to short-lived session cookies.
- Proposed `src/study.js` (PR #16): owner-scoped GET /api/study over existing external_tasks/sync_state. Explicit study metadata is filtered in SQL before bounding the list. No sync triggers, model calls, persistence or source mutations. Canonical Notion URLs use validated page IDs.
- `src/notion.js`: read-only Notion import with partial-sync protection. `src/reprocess.js`: retries unhandled fallback captures using original capture time.
- Proposed #19 Today hardening: the API derives imported navigation links only from validated Notion page IDs, the client allowlists canonical Notion HTTPS URLs, and the date filter plus completed-task lookup use real Bangkok calendar-day bounds. Untrusted cached `external_tasks.url` is never used for Today navigation.

## Capture flow
Raw capture → extraction → deterministic normalization/validation → duplicate and permission checks → save/read-back or Inbox → explicit user correction/confirmation. Validation runs again at confirmation. PR #15 extends validation to real calendar dates and decimal THB, skips event enrichment for invalid proposals, and exposes correction fields.

## Persistence and privacy
Migrations 0001–0009 define captures, proposed items, transactions, tasks, events, notes, audit/settings, imported tasks/sync state, sessions and separate balance tables. Queries are scoped to authenticated identity. Browser offline text is tab-memory only; the service worker caches only a static public shell, not authenticated API data.

## Environments and verification
Production Worker/D1 are `personal-life-os` / `plos-db`; staging uses distinct Worker/D1 names and no production Notion source. CI builds synthetic configs and uses ephemeral local databases. Production release is manual-only behind an explicit input and production environment. CI, staging deployment and production runtime must be reported separately.

The production deployment changes in PR #14 are not yet on main. The feature changes in PR #15 are not yet deployed. See PROGRESS.md for exact commit/run evidence and the runbook for release prerequisites.

## Proposed Study Hub boundary

The Study page opens Study OS and VocaBloom in separate tabs without sending task/user/session data or a referrer. It does not own their flashcards, quizzes or progress. Imported task completion remains in Notion. Missing connection, stale/error imports, fresh empty results and request failures are distinct states. Task data stays in authenticated tab DOM only; session lock clears it immediately and fences late requests. Shell cache moves to v8 with the same eight public assets, and `/api/study` stays outside the cache allowlist.

## Proposed routines module (PR #17; not on main)
- Adds `src/routines.js` with authenticated, owner-scoped routine APIs; `public/routines.js` for My Life routine plans and user-confirmed completion; `migrations/0010_routine_entries.sql` for persistent entries; and `docs/ROUTINES_MVP.md` for the contract.
- Distinguish planned routines from user-confirmed completion. Review migrations and audit/correction behavior on #17 before release. Do not reuse the superseded validator branch #18.
- PRs #14–#17 are separate proposals from main, so integration compatibility must be tested before any authorized merge.
