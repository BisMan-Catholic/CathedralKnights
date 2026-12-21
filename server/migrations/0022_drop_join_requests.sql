-- Tap to Join goes to the council website's registration forms, so the server no longer takes join requests and keeps
-- no prospects' names, emails or phone numbers. Keep in sync with SCHEMA in src/db.ts.
DROP INDEX IF EXISTS join_requests_created_at;
DROP TABLE IF EXISTS join_requests;
