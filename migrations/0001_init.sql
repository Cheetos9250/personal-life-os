-- Personal Life OS — Phase 1 schema (APP-04). Money is stored in satang (integer) to avoid float errors.
-- Every record: stable id, owner (user_email), created/updated timestamps, source reference, soft delete.

CREATE TABLE captures (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL,
  user_email TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'quick_capture',
  text TEXT NOT NULL,
  client_time TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Bangkok',
  result_json TEXT,
  model TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX captures_idem ON captures(user_email, idempotency_key);
CREATE INDEX captures_created ON captures(user_email, created_at);

CREATE TABLE capture_items (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  capture_id TEXT NOT NULL REFERENCES captures(id),
  item_index INTEGER NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('needs_info','needs_confirmation','needs_approval','unauthorized','confirmed','discarded')),
  reasons TEXT,
  proposed_json TEXT NOT NULL,
  missing_json TEXT,
  record_type TEXT,
  record_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX capture_items_open ON capture_items(user_email, status);

CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('expense','income')),
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  currency TEXT NOT NULL DEFAULT 'THB',
  category TEXT NOT NULL DEFAULT 'Other',
  description TEXT,
  occurred_at TEXT NOT NULL,
  reference TEXT,
  source_capture_id TEXT,
  created_by TEXT NOT NULL,
  inferred_fields TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX transactions_ref ON transactions(user_email, reference) WHERE reference IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX transactions_day ON transactions(user_email, occurred_at);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  title TEXT NOT NULL,
  notes TEXT,
  due TEXT,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high','medium','low')),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','paused','done')),
  estimated_minutes INTEGER,
  started_at TEXT,
  completed_at TEXT,
  source_capture_id TEXT,
  created_by TEXT NOT NULL,
  inferred_fields TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX tasks_open ON tasks(user_email, status, due);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  title TEXT NOT NULL,
  start TEXT NOT NULL,
  "end" TEXT NOT NULL,
  schedule_type TEXT NOT NULL DEFAULT 'fixed' CHECK (schedule_type IN ('fixed','flexible')),
  location TEXT,
  source_capture_id TEXT,
  created_by TEXT NOT NULL,
  inferred_fields TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK ("end" > start)
);
CREATE INDEX events_start ON events(user_email, start);

CREATE TABLE ideas (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  text TEXT NOT NULL,
  tags TEXT,
  source_capture_id TEXT,
  created_by TEXT NOT NULL,
  inferred_fields TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE activity_log (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  at TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('user','ai','system')),
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  capture_id TEXT,
  detail_json TEXT
);
CREATE INDEX activity_log_at ON activity_log(user_email, at);

CREATE TABLE settings (
  user_email TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
