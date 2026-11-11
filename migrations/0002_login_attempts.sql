-- Rate limiting for the passphrase login (APP-05).
CREATE TABLE login_attempts (
  id TEXT PRIMARY KEY,
  ip TEXT NOT NULL,
  at TEXT NOT NULL,
  ok INTEGER NOT NULL
);
CREATE INDEX login_attempts_at ON login_attempts(at);
