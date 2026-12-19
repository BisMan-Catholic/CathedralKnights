-- The Apple TV display: each award post's text for its slide, and pictures uploaded on the Slides tab (the join
-- slide's QR code and the meeting slide's logo). Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE display_awards ADD COLUMN text TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS display_uploads (
  kind          TEXT PRIMARY KEY,
  content_type  TEXT NOT NULL,
  data          TEXT NOT NULL,
  updated_at    INTEGER NOT NULL
);
