# Real D1 Time Travel rehearsal — disposable remote database only

This runbook verifies genuine Cloudflare D1 Time Travel without touching **either** existing database:
- Production: `plos-db`
- Staging with owner UAT data: `plos-db-staging`

The single-use database name is derived from the GitHub workflow run: `plos-restore-drill-<run_id>-<attempt>`. The drill reads the D1 inventory, requires distinct Production and Staging UUIDs, rejects a pre-existing disposable name, and refuses to create another database when the account inventory reaches 10. It fails closed if identity checks fail.

With **manual approval only**, the script creates a temporary D1, applies just the independent migration `0009_account_balances.sql`, inserts synthetic wallet and THB 749.11 balance, captures a genuine D1 bookmark, simulates corruption, calls the genuine Restore API and verifies restored values. It then deletes **only that same newly created disposable database**, comparing the name and UUID again immediately before deletion, even if a test fails.

The script does not export or query owner records, does not interact with any bank, does not deploy a Worker and has no access to Notion. A local mocked-API unit suite exercises fail-closed and cleanup guards without any credentials or remote modifications. Existing Staging/Production databases are used for identity comparisons **only**.

**Important:** Free D1 supports only 10 databases and 7 days of Time Travel; Paid allows 30 days. Creation and restore may fail if the account is at the limit, lacks a D1 Write-scoped API token or Cloudflare reports the DB as legacy/alpha. Any failure MUST be reported rather than called successful. The documented test database is disposable; any cleanup failure needs manual examination of the synthetic `plos-restore-drill-...` resource, never a broad delete.

Official references:
- https://developers.cloudflare.com/d1/reference/time-travel/
- https://developers.cloudflare.com/d1/platform/limits/
- https://developers.cloudflare.com/api/resources/d1/subresources/database/subresources/time_travel/methods/restore/

A successful rehearsal proves a real **single-table-pair balance snapshot** Time Travel restore on a disposable database. It does **not** establish that Production can be rolled back without loss of unrelated more recent writes, nor replace an end-to-end app recovery plan.

## Ambiguous creation and cleanup incident procedure

**Do not automatically delete by name.** A timed-out or malformed CREATE response may mean Cloudflare created a database but the client never received its UUID. The script intentionally fails rather than guessing ownership or deleting a database returned by a later inventory query.

1. Record the GitHub Actions run ID, attempt number, timestamp, and the expected disposable name `plos-restore-drill-<run_id>-<attempt>`. Never paste Cloudflare API tokens into issues or logs.
2. With a **read-only** D1 inventory view, compare the exact expected name, UUID, and creation time against the preflight inventory. Confirm that `plos-db` and `plos-db-staging` still have their original, distinct UUIDs. A matching name alone is insufficient proof of ownership.
3. If the temporary database is absent, record the CREATE/cleanup failure and stop. If it is present, **quarantine it for manual review**; do not rerun the same attempt, restore, or delete it automatically.
4. Only after an authorized owner verifies the resource identity and separately approves deletion should a narrowly scoped cleanup be considered. Never use wildcard names, a bulk delete, or the Production/Staging UUIDs.
5. If restoration and cleanup both fail, inspect the primary failure retained in the error `cause` alongside the cleanup failure. The workflow remains failed until deletion is independently confirmed.

## Release gate

The manually dispatched workflow on `main` intentionally checks out a pinned reviewed commit. Changes to this PR branch do **not** automatically change the code executed by that workflow. Before any real drill, independently review the new SHA, its test results, the exact workflow ref, staging-only credentials, account quota, and approval scope. Updating the pinned SHA is a separate reviewed change; do not assume a green PR CI authorizes remote D1 mutation.

## PR #6 integration and acceptance checklist

PR #6 is based on `feat/account-balances-wallet-mvp` (the account-balances feature branch), **not directly on `main`**. Its green checks apply to the PR head and test harness; they do not prove that the entire dependency chain has been merged or that the manually dispatched workflow on `main` runs this revision.

- [x] Mocked D1 tests cover disposable ownership, quota, malformed responses, restore failures, cleanup failures, and API method/path validation.
- [x] Browser E2E, staging preflight, synthetic CPU profile, and Test and Deploy passed on PR head `dc7005b97632cbc251a502c78a364e84438f2d36` (checked in GitHub Actions). Recheck if the PR head changes.
- [x] Rechecked all four CI workflows on PR head `dc7005b97632cbc251a502c78a364e84438f2d36`: all completed successfully. Any later commit requires a fresh check.
- [x] Confirmed dependency ordering from GitHub: PR #6 targets PR #5 (`feat/account-balances-wallet-mvp`), which targets PR #4 (`integration/phase1-safety-foundation`). Merge/rebase sequencing still requires separate review and approval; none have been merged by this check.
- [x] Read-only inspection of the manually dispatched workflow on `main` confirmed its pinned checkout SHA: it currently references `69f5fa4a5ef683ce8adc00705a3e9d22757fceab`, not the latest PR head. Changing this pin requires a separate review and explicit approval; the current workflow must not be represented as running the newest PR code.
- [ ] Verify Cloudflare D1 inventory and quota read-only, and verify staging-scoped token permissions without disclosing credentials.
- [ ] Obtain explicit approval **specifically** for remote create/restore/delete of a new disposable D1 before running the manual workflow.
- [ ] Run a real remote drill only after approval, and independently confirm cleanup; otherwise report the drill as unverified.
- [ ] Obtain separate approval for any merge, Production deployment, or existing-database migration.

**Current conclusion:** Automated mocked and browser tests passing is a code-quality milestone, **not** proof of a real Cloudflare Time Travel restore. Do not label remote recovery validated until the remote drill and cleanup are both confirmed.


## Preflight decision and remaining external gates (2026-11-13)

**Code-only verdict:** The tested PR #6 code head `dc7005b97632cbc251a502c78a364e84438f2d36` passed all four GitHub Actions workflows. These are mocked/isolated checks, not proof of a real remote D1 restore.

**Dependency order:** PR #4 (Phase 1 integration) → PR #5 (account balances) → PR #6 (this disposable drill). All require their own review and explicit merge approval. Do not merge PR #6 directly into `main` while its base is still PR #5.

**Manual workflow discrepancy:** The workflow on `main` checks out pinned SHA `69f5fa4a5ef683ce8adc00705a3e9d22757fceab`. It will **not** run this PR's tested SHA unless the workflow is separately updated and reviewed. Never treat this PR's CI result as validation of that older pinned workflow code.

**External prerequisites still unverified:** read-only Cloudflare account D1 inventory/quota, staging token permissions, environment approvals, and actual Time Travel availability. No credentials should be pasted into issues or logs.

**Required separate approvals:** (1) updating the immutable checkout pin on `main`, if proposed; (2) creating/restoring/deleting a new synthetic disposable D1; (3) any PR merge, production deployment, or migration on existing databases. A generic request to continue development is not approval for these operations.

**Remote outcome criterion:** A real drill is only complete after a valid preflight, verified synthetic restore, and independently confirmed deletion of the newly created disposable D1. If cleanup is uncertain, quarantine and investigate; do not auto-delete by name.

## Code-complete handoff (2026-11-13)

At the verified code head `dc7005b97632cbc251a502c78a364e84438f2d36`, all four CI workflows completed successfully. No additional speculative guard changes are required for the code-only review. **Freeze code changes** unless a concrete failing test, review finding, or remote preflight evidence requires a fix. This documentation-only update does not change executable drill code.

The PR remains a **Draft** with base PR #5, which itself depends on PR #4. Do not call the feature merged, deployed, or remotely validated. The separate remote rehearsal remains gated on the workflow pin, verified Cloudflare inventory and staging permissions, specific mutation approval, and independent cleanup confirmation. Production and existing Staging data remain out of scope.
