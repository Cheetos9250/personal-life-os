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
