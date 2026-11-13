# Combined integration validation

## Candidate
Draft PR #19 combines #15 capture integrity, #16 read-only Study Hub, and #17 manual Routines. The branch is **not** deployed and is not an authorization to merge.

## Verification
- Exact combined head `786e94e84be9c65ccde95629dbfb5bd0e0082372` completed four successful GitHub workflows: Test and Deploy, Staging preflight (no deploy), Synthetic Notion CPU profile, and Browser E2E (Chromium/WebKit).
- A later commit adds a Study freshness fix and regression test: Notion sync timestamps more than five minutes in the future are marked stale, while cached tasks remain read-only. CI on the new head must be checked separately.
- CI uses synthetic credentials and isolated test environments; it does not establish a successful production deployment, real Notion connectivity, or iPad Safari UAT.

## Release gates
1. Verify all four workflows pass on the **latest** PR #19 commit.
2. Review branch diff for capture, Study and Routine regressions, including owner isolation, no-store and logout cleanup.
3. Test manual routine completion on iPad Safari, and Study links/navigation at mobile widths.
4. Verify migration `0010_routine_entries.sql` against a disposable upgrade copy; production migration needs separate authorization and backup.
5. Resolve PR ordering, perform human review and request explicit approval before any merge/deployment.

## Safety
No production D1 changes, secrets edits, merge or deployment were performed as part of this validation.
