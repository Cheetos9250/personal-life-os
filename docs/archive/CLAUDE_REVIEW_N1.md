# Claude independent review — N1 repair

Updated PR #1 on branch `fix/notion-safe-full-snapshot-review`.

## Confirmed N1 scenario
Seed 6 open tasks. Notion completes 4 and introduces NEW, returning `a,NEW`.
Previously every sync returned `notion_suspicious_drop` and never imported NEW.

## Repair
- A complete suspicious snapshot now imports all visible rows and releases the lease.
- Keeps missing legacy rows visible and retains the last trusted `open_count` and `last_ok_at` while under review.
- Stores a SHA-256 signature of sorted Notion page IDs and consecutive count in two new columns (migration 0006).
- On the third consecutive identical suspicious snapshot, accepts the drop, closes rows absent from that stable snapshot, and clears warning.
- A changed snapshot resets the counter, to avoid agreeing to unstable input.
- Other two-snapshot missing reconciliation is preserved for normal-size changes.

## Review instructions
1. Review `src/notion.js` N1 changes and `migrations/0006_notion_suspicious.sql`; confirm SQL binds, lease fencing and atomic finalization.
2. Run the full CI test suite; verify three N1 regressions (6→2+new, changed fingerprint, empty snapshot).
3. Look for issues with partial database writes, old `open_count`, repeated false-positive snapshots, and warning reporting.
4. Evaluate whether acceptance after 3 stable snapshots gives enough safeguards against persistent missing permissions.
5. Confirm that Production deployment remains skipped and no changes have been applied to Cloudflare or Notion.

Staging remains unprovisioned; review is code-only, not production readiness.
