-- Sign-in tries on the officer dashboard, counted for every running copy of the server (each copy on Cloudflare has its
-- own memory, so a limit kept in memory was per copy). key is a hash of the limit's name, the IP address or user name,
-- and the window; a row is deleted after its window ends. Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS rate_limits (
  key         TEXT PRIMARY KEY,
  count       INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
