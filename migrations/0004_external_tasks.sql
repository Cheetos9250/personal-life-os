-- INT-04 / STU-02: tasks read (read-only) from the existing Notion "Task" database.
-- Notion stays the source of truth for these rows; the app never writes back.
CREATE TABLE external_tasks (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  source TEXT NOT NULL,                 -- 'notion'
  source_id TEXT NOT NULL,              -- Notion page id
  title TEXT NOT NULL,
  due TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  study_type TEXT,
  life_area TEXT,
  task_source TEXT,                     -- Manual / Google Classroom
  url TEXT,
  status TEXT NOT NULL DEFAULT 'open',  -- open | closed (done or no longer returned by Notion)
  last_edited TEXT,
  synced_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE UNIQUE INDEX external_tasks_src ON external_tasks(user_email, source, source_id);
CREATE INDEX external_tasks_open ON external_tasks(user_email, status, due);

CREATE TABLE sync_state (
  user_email TEXT NOT NULL,
  source TEXT NOT NULL,
  last_ok_at TEXT,
  last_attempt_at TEXT,
  last_error TEXT,
  open_count INTEGER,
  PRIMARY KEY (user_email, source)
);
