-- Plan (Quick Inbox, projects, task board), bills & subscriptions, daily check-in.
-- Additive only: existing rows are untouched. Days are Asia/Bangkok calendar days ("YYYY-MM-DD").

-- Quick Inbox: a thought captured in one tap, sorted later (turn into a task, or mark it sorted).
CREATE TABLE inbox_notes (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  processed_at TEXT,
  task_id TEXT,
  deleted_at TEXT
);
CREATE INDEX inbox_notes_open ON inbox_notes(user_email, deleted_at, processed_at, created_at);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  name TEXT NOT NULL,
  goal_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX projects_user ON projects(user_email, deleted_at, status);

-- Tasks keep their old statuses (Backlog = todo/paused, Doing = in_progress, Done = done).
ALTER TABLE tasks ADD COLUMN project_id TEXT;
ALTER TABLE tasks ADD COLUMN goal_id TEXT;

-- Recurring bills and subscriptions. "Paid" saves a normal expense entry and moves next_due on.
CREATE TABLE bills (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  name TEXT NOT NULL,
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  category TEXT NOT NULL DEFAULT 'Bills',
  cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (cycle IN ('weekly','monthly','yearly')),
  anchor_day INTEGER NOT NULL DEFAULT 1,
  next_due TEXT NOT NULL,
  remind_days INTEGER NOT NULL DEFAULT 3 CHECK (remind_days BETWEEN 0 AND 30),
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  last_paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX bills_user ON bills(user_email, deleted_at, active, next_due);

-- One check-in row per day, filled in two passes. Morning: sleep hours + quality, morning energy.
-- Evening: mood, evening energy, glasses of water. Scales are 1-5.
CREATE TABLE checkins (
  user_email TEXT NOT NULL,
  day TEXT NOT NULL,
  mood INTEGER CHECK (mood IS NULL OR mood BETWEEN 1 AND 5),
  energy INTEGER CHECK (energy IS NULL OR energy BETWEEN 1 AND 5),
  energy_am INTEGER CHECK (energy_am IS NULL OR energy_am BETWEEN 1 AND 5),
  water INTEGER CHECK (water IS NULL OR water BETWEEN 0 AND 30),
  sleep_hours REAL CHECK (sleep_hours IS NULL OR (sleep_hours >= 0 AND sleep_hours <= 24)),
  sleep_quality INTEGER CHECK (sleep_quality IS NULL OR sleep_quality BETWEEN 1 AND 5),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_email, day)
);

-- Read-only copy of the Study OS feed (tasks, exams, timetable), refreshed from the Study OS Worker.
CREATE TABLE study_feed (
  user_email TEXT PRIMARY KEY,
  json TEXT,
  fetched_at TEXT,
  attempted_at TEXT,
  last_error TEXT
);
