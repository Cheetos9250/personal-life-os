-- Telegram notifications. Additive only: existing rows are untouched.

-- The one Telegram chat that may receive messages (and, later, send notes to the bot).
CREATE TABLE telegram_link (
  user_email TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  linked_at TEXT NOT NULL
);

-- One row per message already sent, so a digest or reminder is never sent twice.
CREATE TABLE notify_log (
  user_email TEXT NOT NULL,
  key TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (user_email, key)
);
