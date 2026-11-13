# Decisions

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

## Product boundary
Life OS coordinates study tasks and learning progress. Existing Study OS/VocaBloom own their learning engines. Routine/study captures currently remain notes; structured logging and a Study hub are future work, not completed features.
