-- Life modules: habits, journal, long-term goals, skincare (routine, products, skin progress).
-- Days are Asia/Bangkok calendar days ("YYYY-MM-DD").
CREATE TABLE habits (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX habits_user ON habits(user_email, archived_at, created_at);

CREATE TABLE habit_checks (
  user_email TEXT NOT NULL,
  habit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_email, habit_id, day)
);
CREATE INDEX habit_checks_day ON habit_checks(user_email, day);

CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  day TEXT NOT NULL,
  mood INTEGER CHECK (mood IS NULL OR mood BETWEEN 1 AND 5),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX journal_recent ON journal_entries(user_email, deleted_at, day, created_at);

CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  title TEXT NOT NULL,
  why TEXT,
  target_date TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','dropped')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  steps TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX goals_user ON goals(user_email, deleted_at, status);

CREATE TABLE skin_products (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',
  slot TEXT NOT NULL DEFAULT 'both' CHECK (slot IN ('am','pm','both')),
  opened_at TEXT,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX skin_products_user ON skin_products(user_email, deleted_at);

CREATE TABLE skin_logs (
  user_email TEXT NOT NULL,
  day TEXT NOT NULL,
  am INTEGER NOT NULL DEFAULT 0,
  pm INTEGER NOT NULL DEFAULT 0,
  rating INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  concerns TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_email, day)
);

-- Progress photos are small client-compressed JPEG data URLs (single user, a few per month).
CREATE TABLE skin_photos (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  day TEXT NOT NULL,
  image TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX skin_photos_user ON skin_photos(user_email, deleted_at, day);
