# Account Balance / Wallet Tracking — MVP

**Privacy:** This is manual, owner-confirmed, THB-only balance tracking. It does not connect to or control any bank. It does not read bank emails or slips. It does not infer account names from a Quick Capture.

**Accounting:** A balance is a stock (amount held at an instant). Income and expenses are flows (money received/paid). The `transactions` table, month reports, expenses, incomes and categories are independent of `balance_accounts` and `account_balance_snapshots`. An expense does **not** automatically subtract from a manually recorded account balance. Display the latest snapshot date and note that it might be stale.

**Schema:** `migrations/0009_account_balances.sql` creates separate THB-only accounts (cash/bank/ewallet) and append-only snapshot history with soft deletion for corrections. Values are whole **satang** (integer), up to THB 99,999,999.99. All queries scoped to `user_email`. Account names unique among active accounts; archived accounts retained for exports. A snapshot always has a server-supplied observation timestamp.

**API:** Login required, mutations require CSRF header.
- `GET /api/accounts`: active accounts with last known snapshot, partial known total and warning.
- `POST /api/accounts`: name, kind (cash/bank/ewallet); never auto-open a bank account.
- `DELETE /api/accounts/:id`: explicit `confirm:true` to archive the *Life OS record*.
- `GET /api/accounts/:id/snapshots`: 50 most recent, excludes soft-deleted entries.
- `POST /api/accounts/:id/snapshots`: explicit `confirm:true`, `amount_thb` decimal string, and `idempotency_key`; returns `saved` or `already_recorded`.
- `DELETE /api/accounts/:id/snapshots/:snapshotId`: explicit `confirm:true`, soft-delete and audit log. Earlier snapshot becomes latest if latest deleted.

**Quick Capture:** A text such as `เงินคงเหลือ 749.11 บาท` remains `balance_snapshot/not_recorded` until user selects an account and confirms. UI provides a shortcut to the account form; no automatic saving or single default wallet.

**Data export:** Both new tables included in the existing authenticated JSON export.

**Excluded for MVP:** automatic bank sync, inferred balances, transfers, reconciliation of expenses with balances, multiple currencies, debts/credit card liabilities, editing historical dates and calculating net worth.

**Release:** Draft PR only. Do not merge, deploy Staging or Production, run D1 migrations on live data, or create wallets for the user without review and manual approval.
