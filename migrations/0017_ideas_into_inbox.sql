-- Ideas live in the Quick Inbox from now on (owner decision 2026-11-28): one place to jot things down.
-- Additive only: the old ideas table is kept as it is; open ideas are COPIED into the inbox once.
-- Numbers must be contiguous (scripts/check-migrations.py): open PRs renumber after this one, see HANDOFF.md.
ALTER TABLE inbox_notes ADD COLUMN created_by TEXT;
ALTER TABLE inbox_notes ADD COLUMN updated_at TEXT;
ALTER TABLE inbox_notes ADD COLUMN source_capture_id TEXT;
INSERT OR IGNORE INTO inbox_notes (id, user_email, text, created_at, created_by, updated_at, source_capture_id)
  SELECT 'ibx_' || substr(id, 6), user_email, text, created_at, created_by, updated_at, source_capture_id
  FROM ideas WHERE deleted_at IS NULL;
