-- Daily news digest. Additive only: three new tables, nothing existing is touched.
-- news_items keeps only what was PICKED for a day (title, link, outlet, our own short summary): never article text.
-- title_key is unique per user so the same story is never picked twice.
CREATE TABLE news_items (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  day TEXT NOT NULL,                       -- Bangkok day it was picked for (YYYY-MM-DD)
  rank INTEGER NOT NULL DEFAULT 0,         -- 0 = first in that day's digest
  region TEXT NOT NULL DEFAULT 'th',       -- intl (International) | th (Thailand)
  topic TEXT NOT NULL,                     -- econ | tech | edu | general | markets
  title TEXT NOT NULL,
  title_key TEXT NOT NULL,
  url TEXT NOT NULL,
  source TEXT,
  summary TEXT,                            -- short AI summary (cached); NULL = headline + link only
  published_at TEXT,
  feedback INTEGER NOT NULL DEFAULT 0,     -- -1 less like this, 0 none, 1 more like this
  picked_at TEXT NOT NULL,
  UNIQUE (user_email, title_key)
);
CREATE INDEX idx_news_user_day ON news_items (user_email, day, rank);

-- Learned interests and settings. key = 'topic:<name>' (weight 0 = off, 1 = normal, max 3),
-- 'source:<outlet>' (bias -2..2), 'cfg:count' (5-8), 'cfg:ai' / 'cfg:telegram' / 'cfg:mail' / 'cfg:on' (1 or 0; mail is OFF unless set to 1).
CREATE TABLE news_prefs (
  user_email TEXT NOT NULL,
  key TEXT NOT NULL,
  val REAL NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_email, key)
);

-- Newsletter mail pushed by the Apps Script (only when cfg:mail = 1). Sender, subject, short text start and Gmail link,
-- kept 3 days at most; the text start is cleared as soon as the mail is picked. Never the full body.
CREATE TABLE news_mail (
  user_email TEXT NOT NULL,
  id TEXT NOT NULL,
  sender TEXT,
  subject TEXT NOT NULL,
  snippet TEXT,
  url TEXT NOT NULL,
  received_at TEXT,
  stored_at TEXT NOT NULL,
  PRIMARY KEY (user_email, id)
);
