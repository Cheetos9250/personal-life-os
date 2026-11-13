-- Separate point-in-time account balances from cash-flow transactions.
-- Currency intentionally THB-only in the first MVP. Existing transactions unaffected.
CREATE TABLE balance_accounts (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','bank','ewallet')),
  currency TEXT NOT NULL DEFAULT 'THB' CHECK (currency = 'THB'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE UNIQUE INDEX active_balance_account_names ON balance_accounts(user_email, name COLLATE NOCASE) WHERE archived_at IS NULL;
CREATE INDEX balance_accounts_user ON balance_accounts(user_email, archived_at);

CREATE TABLE account_balance_snapshots (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES balance_accounts(id),
  balance_satang INTEGER NOT NULL CHECK (balance_satang >= 0 AND balance_satang <= 9999999999),
  currency TEXT NOT NULL DEFAULT 'THB' CHECK (currency = 'THB'),
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source='manual'),
  idempotency_key TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX balance_snapshot_idempotency ON account_balance_snapshots(user_email,idempotency_key);
CREATE INDEX balance_history ON account_balance_snapshots(user_email,account_id,deleted_at,observed_at DESC,created_at DESC);
