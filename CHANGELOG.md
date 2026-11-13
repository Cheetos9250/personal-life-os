# Changelog

## 2026-11-13 — Unreleased atomic Inbox, auto-save audit and PWA upgrade safety
- Make Inbox confirmation claim/record/two audits one atomic D1 batch; guard stale discards and test concurrent confirmations including financial duplicate prevention.
- Add explicit no-due correction UI and browser E2E, update shell cache to v10.
- Reject unsupported Phase-1 L3 pending approval through the direct API, even if called without the disabled button.
- Make manual/automatic record INSERT and mandatory create-audit atomic, ensuring failed audits do not leave hidden cash-flow entries.
- Proposed PR #19 head `98c959a`: **282/282 Node tests**, Staging preflight, synthetic CPU and Chromium/WebKit E2E all successful; deploy skipped, no merge/live data changes.

## 2026-11-13 — Unreleased time parsing and Inbox approval integrity
- Make AI schedule context include previous-night events still overlapping the current Bangkok day.
- Reject malformed due timestamps instead of permissively normalizing invalid days or assuming a timezone.
- Reject impossible Thai colloquial hours and preserve `เที่ยงคืนครึ่ง` as 00:30.
- Prevent guessed AI `time_hint` replacing an explicit invalid time, prevent invalid explicit task deadline from silently falling back to 23:59.
- Require user correction for original `missing_json` fields before Inbox confirmation; fix uncovered 200-vs-422 integrity bug.
- Draft PR #19 `69fdc92`: **272/272 Node tests and all four CI workflows passed**, production deploy skipped. No merge, staging/production deploy, live D1/Notion data or secrets changed.

## 2026-11-13 — Unreleased routine-upgrade QA and Browser E2E stabilization
- Add in-memory SQLite regression for seeded 0009 → 0010 routine migration, preserving existing finance/task/capture/session/Notion/balance rows.
- Wait for account history to hydrate before cancellation assertion in Chromium/WebKit privacy E2E.
- Proposed #19 exact head `235edecb4`: **261/261 Node tests, 4/4 CI succeeded**. No production deploy, live D1 migration or merge.

## 2026-11-13 — Unreleased, unmerged PR #19 time-zone and Notion import safety
- Compare local/Notion deadlines, event conflicts and AI chat context by actual instants and consistent Bangkok-day rules; add dedicated synthetic regression suites.
- Reject malformed supplied Notion deadlines without overwriting cached due dates.
- Validate proposed combined head `9088583`: 259/259 Node tests, four successful workflows including Chromium/WebKit; deploy skipped.
- No main-branch, deployed-system, data, credentials or paid-provider changes.

## Additional security proposal — 2026-11-13 (unreleased)
- Draft PR #20: enforce exclusive expiry and strict integer NumericDate validation for Cloudflare Access JWTs, with optional `nbf` checking and synthetic signed-token regressions. Based on `main`; no authentication secrets or policies changed, and no release occurred.

## Unreleased Today event-boundary correction — 2026-11-13
- Draft PR #19: instant-aware event overlap across timezone offsets, half-open Bangkok calendar day, parsed `next_event` cutoff and synthetic boundary/owner-isolation tests. Initial fixture SQL quoting failed CI; corrected in `4bae1e187f1e9176bb5a2aafc9aa642a2594b104`. Exact-head CI must be checked; not deployed.


## Unreleased — proposed on 2026-11-13
- PR #16: replace Study placeholder with existing learning-tool links and a scoped read-only Notion task hub; show freshness/empty/error/truncation states, reject unsafe imported URLs, preserve logout privacy and verify responsive Chromium/WebKit behavior. No migrations or external learning-system changes.
- PR #15: accept valid decimal THB captures without floating point false rejection; reject impossible calendar dates/times; preserve malformed proposals for correction; validate manual task deadlines and corrected inbox data; use date-only transaction correction inputs. Six server/core regression tests and Chromium/WebKit correction scenarios added.
- PR #14: require 401/403 for unauthenticated deployment smoke checks, fail closed on prerequisite/pipeline errors, and execute the actual smoke shell against ten synthetic response/transport combinations.
- PR #13: refresh project/progress/next-steps documents, add architecture/decisions/changelog, and replace obsolete README setup directions with existing-project development/release guidance.

These changes are unmerged. No deployment or production migration is implied.

- PR #19 (unreleased): reject malformed Today dates; derive safe Notion links from validated page IDs, guard client links against untrusted schemes/hosts, and bound done-today tasks to the requested Bangkok day. Exact head `a8e9ede` passed 246/246 Node tests and 4/4 CI workflows; PR remains unmerged.

## Previously merged into source
- PR #1/#4: protected Notion import and integrated privacy/auth foundation.
- PR #5: separate manual THB account balance snapshots.
- PR #6/#9: disposable recovery tooling, CPU analytics and Chromium/WebKit E2E.
- PR #10/#11/#12: production deployment guardrails, regression tests and release/recovery runbook.

See PROGRESS.md for exact currently verified main and CI evidence. Merged source history is not a record of production releases.

## Additional proposed work — 2026-11-13 (unreleased)
- PR #17: manual routine planning and explicit confirmed completion in My Life; owner-scoped API, D1 migration, UI, browser and unit tests. Four GitHub CI workflows green at `648955a`.
- PR #18: experimental routine contract validator closed unmerged as superseded by #17; not shipped.
- PR #13 documentation refreshed for all seven handoff Markdown files; final CI must be checked at the resulting head.
- PR #14/#15/#16 remain unmerged and passed four workflows each at their reviewed heads. No production deploy or live data change.
