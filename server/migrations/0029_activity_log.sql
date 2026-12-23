-- The security activity log on the dashboard's Activity tab (src/activity.ts): officer sign-ins and failed tries,
-- officer account changes, roster files, and failed member card sign-ins, kept 90 days. Never a password, code or token.
-- Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS activity_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL,
  kind      TEXT NOT NULL,
  username  TEXT NOT NULL DEFAULT '',
  name      TEXT NOT NULL DEFAULT '',
  detail    TEXT NOT NULL DEFAULT '',
  ip        TEXT NOT NULL DEFAULT '',
  device    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS activity_log_at ON activity_log (at);
