-- Officers sign in to the dashboard with a form and a session cookie (replacing HTTP Basic), so they can sign out.
-- Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash  TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL
);
