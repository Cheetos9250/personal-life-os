# Capture money and calendar integrity

## Problem and behavior

- Valid THB values such as 0.29, 1.10 and 10.12 previously failed the cent check because binary floating point multiplication was compared for exact equality. Validation now checks the decimal representation, preserving the existing positive, under-THB-1,000,000 and two-decimal limits. It does not round sub-satang input. Storage and reports continue using integer satang.
- Explicit dates such as 31/2/2569 previously produced impossible ISO dates. Calendar validation checks a UTC round trip, including Gregorian leap-year rules after Buddhist Era conversion. Invalid date phrases remain unresolved for user correction.
- Extraction and inbox confirmation now validate real dates and Bangkok timestamps (00–23 hours, 00–59 minutes/seconds). Manual task create/edit uses the same deadline validation. Invalid fields are exposed for correction; transaction dates use a date-only browser input. Empty/null deadlines remain supported.
- Invalid event proposals previously reached default-end calculation and could throw `Invalid time value`. Default duration and conflict lookup now run only after event validation passes. The original capture and pending item remain available for correction; confirmation revalidates the corrected proposal.

## Verification

`test/capture-integrity.test.js` exercises 499 valid decimal values plus invalid amounts, leap years, malformed dates/times, capture-to-SQLite-to-report with idempotent replay, recovery of malformed AI events, and task create/edit rejection without partial edits. All six regression tests failed on the pre-fix implementation. Chromium/WebKit E2E also exercise the actual correction controls and submitted date formats with synthetic proposals.

Run `npm test` and the offline migration/recovery checks before review. Browser automation uses synthetic credentials and an ephemeral local database; it does not establish deployment or production readiness.

## Scope

No schema migration, production data correction, bank connection, Study OS or VocaBloom change. Existing malformed records are not rewritten. Production merge/deployment remains separately authorized. This patch is independent of the deployment workflow changes in PR #14.
