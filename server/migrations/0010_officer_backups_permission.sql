-- The Backups permission the main admin (or an officer allowed to manage officers) gives other officers on the Officers tab.
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE officers ADD COLUMN can_backups INTEGER NOT NULL DEFAULT 0;
