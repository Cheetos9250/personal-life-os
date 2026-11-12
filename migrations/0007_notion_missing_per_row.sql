-- Additive, backward-compatible per-task missing evidence and import freshness.
-- Do NOT edit 0001–0006: production may already have applied them.
ALTER TABLE external_tasks ADD COLUMN first_missing_at TEXT;
ALTER TABLE external_tasks ADD COLUMN last_missing_at TEXT;
ALTER TABLE sync_state ADD COLUMN last_import_at TEXT;
-- Columns suspicious_hash/suspicious_runs from 0006 are retained for rollback compatibility.
