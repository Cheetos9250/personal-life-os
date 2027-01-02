-- Private health entries and the replaceable copy of the owner's food notes.
CREATE TABLE health_entries (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  time TEXT,
  data TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX health_entries_user_kind_day ON health_entries (user_email, deleted_at, kind, day);

CREATE TABLE food_log (
  user_email TEXT NOT NULL,
  day TEXT NOT NULL,
  slot TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX food_log_user_day ON food_log (user_email, day);
