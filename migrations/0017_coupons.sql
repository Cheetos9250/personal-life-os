-- Discount code wallet. Additive only. "Expired" is not stored: it is an unused code whose expires_on is before today (Bangkok).
CREATE TABLE coupons (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  store TEXT NOT NULL,
  code TEXT NOT NULL,
  description TEXT,
  expires_on TEXT,
  link TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'unused' CHECK (status IN ('unused','used')),
  used_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX coupons_user ON coupons(user_email, deleted_at, status, expires_on);
