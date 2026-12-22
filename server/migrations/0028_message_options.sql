-- Council message options: who it's for (audience), pinned to the top, a picture from the Slides library, a reminder
-- before the event it's about, and how many have opened it (message_reads). Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE messages ADD COLUMN audience TEXT;
ALTER TABLE messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN picture_id INTEGER;
ALTER TABLE messages ADD COLUMN event_title TEXT;
ALTER TABLE messages ADD COLUMN event_start INTEGER;
ALTER TABLE messages ADD COLUMN reminder_at INTEGER;
ALTER TABLE messages ADD COLUMN reminder_pushed INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS message_reads (
  message_id  INTEGER NOT NULL,
  reader      TEXT NOT NULL,
  at          INTEGER NOT NULL,
  PRIMARY KEY (message_id, reader)
);
