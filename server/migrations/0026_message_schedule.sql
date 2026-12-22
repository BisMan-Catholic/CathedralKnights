-- Council messages can be scheduled and can expire: shown in the apps from active_at (NULL = created_at) until
-- expires_at (NULL = never), with the notification (notify) sent when the message starts showing.
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE messages ADD COLUMN active_at INTEGER;
ALTER TABLE messages ADD COLUMN expires_at INTEGER;
ALTER TABLE messages ADD COLUMN notify INTEGER NOT NULL DEFAULT 0;
