# Claude Review Request — Notion Full Snapshot Safety

## Scope
Review branch `fix/notion-safe-full-snapshot-review` against `main` in private repository `Cheetos9250/personal-life-os`. This is a **Draft PR**. No production deploy, merge or Notion writes are authorized.

## Goal
Fix a risk in `src/notion.js`: earlier code fetched at most ten pages and would still close all existing external tasks not seen even when pagination was incomplete.

## Change
- Require complete, structurally valid paginated response before any reconcile.
- Reject missing/repeated cursors, duplicate page IDs and truncated 10-page snapshots.
- Use D1 transactional `batch()` to atomically upsert and close missing tasks.
- Fence overlapping sync attempts with a unique ISO marker and guarded writes.
- Preserve prior successful snapshot on errors and record safe error codes.
- Update the node:sqlite D1 test shim with transactional batch.
- Add 10 focused regression tests in `test/notion-sync.test.js`.

## How to review
1. Inspect the PR diff and exact SQL placeholder counts and SQLite `INSERT ... SELECT ... WHERE ... ON CONFLICT` behavior.
2. Evaluate error conditions, concurrency, legitimate empty snapshots, D1 limits, and Notion API pagination.
3. Run `npm ci && npm test`; report actual counts from CI.
4. Evaluate whether a large snapshot should impose an explicit cap and whether long D1 batches fit Workers limits.
5. Identify any security, data loss or compatibility risks without assuming successful production sync.
6. Provide severity, file/line reference, a minimal reproduction and proposed fix for each finding.

## Non-goals
- No live Notion query or real token usage.
- No changes to Notion, Cloudflare production D1 or existing Study OS.
- No auto-merge. Owner approval and UAT are required before deployment.

## Known limitations
- The live Notion connection and D1 production recovery have NOT been verified.
- Tests use mocked Notion pagination and in-memory SQLite; they are not production evidence.
- A full 1,000-row D1 batch may need additional performance validation.
