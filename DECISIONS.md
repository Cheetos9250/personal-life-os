# Decisions

## 2026-11-13 — Compare event instants, not mixed-offset ISO strings
Today event overlap must compare actual instants when stored event timestamps may contain `Z` or `+07:00`; lexical SQL comparisons can exclude overlapping events or include midnight-only events. Use a half-open Bangkok local-day interval and parsed instants for the next-event calculation. This fix is proposed only on unmerged PR #19. A failing synthetic fixture was corrected in a follow-up commit; do not infer latest-head CI results from prior green runs.


## 2026-11-13 — Continue existing branches; preserve release authority
Keep #13 for canonical status documentation and #14 for deployment smoke checks. Implement capture integrity independently in #15 from verified main. Do not merge or deploy any branch under the current authorization. This avoids coupling a user-facing correctness fix to deployment tooling.

## 2026-11-13 — Validate decimals without rounding invalid input
THB transaction values must be positive, below one million and have at most two decimal places. Validate the canonical decimal representation rather than exact binary `amount * 100` equality. Keep storage/report totals as integer satang. Sub-satang values remain invalid; the input is not silently rounded.

## 2026-11-13 — Validate dates before enrichment or persistence
Check real Gregorian calendar days (after Buddhist Era conversion) and Bangkok timestamp ranges. Invalid proposals stay recoverable with correction fields. Do not compute default event end/conflicts from invalid timestamps. Apply the same deadline rules at task mutation and inbox confirmation. Do not rewrite historical data automatically.

## 2026-11-13 — Verify executable workflow behavior
Run the actual production smoke-test shell with a fake curl and synthetic URL. Accept 401/403 only on curl success; reject 200, redirects, 404, 5xx, 000 and timeout/transport exits. These local tests do not exercise Cloudflare credentials or production state.

## 2026-11-13 — Resolve missing CI data through a second read path
A commit-specific connector query returned no main runs. The branch-wide Actions API returned successful push run 43356418233 and its skipped deployment job. Missing query results are inconclusive; preserve the actual run evidence rather than inferring failure or success.

## 2026-11-13 — Fail closed on imported links and Today date boundaries
Importing a third-party URL is not authorization to render it as a clickable navigation target. Today uses canonical Notion page IDs on the API and checks the exact HTTPS Notion host/path on the client; invalid IDs produce a non-clickable label. Reject impossible Today dates with HTTP 400. Count completed tasks in the half-open Bangkok local-day interval `[start, next start)` rather than including all future completions. These are unmerged changes on PR #19, tested with synthetic records.

## Product boundary
Life OS coordinates study tasks and learning progress. Existing Study OS/VocaBloom own their learning engines. Routine/study captures currently remain notes; structured logging and a Study hub are future work, not completed features.

## 2026-11-13 — Reuse existing learning destinations

PR #16 links to the inspected deployed Study OS root and VocaBloom subpath in `Cheetos9250/study-os`. Both URLs returned HTTP 200. No changes were made to those systems, and opening them does not imply completed learning or cross-system progress sync.

## 2026-11-13 — Study reads explicit metadata from the current cache

Select only this owner's open Notion rows with Study Type or recognized study Life Area values. Include future and undated tasks, filter before the 100-task limit and label truncation. Do not guess categories from titles or introduce a second learning engine. Keep GET /api/study free of sync triggers and all writes; construct safe Notion page links from IDs. Reuse existing import freshness without hiding stale tasks or claiming an empty result is proof of no remaining work. Preserve public-device logout and request-order fences.

## 2026-11-13 — Check pending changes together without merging

A separate local snapshot applies the #14/#15/#16 proposals for integration testing (224/224 tests). This verifies compatibility without updating main or merging any PR. Each branch still has its own exact-head CI and review scope.

## 2026-11-13 — Reuse existing routines MVP
PR #17 already implements authenticated routines, UI and D1 schema. Close redundant PR #18 unmerged rather than maintain a second incompatible routine contract. Future routine changes must target #17 or a compatible follow-up after review. Passing CI does not authorize merge or production deployment.
