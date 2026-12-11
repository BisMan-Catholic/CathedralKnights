import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type DB = DatabaseSync;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Mirror of members/roster.csv in the repo (the repo file is the source of truth).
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
  updated_at         INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash     TEXT PRIMARY KEY,
  member_number  TEXT NOT NULL REFERENCES members(member_number) ON DELETE CASCADE,
  created_at     INTEGER NOT NULL
);

-- One row per issued Wallet pass. kind = 'council' (every member) or 'assembly' (4th degree).
CREATE TABLE IF NOT EXISTS passes (
  serial         TEXT PRIMARY KEY,
  member_number  TEXT NOT NULL REFERENCES members(member_number) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('council','assembly')),
  auth_token     TEXT NOT NULL,
  updated_at     INTEGER NOT NULL,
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

-- iPhones running the app that accept push notifications.
CREATE TABLE IF NOT EXISTS app_devices (
  token          TEXT PRIMARY KEY,
  member_number  TEXT,
  environment    TEXT NOT NULL DEFAULT 'production',
  updated_at     INTEGER NOT NULL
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

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  return db;
}

export const now = () => Math.floor(Date.now() / 1000);
