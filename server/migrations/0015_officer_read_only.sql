-- Read only, a permission an admin (or an officer allowed to manage officers) gives on the Officers tab: the officer
-- sees everything on the dashboard but can't change anything.
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE officers ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0;
