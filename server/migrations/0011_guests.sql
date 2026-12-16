-- Guests: friends who are Knights in other councils. They keep a Wallet card and app sign-in, but are left out of the
-- council's counts, dues and council message notifications. Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE members ADD COLUMN guest INTEGER NOT NULL DEFAULT 0;
