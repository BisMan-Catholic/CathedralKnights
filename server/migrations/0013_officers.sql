-- Council officers on the roster: a box and his office (like Grand Knight), which goes on his Wallet card and shows
-- him the app's Officers tab. Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE members ADD COLUMN officer INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN officer_title TEXT NOT NULL DEFAULT '';
