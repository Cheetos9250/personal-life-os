-- Calendar events and unread-mail headers pushed by a Google Apps Script running in YOUR Google account.
-- Additive only. One cached row per user; mail bodies are never stored.
CREATE TABLE google_feed (
  user_email TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  pushed_at TEXT NOT NULL
);
