import { config } from "./config.js";
import type { DB } from "./db.js";
import { setGraceDays } from "./roster.js";

/**
 * Settings officers change on the dashboard's Settings tab, kept in dashboard_settings.
 *  - dues_grace_days: how many days after Dec 31 of the paid-through year a card stays valid. Without it the server
 *    uses DUES_GRACE_DAYS (0 unless set).
 */
const GRACE_KEY = "dues_grace_days";
export const MAX_GRACE_DAYS = 180;

/** Each database's settings, read at most every 30 seconds so most requests skip the query. */
const loaded = new WeakMap<DB, { at: number; graceDays: number | undefined }>();
const FRESH_MS = 30_000;

/** Reads the settings (or uses the copy from the last 30 seconds) and puts them in effect for this request. */
export async function applySettings(db: DB): Promise<void> {
  let s = loaded.get(db);
  if (!s || Date.now() - s.at > FRESH_MS) {
    const row = await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = ?", GRACE_KEY);
    const days = row ? Number(row.value) : NaN;
    s = { at: Date.now(), graceDays: Number.isInteger(days) && days >= 0 ? days : undefined };
    loaded.set(db, s);
  }
  setGraceDays(s.graceDays);
}

/** The grace period as set on the Settings tab, or undefined when it was never set there. */
export async function savedGraceDays(db: DB): Promise<number | undefined> {
  const row = await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = ?", GRACE_KEY);
  return row ? Number(row.value) : undefined;
}

/** The grace period in effect: the Settings tab's, or else DUES_GRACE_DAYS. */
export async function currentGraceDays(db: DB): Promise<number> {
  return (await savedGraceDays(db)) ?? config.dues.graceDays;
}

export async function saveGraceDays(db: DB, days: number): Promise<void> {
  await db.run(
    "INSERT INTO dashboard_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    GRACE_KEY, String(days),
  );
  loaded.set(db, { at: Date.now(), graceDays: days });
  setGraceDays(days);
}
