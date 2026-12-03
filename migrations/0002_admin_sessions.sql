CREATE TABLE IF NOT EXISTS admin_sessions (
  sid_hash TEXT PRIMARY KEY,
  auth_session_token TEXT NOT NULL,
  hwid TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS admin_sessions_expiry_idx ON admin_sessions(expires_at);
