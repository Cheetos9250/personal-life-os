-- Safe read-only Notion sync: wait for two full missing snapshots; enforce lease.
ALTER TABLE external_tasks ADD COLUMN missing_runs INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_state ADD COLUMN active_run_id TEXT;
ALTER TABLE sync_state ADD COLUMN lease_expires_at TEXT;
