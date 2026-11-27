-- Chances: per-source on/off. A row means the user switched that source OFF. Additive only: new table.
CREATE TABLE opp_source_off (
  user_email TEXT NOT NULL,
  source_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_email, source_id)
);
