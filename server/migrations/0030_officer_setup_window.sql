-- Until when an officer without two-step verification may set it up: 24 hours after choosing their own password or
-- after an admin resets their two-step (SETUP_SECONDS in src/officers.ts). After that a password alone can't add an
-- authenticator app or passkey. Officers who chose a password but never set up two-step start with 0, so an admin
-- gives them a new temporary password or resets their two-step. Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE officers ADD COLUMN setup_until INTEGER NOT NULL DEFAULT 0;
