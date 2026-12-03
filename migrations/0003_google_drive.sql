CREATE TABLE IF NOT EXISTS drive_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  refresh_token_enc TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  connected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS drive_oauth_states (
  state_hash TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS drive_oauth_states_expiry_idx ON drive_oauth_states(expires_at);
