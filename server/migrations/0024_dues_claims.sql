-- "I just paid my dues": a member who's behind can tap it once in the app for the year he owes, and his card is good
-- for the dashboard's grace period while the payment is recorded. Kept on his row: when he tapped it, when that card
-- runs out (both in seconds) and his paid-through year then. Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE members ADD COLUMN dues_claimed_at INTEGER;
ALTER TABLE members ADD COLUMN dues_claim_until INTEGER;
ALTER TABLE members ADD COLUMN dues_claim_paid_through INTEGER;
