/**
 * Storage interface shared by both runtimes:
 *  - Cloudflare Workers → D1            (src/platform/d1.ts)
 *  - Node / Docker       → node:sqlite  (src/platform/node-sqlite.ts)
 */
export type SqlArg = string | number | null;

export interface RunResult {
  lastRowId: number;
  changes: number;
}

export interface DB {
  all<T = Record<string, unknown>>(sql: string, ...args: SqlArg[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, ...args: SqlArg[]): Promise<T | undefined>;
  run(sql: string, ...args: SqlArg[]): Promise<RunResult>;
  /** Runs all statements atomically (one transaction). */
  batch(statements: [sql: string, args: SqlArg[]][]): Promise<void>;
}

/**
 * Schema for a new database. D1 builds the same thing from migrations/*.sql, and an existing
 * Node/SQLite database is brought up to date by MIGRATIONS below. Keep all three in sync.
 */
export const SCHEMA = `
-- Mirror of roster.csv in the CathedralKnights-Membership repo (that repo is the source of truth).
CREATE TABLE IF NOT EXISTS members (
  member_number      TEXT PRIMARY KEY,
  first_name         TEXT NOT NULL,
  middle_initial     TEXT NOT NULL DEFAULT '',
  last_name          TEXT NOT NULL,
  suffix             TEXT NOT NULL DEFAULT '',
  degree             INTEGER NOT NULL DEFAULT 3,
  council_number     TEXT NOT NULL,
  assembly_number    TEXT NOT NULL DEFAULT '',
  dues_paid_through  INTEGER NOT NULL,
  active             INTEGER NOT NULL DEFAULT 1,
  recurring_dues     INTEGER NOT NULL DEFAULT 0,
  updated_at         INTEGER NOT NULL,
  -- Shown on the Wallet cards. Dates are YYYY-MM-DD; blank values are '' or NULL.
  clergy_status              TEXT NOT NULL DEFAULT '',
  member_type                TEXT NOT NULL DEFAULT '',
  member_class               TEXT NOT NULL DEFAULT '',
  first_degree_date          TEXT NOT NULL DEFAULT '',
  fourth_degree_date         TEXT NOT NULL DEFAULT '',
  years_of_service_council   INTEGER,
  years_of_service_assembly  INTEGER,
  dues_assessment_balance    REAL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash     TEXT PRIMARY KEY,
  member_number  TEXT NOT NULL REFERENCES members(member_number) ON DELETE CASCADE,
  created_at     INTEGER NOT NULL
);

-- Officers signed in to the dashboard (/admin). A row is deleted on sign out or once it's older than ADMIN_SESSION_SECONDS.
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash  TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL
);

-- One row per issued Wallet pass. kind = 'council' (every member) or 'assembly' (4th degree).
CREATE TABLE IF NOT EXISTS passes (
  serial         TEXT PRIMARY KEY,
  member_number  TEXT NOT NULL REFERENCES members(member_number) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('council','assembly')),
  auth_token     TEXT NOT NULL,
  updated_at     INTEGER NOT NULL,
  google_saved   INTEGER NOT NULL DEFAULT 0,  -- 1 once an Add to Google Wallet link was issued; updates go to Google
  UNIQUE (member_number, kind)
);

-- Apple Wallet web service registrations (a device that holds a pass).
CREATE TABLE IF NOT EXISTS pass_registrations (
  device_id    TEXT NOT NULL,
  pass_type    TEXT NOT NULL,
  serial       TEXT NOT NULL REFERENCES passes(serial) ON DELETE CASCADE,
  push_token   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (device_id, pass_type, serial)
);

-- Phones running the app that accept push notifications.
-- platform 'ios' = APNs device token, 'android' = Firebase Cloud Messaging registration token.
CREATE TABLE IF NOT EXISTS app_devices (
  token          TEXT PRIMARY KEY,
  member_number  TEXT,
  environment    TEXT NOT NULL DEFAULT 'production',
  updated_at     INTEGER NOT NULL,
  platform       TEXT NOT NULL DEFAULT 'ios'
);

-- Council messages posted by officers.
CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  link        TEXT,
  author      TEXT,
  created_at  INTEGER NOT NULL,
  pushed      INTEGER NOT NULL DEFAULT 0
);

-- Tap to Join submissions from prospects.
CREATE TABLE IF NOT EXISTS join_requests (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name      TEXT NOT NULL,
  middle_initial  TEXT NOT NULL DEFAULT '',
  last_name       TEXT NOT NULL,
  email           TEXT NOT NULL,
  phone           TEXT NOT NULL,
  parish          TEXT NOT NULL DEFAULT '',
  transferring    INTEGER NOT NULL DEFAULT 0,
  comments        TEXT NOT NULL DEFAULT '',
  source          TEXT NOT NULL DEFAULT 'app',
  status          TEXT NOT NULL DEFAULT 'new',
  created_at      INTEGER NOT NULL
);
`;

/** Columns added after the first release: [table, column, definition]. Mirrors migrations/0002+. */
export const MIGRATIONS: [table: string, column: string, definition: string][] = [
  ["members", "recurring_dues", "INTEGER NOT NULL DEFAULT 0"],
  ["app_devices", "platform", "TEXT NOT NULL DEFAULT 'ios'"],
  ["passes", "google_saved", "INTEGER NOT NULL DEFAULT 0"],
  ["members", "clergy_status", "TEXT NOT NULL DEFAULT ''"],
  ["members", "member_type", "TEXT NOT NULL DEFAULT ''"],
  ["members", "member_class", "TEXT NOT NULL DEFAULT ''"],
  ["members", "first_degree_date", "TEXT NOT NULL DEFAULT ''"],
  ["members", "fourth_degree_date", "TEXT NOT NULL DEFAULT ''"],
  ["members", "years_of_service_council", "INTEGER"],
  ["members", "years_of_service_assembly", "INTEGER"],
  ["members", "dues_assessment_balance", "REAL"],
];


export const now = () => Math.floor(Date.now() / 1000);
