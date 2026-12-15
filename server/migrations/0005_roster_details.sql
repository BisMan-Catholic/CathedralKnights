-- More roster details from the KofC fraternal and billing extracts, shown on the Wallet cards:
-- clergy title with the name, member-since year on the front, the rest on the back.
-- Dates are stored as YYYY-MM-DD; a blank or missing value is '' (text) or NULL (numbers).
-- Keep in sync with SCHEMA and MIGRATIONS in src/db.ts.
ALTER TABLE members ADD COLUMN clergy_status TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN member_type TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN member_class TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN first_degree_date TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN fourth_degree_date TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN years_of_service_council INTEGER;
ALTER TABLE members ADD COLUMN years_of_service_assembly INTEGER;
ALTER TABLE members ADD COLUMN dues_assessment_balance REAL;
