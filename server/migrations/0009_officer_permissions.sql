-- Permissions the main admin (or an officer allowed to manage officers) gives other officers on the Officers tab.
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE officers ADD COLUMN can_import INTEGER NOT NULL DEFAULT 0;
ALTER TABLE officers ADD COLUMN can_manage_officers INTEGER NOT NULL DEFAULT 0;
