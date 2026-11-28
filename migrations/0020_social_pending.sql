-- Social post capture (Telegram): a post you forwarded waits here until you pick a category and tap Save.
-- Additive only. Holds only the text you sent (never tokens or passwords); rows are deleted on Save/Cancel and after 2 days.
CREATE TABLE social_pending (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  text TEXT NOT NULL,
  category TEXT,                 -- chance | coupon | event | note | NULL (not sure yet)
  fields TEXT NOT NULL,          -- JSON: { title, deadline, amount, link, ai: ["deadline", ...], by: "keywords" | "ai" | "none" }
  forwarded_from TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX social_pending_user ON social_pending (user_email, created_at);
