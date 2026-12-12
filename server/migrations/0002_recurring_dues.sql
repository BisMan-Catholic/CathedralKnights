-- Members who pay dues automatically on the council website (roster column recurring_dues).
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE members ADD COLUMN recurring_dues INTEGER NOT NULL DEFAULT 0;
