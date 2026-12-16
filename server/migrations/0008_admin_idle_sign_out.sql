-- Sign officers out of the dashboard after 30 minutes without activity (IDLE_SECONDS in src/routes/admin-auth.ts),
-- on top of the 12-hour limit. Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE admin_sessions ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0;
