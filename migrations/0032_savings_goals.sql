-- Savings goals (a target amount, optional deadline) and the deposits that fill them.
-- Saved amount = sum of deposits (negative = withdrawal). Deposits are not income or expense entries.
-- Additive only. 0032 on purpose (see 0030_budgets.sql).
CREATE TABLE savings_goals (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  name TEXT NOT NULL,
  target_satang INTEGER NOT NULL CHECK (target_satang > 0),
  deadline TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX savings_goals_user ON savings_goals(user_email, deleted_at);

CREATE TABLE savings_deposits (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  amount_satang INTEGER NOT NULL CHECK (amount_satang <> 0),
  day TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX savings_deposits_goal ON savings_deposits(user_email, goal_id);
