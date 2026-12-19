-- Which dashboard tabs each officer can open, set on the Officers tab: the tabs they can't, comma-separated (empty for
-- every tab, so nothing changes until an officer's tabs are set). Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE officers ADD COLUMN hidden_tabs TEXT NOT NULL DEFAULT '';
