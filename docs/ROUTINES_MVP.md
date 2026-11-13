# Manual routines MVP

## Behavior and ownership

My Life becomes a manual routine journal. Entries are explicitly `planned` or `done`. Planning, viewing a page, sending a chat message or the passage of time never marks a routine complete. There is no new recurring scheduler, AI auto-write or Notion Routine Tracker synchronization.

The form defaults to planned. A completed entry requires an explicit timestamp in Bangkok time and user confirmation. Existing plans have a separate “done now” confirmation. Plans retain their original target day; completed entries appear on their actual completion day. Reopening moves them back to the original plan day. Soft deletion and reopening preserve audit history. Correct text/details by deleting and recreating an entry in this MVP; arbitrary in-place editing is not exposed.

Quick Capture routine/study messages still become notes. `source_capture_id` is optional in the API and must belong to the signed-in user; its presence never permits automatic completion. No old notes or Notion entries are backfilled.

## API

All endpoints require authentication, mutations use the existing CSRF header and explicit `confirm:true`, and all responses are no-store.

- `GET /api/routines?date=YYYY-MM-DD`: this user's plans targeted for the selected Bangkok day and completed entries actually performed that day. Returns up to 100 entries, `has_more`, a limit and counts for displayed entries only.
- `POST /api/routines`: activity (1–120 characters), category (`personal`, `study`, `self_care`, `exercise`, `other`), explicit status, target/entry date, notes (up to 1,000), stable idempotency key and optional owner-scoped source capture. Done records require `occurred_at` matching their entry day; planned records cannot carry a completion time.
- `POST /api/routines/:id/complete`: explicit actual timestamp and `expected_version`; planned only. Actual time may differ from the original target day.
- `POST /api/routines/:id/reopen`: explicit `expected_version`; done only, clearing completion time and retaining original plan day.
- `DELETE /api/routines/:id`: explicit `expected_version`; soft delete, preserving audit and idempotency tombstone.

Timestamps must be real Bangkok calendar values. Future completion is rejected beyond a five-minute clock-skew tolerance. Creation keys are unique per user; changed payloads and deleted-key replays return 409. An exact replay returns the current row, not a false claim that its original status is still active.

State changes use optimistic versions. An atomic D1 batch updates the row and adds an audit entry gated by a unique operation ID, so rejected/stale requests cannot add an audit record. The UI explicitly treats shared API 409 payloads as errors and reloads rather than claiming success.

## Schema, export and privacy

`0010_routine_entries.sql` is additive: routine entries, per-user idempotency and day indexes. There is no backfill or change to existing tables/data. The API deliberately returns a small public row shape; authenticated JSON export includes full routine records, including deletion history, scoped to their owner. Offline migration/recovery checks include the new table and its optional capture reference.

The new public `routines.js` module is the ninth static shell asset; cache version is v10 (bumped after the later Inbox UI update). Authenticated routine data and drafts are never cached or stored in localStorage. Session lock clears forms, notes, dates and lists immediately and fences in-flight loads and saves. Refreshes are ordered; failed refreshes clear old data. Stable create retry keys live only in tab memory and are discarded when the session locks.

## Verification and release boundary

Ten API/SQLite tests and four client tests cover explicit plans/completion, input validation, idempotency/tombstones, owner/auth/CSRF isolation, concurrent versions/audit, atomic write failure, source captures/exports, Bangkok day views, bounded lists, logout races, request ordering and shared-API conflicts. Browser E2E uses real local Worker/D1 for plan/confirm/persist/reopen/conflict/delete/export, safe text, 390/820/1280px layouts and logout privacy. Final CI evidence belongs in the PR and canonical PROGRESS.md.

Local exact-branch tests: 209/209. Clean migration and existing-data upgrade: 10/10; synthetic backup/recovery preserves the routine and capture relationship. No real D1 migration, production data write, Notion mutation, secret change, merge or deployment is authorized or performed. Migration 0010 requires a separately reviewed release. Real iPad Safari UAT remains outstanding.
