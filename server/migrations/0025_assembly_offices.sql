-- A Sir Knight's Fourth Degree assembly offices (like Faithful Navigator), which go on his Assembly card only.
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE members ADD COLUMN assembly_officer_title TEXT NOT NULL DEFAULT '';
