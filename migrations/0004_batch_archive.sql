-- Keep student form text after a batch is cleared; PDFs and portrait assets remain in Supabase and are deleted.
ALTER TABLE applications ADD COLUMN restored_from_archive INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS archived_applications (
  code TEXT PRIMARY KEY,
  values_json TEXT NOT NULL,
  labels_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  edited_by TEXT,
  edit_count INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS archived_applications_archived_at_idx
  ON archived_applications(archived_at DESC);
