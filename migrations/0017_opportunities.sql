-- Opportunity tracker (scholarships, deals, other chances). Additive only: new table, nothing existing is touched.
-- id = hash of the cleaned link, title_key = normalised title; both are unique per user so the same item is never stored twice.
CREATE TABLE opportunities (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'scholarship',      -- scholarship | deal | other
  title TEXT NOT NULL,
  title_key TEXT NOT NULL,
  url TEXT,
  source TEXT,
  summary TEXT,
  deadline TEXT,                                  -- YYYY-MM-DD or NULL (not found / unknown)
  score INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new',             -- new | interested | applied | skip
  note TEXT,
  found_at TEXT NOT NULL,
  published_at TEXT,
  notified_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (user_email, title_key)
);
CREATE INDEX idx_opps_user_status ON opportunities (user_email, status, deadline);
