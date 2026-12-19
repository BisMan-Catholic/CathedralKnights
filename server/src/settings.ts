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

/**
 * The Apple TV display's settings, from the dashboard's Slides tab (kept as JSON in dashboard_settings): how long each
 * slide stays up, and which kinds of slide are shown. Without them, DISPLAY_SLIDE_SECONDS and DISPLAY_JOIN_SLIDE apply
 * and every other kind is shown.
 */
const DISPLAY_KEY = "display_settings";
export const SLIDE_KINDS = ["meeting", "knightOfMonth", "familyOfMonth", "knightOfYear", "familyOfYear", "weeklyGroups", "monthlyGroups", "event", "join"] as const;
export type SlideKind = (typeof SLIDE_KINDS)[number];
export const MIN_SLIDE_SECONDS = 5;
export const MAX_SLIDE_SECONDS = 120;

export interface DisplaySettings {
  slideSeconds: number;
  show: Record<SlideKind, boolean>;
  /** False until an officer saves the Slides tab. */
  fromDashboard: boolean;
}

function defaultDisplaySettings(): DisplaySettings {
  const show = Object.fromEntries(SLIDE_KINDS.map((k) => [k, true])) as Record<SlideKind, boolean>;
  show.join = config.display.joinSlide;
  const seconds = Math.round(config.display.slideSeconds);
  return { slideSeconds: Math.min(Math.max(Number.isFinite(seconds) ? seconds : 12, MIN_SLIDE_SECONDS), MAX_SLIDE_SECONDS), show, fromDashboard: false };
}

export async function displaySettings(db: DB): Promise<DisplaySettings> {
  const base = defaultDisplaySettings();
  const row = await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = ?", DISPLAY_KEY);
  if (!row) return base;
  try {
    const saved = JSON.parse(row.value) as { slideSeconds?: unknown; show?: Record<string, unknown> };
    const seconds = Number(saved.slideSeconds);
    const show = { ...base.show };
    // A kind added after the settings were saved starts out shown.
    for (const k of SLIDE_KINDS) if (typeof saved.show?.[k] === "boolean") show[k] = saved.show[k] as boolean;
    return {
      slideSeconds: Number.isInteger(seconds) && seconds >= MIN_SLIDE_SECONDS && seconds <= MAX_SLIDE_SECONDS ? seconds : base.slideSeconds,
      show,
      fromDashboard: true,
    };
  } catch {
    return base;
  }
}

export async function saveDisplaySettings(db: DB, settings: { slideSeconds: number; show: Record<SlideKind, boolean> }): Promise<void> {
  await db.run(
    "INSERT INTO dashboard_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    DISPLAY_KEY, JSON.stringify({ slideSeconds: settings.slideSeconds, show: settings.show }),
  );
}
