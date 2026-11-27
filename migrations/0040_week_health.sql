-- Weekly planner blocks + "did you exercise" on the daily check-in. Additive only.
-- Numbered 0040 on purpose: open PRs use 0017-0032, so a high number avoids a collision when they merge.
ALTER TABLE checkins ADD COLUMN exercise INTEGER CHECK (exercise IS NULL OR exercise IN (0,1));

-- User-entered week blocks (class, study, case-competition work, free time, other) and deadlines (no times needed).
CREATE TABLE week_blocks (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  day TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('class','study','case','free','deadline','other')),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX week_blocks_day ON week_blocks(user_email, deleted_at, day);
