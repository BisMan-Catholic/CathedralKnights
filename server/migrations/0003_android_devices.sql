-- Android phones register for notifications too (Firebase Cloud Messaging tokens).
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE app_devices ADD COLUMN platform TEXT NOT NULL DEFAULT 'ios';
