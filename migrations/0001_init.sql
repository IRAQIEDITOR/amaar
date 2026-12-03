CREATE TABLE IF NOT EXISTS applications (
  code TEXT PRIMARY KEY,
  values_json TEXT NOT NULL,
  labels_json TEXT NOT NULL,
  pdf_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  edited_by TEXT,
  edit_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS applications_created_at_idx ON applications(created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(bucket, window_start)
);
