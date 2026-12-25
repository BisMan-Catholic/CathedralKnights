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
  dues_assessment_balance    REAL,
  -- 1 = a Knight in another council, carried as a friend of the council (roster column guest).
  guest                      INTEGER NOT NULL DEFAULT 0,
  -- 1 = a council officer (roster column officer); officer_title is his office, like Grand Knight.
  officer                    INTEGER NOT NULL DEFAULT 0,
  officer_title              TEXT NOT NULL DEFAULT '',
  -- A Sir Knight's Fourth Degree assembly offices, like Faithful Navigator, shown on his Assembly card only.
  assembly_officer_title     TEXT NOT NULL DEFAULT '',
  -- His last tap of "I just paid my dues" in the app: when, when the card it gave him runs out (both in seconds), and his
  -- paid-through year then. It counts only while dues_paid_through is still that year. Not a roster column.
  dues_claimed_at            INTEGER,
  dues_claim_until           INTEGER,
  dues_claim_paid_through    INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash     TEXT PRIMARY KEY,
  member_number  TEXT NOT NULL REFERENCES members(member_number) ON DELETE CASCADE,
  created_at     INTEGER NOT NULL
);

-- Officers signed in to the dashboard (/admin). A row is deleted on sign out or once it's older than ADMIN_SESSION_SECONDS.
-- pending_two_factor = 1 until the officer finishes the second step (authenticator code, backup code or passkey).
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash          TEXT PRIMARY KEY,
  created_at          INTEGER NOT NULL,
  username            TEXT NOT NULL DEFAULT '',
  pending_two_factor  INTEGER NOT NULL DEFAULT 0,
  challenge           TEXT NOT NULL DEFAULT '',  -- the passkey request this session is waiting on, used once
  last_seen_at        INTEGER NOT NULL DEFAULT 0 -- the officer's last page load; signed out after IDLE_SECONDS without one
);

-- Officers an admin added. The shared officer login (ADMIN_USER / ADMIN_PASSWORD) has no row.
CREATE TABLE IF NOT EXISTS officers (
  username              TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  password_hash         TEXT NOT NULL,              -- pbkdf2-sha256$iterations$salt$hash
  must_change_password  INTEGER NOT NULL DEFAULT 1, -- 1 while they still have a temporary password
  can_import            INTEGER NOT NULL DEFAULT 0, -- 1 if they may import a roster file
  can_manage_officers   INTEGER NOT NULL DEFAULT 0, -- 1 if they may add, reset and remove officers and set permissions
  can_backups           INTEGER NOT NULL DEFAULT 0, -- 1 if they may see, download and restore roster backups
  is_admin              INTEGER NOT NULL DEFAULT 0, -- 1 if they have every permission, like the shared login
  read_only             INTEGER NOT NULL DEFAULT 0, -- 1 if they may see everything but change nothing
  hidden_tabs           TEXT NOT NULL DEFAULT '',   -- tabs they can't open, comma-separated (empty: every tab)
  setup_until           INTEGER NOT NULL DEFAULT 0, -- until when they may set up two-step verification without one (SETUP_SECONDS)
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);

-- Two-step verification (authenticator app) for any officer, the shared login included.
CREATE TABLE IF NOT EXISTS officer_two_factor (
  username      TEXT PRIMARY KEY,
  secret        TEXT NOT NULL,                -- base32 TOTP secret
  confirmed     INTEGER NOT NULL DEFAULT 0,   -- 0 until the first code is entered during setup
  last_step     INTEGER NOT NULL DEFAULT 0,   -- last 30-second step used, so a code works only once
  backup_codes  TEXT NOT NULL DEFAULT '',     -- comma-separated SHA-256 hashes of unused backup codes
  created_at    INTEGER NOT NULL,
  admin_marker  TEXT NOT NULL DEFAULT ''      -- shared login only: hash of ADMIN_PASSWORD at setup; a new password resets it
);

-- Passkeys (WebAuthn) an officer can use as their second step.
CREATE TABLE IF NOT EXISTS officer_passkeys (
  id            TEXT PRIMARY KEY,             -- credential ID, base64url
  username      TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  public_key    TEXT NOT NULL,                -- JWK
  alg           INTEGER NOT NULL,             -- COSE algorithm: -7 ES256, -257 RS256
  sign_count    INTEGER NOT NULL DEFAULT 0,
  admin_marker  TEXT NOT NULL DEFAULT '',     -- shared login only, as in officer_two_factor
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER
);

-- Which second step an officer uses first when they have both: 'code' or 'passkey'.
CREATE TABLE IF NOT EXISTS officer_settings (
  username     TEXT PRIMARY KEY,
  main_method  TEXT NOT NULL DEFAULT 'code'
);

-- Each officer's own arrangement of the Overview's report cards (order, widths, hidden), as JSON. No row: the default.
CREATE TABLE IF NOT EXISTS officer_layouts (
  username    TEXT PRIMARY KEY,
  overview    TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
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
CREATE INDEX IF NOT EXISTS pass_registrations_serial ON pass_registrations (serial);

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
  pushed      INTEGER NOT NULL DEFAULT 0,
  -- Shown in the apps from active_at (NULL = created_at) until expires_at (NULL = never). A later active_at schedules it.
  active_at   INTEGER,
  expires_at  INTEGER,
  -- Send a notification when it starts showing; pushed says it has gone out.
  notify      INTEGER NOT NULL DEFAULT 0,
  -- Who it's for (JSON: officers, degrees, types, classes), or NULL for everyone.
  audience    TEXT,
  -- Kept at the top of the list until it expires.
  pinned      INTEGER NOT NULL DEFAULT 0,
  -- A picture from the Slides tab's library (display_library.id).
  picture_id  INTEGER,
  -- The calendar event it's about, and a second notification a set time before it.
  event_title      TEXT,
  event_start      INTEGER,
  reminder_at      INTEGER,
  reminder_pushed  INTEGER NOT NULL DEFAULT 0
);

-- Who has opened each council message, as a hash of a random number the app makes on each device (not who they are),
-- so officers see how many have read it.
CREATE TABLE IF NOT EXISTS message_reads (
  message_id  INTEGER NOT NULL,
  reader      TEXT NOT NULL,
  at          INTEGER NOT NULL,
  PRIMARY KEY (message_id, reader)
);

-- One row per member per change: who made it, when, and each field's old and new value (JSON).
CREATE TABLE IF NOT EXISTS roster_changes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  at             INTEGER NOT NULL,
  officer        TEXT NOT NULL,
  officer_name   TEXT NOT NULL DEFAULT '',
  action         TEXT NOT NULL,
  member_number  TEXT NOT NULL DEFAULT '',
  name           TEXT NOT NULL DEFAULT '',
  changes        TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS roster_changes_member ON roster_changes (member_number, at);
CREATE INDEX IF NOT EXISTS roster_changes_dashboard_at
  ON roster_changes (at)
  WHERE action <> 'sync';

-- New members still waiting for a member number from Supreme.
CREATE TABLE IF NOT EXISTS pending_members (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name         TEXT NOT NULL,
  middle_initial     TEXT NOT NULL DEFAULT '',
  last_name          TEXT NOT NULL,
  suffix             TEXT NOT NULL DEFAULT '',
  degree             INTEGER NOT NULL DEFAULT 1,
  dues_paid_through  INTEGER,
  recurring_dues     INTEGER NOT NULL DEFAULT 0,
  note               TEXT NOT NULL DEFAULT '',
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);

-- An uploaded roster file waiting for an officer to press Apply. Kept an hour.
CREATE TABLE IF NOT EXISTS roster_imports (
  id          TEXT PRIMARY KEY,
  officer     TEXT NOT NULL,
  kind        TEXT NOT NULL,
  file_name   TEXT NOT NULL DEFAULT '',
  payload     TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS roster_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

-- Dashboard switches, like shared_login_off (a hash tied to the ADMIN_PASSWORD it was turned off with).
-- Every news post the server has read from the council website, kept for a year (the feed holds only the newest 20).
CREATE TABLE IF NOT EXISTS news_archive (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  link        TEXT NOT NULL,
  published   TEXT NOT NULL,
  image_url   TEXT,
  summary     TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS news_archive_published ON news_archive (published);

CREATE TABLE IF NOT EXISTS dashboard_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

-- Apple TV display: Knight/Family of the Month and of the Year from the website's news posts. Kept here because the
-- news feed only holds the last 20 posts. period is YYYY-MM for a month, YYYY for a year.
CREATE TABLE IF NOT EXISTS display_awards (
  kind                TEXT NOT NULL,
  period              TEXT NOT NULL,
  label               TEXT NOT NULL,
  name                TEXT,
  link                TEXT NOT NULL,
  post_id             TEXT NOT NULL,
  published_at        TEXT NOT NULL,
  text_image_url      TEXT,
  featured_image_url  TEXT,
  updated_at          INTEGER NOT NULL,
  -- The post's text, shown on the slide under the photo.
  text                TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (kind, period)
);

-- Apple TV display: pictures uploaded before the picture library (the join slide's QR code, the meeting slide's logo); moved into display_library.
CREATE TABLE IF NOT EXISTS display_uploads (
  kind          TEXT PRIMARY KEY,
  content_type  TEXT NOT NULL,
  data          TEXT NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- Apple TV display: picture slides from before the picture library; moved into display_library and display_custom_slides.
CREATE TABLE IF NOT EXISTS display_picture_slides (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  data          TEXT NOT NULL,
  shown         INTEGER NOT NULL DEFAULT 1,
  after         TEXT NOT NULL DEFAULT 'end',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- Apple TV display: the Slides tab's picture library (as base64), which the slide editor picks from.
CREATE TABLE IF NOT EXISTS display_library (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  data          TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

-- Apple TV display: custom slides made in the Slides tab's editor, each with its layout as JSON.
CREATE TABLE IF NOT EXISTS display_custom_slides (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  shown       INTEGER NOT NULL DEFAULT 1,
  after       TEXT NOT NULL DEFAULT 'end',
  layout      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- Apple TV display: the main picture on a website page (an event or a news post), looked at again after an hour (none yet) or a day.
CREATE TABLE IF NOT EXISTS display_pictures (
  page_url    TEXT PRIMARY KEY,
  image_url   TEXT,
  checked_at  INTEGER NOT NULL
);

-- Officer dashboard sign-in tries, shared by every running copy of the server (src/rate-limits.ts). key is a hash; a
-- row is deleted after its window ends.
CREATE TABLE IF NOT EXISTS rate_limits (
  key         TEXT PRIMARY KEY,
  count       INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);

-- The security activity log (src/activity.ts): officer sign-ins and failed tries, officer account changes, roster files
-- and failed member card sign-ins, for the Activity tab (admins only). Kept 90 days; never a password, code or token.
CREATE TABLE IF NOT EXISTS activity_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL,
  kind      TEXT NOT NULL,
  username  TEXT NOT NULL DEFAULT '',  -- the officer's user name (a failed try names one only if it exists)
  name      TEXT NOT NULL DEFAULT '',  -- the officer's name, or the member's for a card sign-in
  detail    TEXT NOT NULL DEFAULT '',
  ip        TEXT NOT NULL DEFAULT '',
  device    TEXT NOT NULL DEFAULT ''   -- the browser or app (user agent), cut short
);
CREATE INDEX IF NOT EXISTS activity_log_at ON activity_log (at);

-- Apple TV display pairing: a TV waiting to be paired, which shows a code that changes every 30 seconds (from secret).
-- Deleted once the TV collects its token, or after 10 minutes. Hashes are SHA-256.
CREATE TABLE IF NOT EXISTS display_pairings (
  request_hash  TEXT PRIMARY KEY,
  secret        TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  device_name   TEXT,               -- set when an officer pairs it, until the TV collects its token
  paired_by     TEXT,
  paired_at     INTEGER
);

-- Paired Apple TVs: each shows the slides until an officer unpairs it.
CREATE TABLE IF NOT EXISTS display_devices (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  paired_by     TEXT NOT NULL,
  paired_at     INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL DEFAULT 0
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
  ["admin_sessions", "username", "TEXT NOT NULL DEFAULT ''"],
  ["admin_sessions", "pending_two_factor", "INTEGER NOT NULL DEFAULT 0"],
  ["admin_sessions", "challenge", "TEXT NOT NULL DEFAULT ''"],
  ["admin_sessions", "last_seen_at", "INTEGER NOT NULL DEFAULT 0"],
  ["officers", "can_import", "INTEGER NOT NULL DEFAULT 0"],
  ["officers", "can_manage_officers", "INTEGER NOT NULL DEFAULT 0"],
  ["officers", "can_backups", "INTEGER NOT NULL DEFAULT 0"],
  ["members", "guest", "INTEGER NOT NULL DEFAULT 0"],
  ["officers", "is_admin", "INTEGER NOT NULL DEFAULT 0"],
  ["officers", "read_only", "INTEGER NOT NULL DEFAULT 0"],
  ["officers", "hidden_tabs", "TEXT NOT NULL DEFAULT ''"],
  ["members", "officer", "INTEGER NOT NULL DEFAULT 0"],
  ["members", "officer_title", "TEXT NOT NULL DEFAULT ''"],
  ["display_awards", "text", "TEXT NOT NULL DEFAULT ''"],
  ["members", "dues_claimed_at", "INTEGER"],
  ["members", "dues_claim_until", "INTEGER"],
  ["members", "dues_claim_paid_through", "INTEGER"],
  ["members", "assembly_officer_title", "TEXT NOT NULL DEFAULT ''"],
  ["messages", "active_at", "INTEGER"],
  ["messages", "expires_at", "INTEGER"],
  ["messages", "notify", "INTEGER NOT NULL DEFAULT 0"],
  ["messages", "audience", "TEXT"],
  ["messages", "pinned", "INTEGER NOT NULL DEFAULT 0"],
  ["messages", "picture_id", "INTEGER"],
  ["messages", "event_title", "TEXT"],
  ["messages", "event_start", "INTEGER"],
  ["messages", "reminder_at", "INTEGER"],
  ["messages", "reminder_pushed", "INTEGER NOT NULL DEFAULT 0"],
  ["officers", "setup_until", "INTEGER NOT NULL DEFAULT 0"],
];


export const now = () => Math.floor(Date.now() / 1000);
