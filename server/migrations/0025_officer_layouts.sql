-- Each officer's own arrangement of the Overview's report cards (order, widths, hidden), as JSON. Set with Arrange on
-- the Overview; no row means the default. Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS officer_layouts (
  username    TEXT PRIMARY KEY,
  overview    TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);
