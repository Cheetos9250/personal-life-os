-- Idea stage for Quick Inbox items (raw -> exploring -> building). Additive only: old rows become 'raw'.
-- "To task" still ends the pipeline: the item becomes a Backlog task.
ALTER TABLE inbox_notes ADD COLUMN stage TEXT NOT NULL DEFAULT 'raw';
