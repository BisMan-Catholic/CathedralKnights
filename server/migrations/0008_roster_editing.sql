-- The roster is edited on the officer dashboard: a change history, members waiting for a member number,
-- import previews, and a setting that turns off the old Sync roster once officers edit here.
-- Keep in sync with SCHEMA in src/db.ts.

-- One row per member per change: who made it, when, and each field's old and new value (JSON).
CREATE TABLE IF NOT EXISTS roster_changes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  at             INTEGER NOT NULL,
  officer        TEXT NOT NULL,
  officer_name   TEXT NOT NULL DEFAULT '',
  action         TEXT NOT NULL,
  member_number  TEXT NOT NULL DEFAULT '',
  name           TEXT NOT NULL DEFAULT '',
  changes        TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS roster_changes_member ON roster_changes (member_number, at);

-- New members still waiting for a member number from Supreme.
CREATE TABLE IF NOT EXISTS pending_members (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name         TEXT NOT NULL,
  middle_initial     TEXT NOT NULL DEFAULT '',
  last_name          TEXT NOT NULL,
  suffix             TEXT NOT NULL DEFAULT '',
  degree             INTEGER NOT NULL DEFAULT 1,
  dues_paid_through  INTEGER,
  recurring_dues     INTEGER NOT NULL DEFAULT 0,
  note               TEXT NOT NULL DEFAULT '',
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);

-- An uploaded roster file waiting for the main admin to press Apply. Kept an hour.
CREATE TABLE IF NOT EXISTS roster_imports (
  id          TEXT PRIMARY KEY,
  officer     TEXT NOT NULL,
  kind        TEXT NOT NULL,
  file_name   TEXT NOT NULL DEFAULT '',
  payload     TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS roster_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
