-- Monthly budget per spending category (THB, stored in satang like transactions).
-- Additive only. The category is the English display name used in Money. Numbered 0030 on purpose:
-- other open PRs already use 0017-0018+, so a high number avoids a collision when they merge.
CREATE TABLE budgets (
  user_email TEXT NOT NULL,
  category TEXT NOT NULL,
  limit_satang INTEGER NOT NULL CHECK (limit_satang > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_email, category)
);
