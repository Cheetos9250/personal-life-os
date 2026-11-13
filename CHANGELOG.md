# Changelog

## Unreleased — proposed on 2026-11-13
- PR #16: replace Study placeholder with existing learning-tool links and a scoped read-only Notion task hub; show freshness/empty/error/truncation states, reject unsafe imported URLs, preserve logout privacy and verify responsive Chromium/WebKit behavior. No migrations or external learning-system changes.
- PR #15: accept valid decimal THB captures without floating point false rejection; reject impossible calendar dates/times; preserve malformed proposals for correction; validate manual task deadlines and corrected inbox data; use date-only transaction correction inputs. Six server/core regression tests and Chromium/WebKit correction scenarios added.
- PR #14: require 401/403 for unauthenticated deployment smoke checks, fail closed on prerequisite/pipeline errors, and execute the actual smoke shell against ten synthetic response/transport combinations.
- PR #13: refresh project/progress/next-steps documents, add architecture/decisions/changelog, and replace obsolete README setup directions with existing-project development/release guidance.

These changes are unmerged. No deployment or production migration is implied.

## Previously merged into source
- PR #1/#4: protected Notion import and integrated privacy/auth foundation.
- PR #5: separate manual THB account balance snapshots.
- PR #6/#9: disposable recovery tooling, CPU analytics and Chromium/WebKit E2E.
- PR #10/#11/#12: production deployment guardrails, regression tests and release/recovery runbook.

See PROGRESS.md for exact currently verified main and CI evidence. Merged source history is not a record of production releases.
