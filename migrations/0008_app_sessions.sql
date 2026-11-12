-- AUTH-01: signed tokens now require an active D1 record. Prior cookies are invalidated.
CREATE TABLE app_sessions (
  sid TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('public','personal')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX app_sessions_active ON app_sessions(user_email,expires_at,revoked_at);
