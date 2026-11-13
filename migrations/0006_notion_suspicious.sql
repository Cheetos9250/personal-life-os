-- N1: Track repeated suspicious complete snapshots without blocking new task imports.
-- This is additive; do not edit already-applied migrations 0001–0005.
ALTER TABLE sync_state ADD COLUMN suspicious_hash TEXT;
ALTER TABLE sync_state ADD COLUMN suspicious_runs INTEGER NOT NULL DEFAULT 0;
