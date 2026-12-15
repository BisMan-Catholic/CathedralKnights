-- Officer accounts with temporary passwords, and two-step verification with an authenticator app.
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.

-- Sessions now say who is signed in. Earlier sessions don't, so everyone signs in again once.
DELETE FROM admin_sessions;
ALTER TABLE admin_sessions ADD COLUMN username TEXT NOT NULL DEFAULT '';
ALTER TABLE admin_sessions ADD COLUMN pending_two_factor INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS officers (
  username              TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  password_hash         TEXT NOT NULL,
  must_change_password  INTEGER NOT NULL DEFAULT 1,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS officer_two_factor (
  username      TEXT PRIMARY KEY,
  secret        TEXT NOT NULL,
  confirmed     INTEGER NOT NULL DEFAULT 0,
  last_step     INTEGER NOT NULL DEFAULT 0,
  backup_codes  TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL
);
