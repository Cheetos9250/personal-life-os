-- Loyalty points tracker. Additive only. Balance is never stored: it is the sum of loyalty_log.delta, so it cannot drift.
-- member_last4 holds only the last 4 characters of a card/member number (the full number is never stored).
CREATE TABLE loyalty_programs (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'points',
  member_last4 TEXT,
  baht_per_point REAL NOT NULL DEFAULT 0.1 CHECK (baht_per_point >= 0 AND baht_per_point <= 1000),
  expires_on TEXT,
  expiring_points INTEGER,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX loyalty_programs_user ON loyalty_programs(user_email, deleted_at);
CREATE TABLE loyalty_log (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  program_id TEXT NOT NULL REFERENCES loyalty_programs(id),
  delta INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('earn','redeem','adjust','expire')),
  day TEXT NOT NULL,
  note TEXT,
  transaction_id TEXT,
  reward_id TEXT,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX loyalty_log_program ON loyalty_log(user_email, program_id, deleted_at, day);
CREATE TABLE loyalty_rewards (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  program_id TEXT NOT NULL REFERENCES loyalty_programs(id),
  title TEXT NOT NULL,
  cost_points INTEGER NOT NULL CHECK (cost_points > 0),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX loyalty_rewards_program ON loyalty_rewards(user_email, program_id, deleted_at);
-- Sign-up / card promotions (new-member offer, free gift, bonus points, campaigns with a deadline). May belong to a program
-- already in the list, or just name a brand you have not signed up to yet. "Expired" is not stored.
CREATE TABLE loyalty_promos (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  program_id TEXT REFERENCES loyalty_programs(id),
  brand TEXT NOT NULL,
  title TEXT NOT NULL,
  conditions TEXT,
  expires_on TEXT,
  link TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','claimed','skipped')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX loyalty_promos_user ON loyalty_promos(user_email, deleted_at, status, expires_on);
