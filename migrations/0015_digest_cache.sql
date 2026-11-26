-- Cached AI digest text, so opening Today many times does not call the AI every time. Additive only.
CREATE TABLE digest_cache (
  user_email TEXT NOT NULL,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_email, kind, day)
);
