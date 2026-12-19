-- The Apple TV display: picture slides officers upload on the Slides tab, each turned on or off and placed after a
-- kind of slide. Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS display_picture_slides (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  data          TEXT NOT NULL,
  shown         INTEGER NOT NULL DEFAULT 1,
  after         TEXT NOT NULL DEFAULT 'end',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
