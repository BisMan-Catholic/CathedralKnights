-- Google Wallet cards: 1 once an Add to Google Wallet link was issued for the pass, so roster
-- changes are sent to Google too.
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE passes ADD COLUMN google_saved INTEGER NOT NULL DEFAULT 0;
