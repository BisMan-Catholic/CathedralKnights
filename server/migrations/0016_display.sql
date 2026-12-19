-- The Apple TV display (/api/display): award winners from the website's news posts, and the main picture of each
-- website page it shows. Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS display_awards (
  kind                TEXT NOT NULL,
  period              TEXT NOT NULL,
  label               TEXT NOT NULL,
  name                TEXT,
  link                TEXT NOT NULL,
  post_id             TEXT NOT NULL,
  published_at        TEXT NOT NULL,
  text_image_url      TEXT,
  featured_image_url  TEXT,
  updated_at          INTEGER NOT NULL,
  PRIMARY KEY (kind, period)
);

CREATE TABLE IF NOT EXISTS display_pictures (
  page_url    TEXT PRIMARY KEY,
  image_url   TEXT,
  checked_at  INTEGER NOT NULL
);
