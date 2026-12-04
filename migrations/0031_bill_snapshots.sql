-- One row per user and month: what the active bills cost per month (satang) and which bills made it up.
-- Written whenever bills change (and daily), last write in a month wins, so a past month keeps its end state.
-- Used only to compare this month with last month. Additive. 0031 on purpose (see 0030_budgets.sql).
CREATE TABLE bill_snapshots (
  user_email TEXT NOT NULL,
  month TEXT NOT NULL,
  total_satang INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_email, month)
);
