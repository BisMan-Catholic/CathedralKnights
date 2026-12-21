-- Apple TV display pairing. A TV that isn't paired asks for a pairing request and shows a code that changes every 30
-- seconds (from secret, like an authenticator app); an officer types it on the Slides tab's TVs page to pair it. The
-- request is deleted once the TV collects its token, or after 10 minutes. request_hash and token_hash are SHA-256
-- hashes; the TV keeps the token. Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS display_pairings (
  request_hash  TEXT PRIMARY KEY,
  secret        TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  -- Set when an officer pairs it, until the TV collects its token.
  device_name   TEXT,
  paired_by     TEXT,
  paired_at     INTEGER
);

-- Paired Apple TVs: each shows the slides until an officer unpairs it.
CREATE TABLE IF NOT EXISTS display_devices (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  paired_by     TEXT NOT NULL,
  paired_at     INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL DEFAULT 0
);
