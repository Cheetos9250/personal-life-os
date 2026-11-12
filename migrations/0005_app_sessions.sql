-- AUTH-01: D1-revocable sessions. Stateless cookies from prior app
-- require a fresh login after rollout because they have no registered sid.
CREATE TABLE app_sessions (
  sid TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('public','personal')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX app_sessions_active ON app_sessions(user_email,expires_at,revoked_at);
