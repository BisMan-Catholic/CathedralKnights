-- The Apple TV display: the Slides tab's picture library and custom slides made in its editor (each with its layout
-- as JSON). Pictures uploaded before the library (display_uploads, display_picture_slides) move into these the first
-- time the display is built. Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS display_library (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  data          TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS display_custom_slides (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  shown       INTEGER NOT NULL DEFAULT 1,
  after       TEXT NOT NULL DEFAULT 'end',
  layout      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
