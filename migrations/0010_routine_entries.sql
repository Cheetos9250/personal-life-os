-- Additive manual routine journal. No backfill or automatic completion.
CREATE TABLE routine_entries (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  activity TEXT NOT NULL CHECK(length(activity) BETWEEN 1 AND 120),
  category TEXT NOT NULL CHECK(category IN ('personal','study','self_care','exercise','other')),
  status TEXT NOT NULL CHECK(status IN ('planned','done')),
  entry_date TEXT NOT NULL,
  occurred_at TEXT,
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 1000),
  source_capture_id TEXT REFERENCES captures(id),
  idempotency_key TEXT NOT NULL,
  request_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  last_action_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK((status='planned' AND occurred_at IS NULL) OR (status='done' AND occurred_at IS NOT NULL))
);
CREATE UNIQUE INDEX routine_idempotency ON routine_entries(user_email,idempotency_key);
CREATE INDEX routines_planned_day ON routine_entries(user_email,deleted_at,status,entry_date);
CREATE INDEX routines_done_time ON routine_entries(user_email,deleted_at,status,occurred_at);
