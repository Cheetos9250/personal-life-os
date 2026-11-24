-- Saved-clips library (TikTok / YouTube / Instagram / Facebook links + AI summary).
CREATE TABLE clips (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  url TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('youtube','tiktok','instagram','facebook','other')),
  title TEXT,
  author TEXT,
  thumbnail_url TEXT,
  caption TEXT,
  note TEXT,
  summary TEXT,
  key_points TEXT,
  tags TEXT,
  topic TEXT,
  ai_status TEXT NOT NULL DEFAULT 'pending' CHECK (ai_status IN ('pending','ok','failed')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX clips_url ON clips(user_email, url) WHERE deleted_at IS NULL;
CREATE INDEX clips_recent ON clips(user_email, deleted_at, created_at);
