-- Officers made admins, and the switch that turns the shared officer login off once two admins have their own accounts.
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE officers ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS dashboard_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
