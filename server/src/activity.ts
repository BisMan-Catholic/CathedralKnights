/**
 * The security activity log: officer sign-ins (and failed tries), changes to officer accounts and two-step
 * verification, roster exports, imports, backups and restores, and failed member card sign-ins. Only admins see it,
 * on the dashboard's Activity tab. Entries are kept ACTIVITY_DAYS and cleared by the nightly run.
 *
 * It never holds a password, code, token or session, and no member data beyond a name the roster already has: a failed
 * card sign-in names the member only when the member number matched someone. Roster edits stay in roster_changes.
 */
import type { Context } from "hono";
import { type DB, now } from "./db.js";

/** How long an entry is kept. */
export const ACTIVITY_DAYS = 90;

/** Every kind of entry, with how the Activity tab says it and the filter it's under. */
export const ACTIVITY_KINDS = {
  "sign-in": { label: "Signed in", group: "sign-ins" },
  "sign-in-failed": { label: "Sign-in failed", group: "failed" },
  "sign-in-blocked": { label: "Sign-in blocked after too many tries", group: "failed" },
  "sign-out": { label: "Signed out", group: "sign-ins" },
  "password-changed": { label: "Changed their password", group: "accounts" },
  "two-factor-added": { label: "Set up an authenticator app", group: "accounts" },
  "two-factor-removed": { label: "Removed their authenticator app", group: "accounts" },
  "backup-codes-new": { label: "Got new backup codes", group: "accounts" },
  "passkey-added": { label: "Added a passkey", group: "accounts" },
  "passkey-removed": { label: "Removed a passkey", group: "accounts" },
  "main-method": { label: "Changed their main two-step method", group: "accounts" },
  "officer-added": { label: "Added an officer", group: "accounts" },
  "officer-permissions": { label: "Changed an officer's permissions", group: "accounts" },
  "officer-password-reset": { label: "Gave an officer a new temporary password", group: "accounts" },
  "officer-two-factor-reset": { label: "Reset an officer's two-step verification", group: "accounts" },
  "officer-removed": { label: "Removed an officer", group: "accounts" },
  "shared-login": { label: "Changed the shared officer login", group: "accounts" },
  "roster-export": { label: "Downloaded the roster", group: "roster" },
  "pending-export": { label: "Downloaded the waiting list", group: "roster" },
  "roster-import": { label: "Imported a roster file", group: "roster" },
  "roster-restore": { label: "Restored a backup", group: "roster" },
  "backup-now": { label: "Backed up the roster", group: "roster" },
  "backup-download": { label: "Downloaded a backup", group: "roster" },
  "card-sign-in-failed": { label: "Card sign-in failed", group: "cards" },
  "card-sign-in-blocked": { label: "Card sign-in blocked after too many tries", group: "cards" },
} as const;
export type ActivityKind = keyof typeof ACTIVITY_KINDS;

/** The Activity tab's filters. */
export const ACTIVITY_GROUPS = {
  "sign-ins": "Sign-ins",
  failed: "Failed officer sign-ins",
  accounts: "Officer accounts",
  roster: "Roster files",
  cards: "Failed card sign-ins",
} as const;
export type ActivityGroup = keyof typeof ACTIVITY_GROUPS;
export const isActivityGroup = (s: unknown): s is ActivityGroup => typeof s === "string" && s in ACTIVITY_GROUPS;
const kindsIn = (g: ActivityGroup) => (Object.keys(ACTIVITY_KINDS) as ActivityKind[]).filter((k) => ACTIVITY_KINDS[k].group === g);

export interface ActivityEvent {
  kind: ActivityKind;
  /** The officer's user name, for an officer's entry. */
  username?: string;
  /** Who it's about: the officer's name, or the member's name for a card sign-in. */
  name?: string;
  /** A short note, like "with a passkey" or "41 members". Never a password, code or token. */
  detail?: string;
}

export interface ActivityRow {
  id: number;
  at: number;
  kind: string;
  username: string;
  name: string;
  detail: string;
  ip: string;
  device: string;
}

/** Where a request came from: its IP address and browser or app (user agent), cut short. */
export function requestOrigin(header: (n: string) => string | undefined): { ip: string; device: string } {
  const ip = header("cf-connecting-ip") ?? header("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  return { ip: ip.slice(0, 64), device: (header("user-agent") ?? "").replace(/\s+/g, " ").trim().slice(0, 200) };
}

/**
 * Adds an entry. One small write; a failure is logged to the console and never stops the sign-in or action it records.
 */
export async function recordActivity(db: DB, header: (n: string) => string | undefined, e: ActivityEvent, at = now()): Promise<void> {
  const { ip, device } = requestOrigin(header);
  try {
    await db.run(
      "INSERT INTO activity_log (at, kind, username, name, detail, ip, device) VALUES (?, ?, ?, ?, ?, ?, ?)",
      at, e.kind, (e.username ?? "").slice(0, 64), (e.name ?? "").slice(0, 120), (e.detail ?? "").slice(0, 300), ip, device,
    );
  } catch (err) {
    console.error("activity log write failed", err);
  }
}

/** recordActivity for a dashboard or API request. */
export const logActivity = (db: DB, c: Context, e: ActivityEvent) => recordActivity(db, (n) => c.req.header(n), e);

/** Deletes entries older than ACTIVITY_DAYS. Returns how many. */
export async function clearOldActivity(db: DB, at = now()): Promise<number> {
  return (await db.run("DELETE FROM activity_log WHERE at < ?", at - ACTIVITY_DAYS * 86_400)).changes;
}

export const ACTIVITY_PAGE_SIZE = 100;

/** A page of entries, newest first, optionally one filter's, older than the entry `before`. */
export async function listActivity(db: DB, opts: { group?: ActivityGroup; before?: number; limit?: number } = {}): Promise<ActivityRow[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.group) {
    const kinds = kindsIn(opts.group);
    where.push(`kind IN (${kinds.map(() => "?").join(", ")})`);
    args.push(...kinds);
  }
  if (opts.before) {
    where.push("id < ?");
    args.push(opts.before);
  }
  return db.all<ActivityRow>(
    `SELECT id, at, kind, username, name, detail, ip, device FROM activity_log ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`,
    ...args, opts.limit ?? ACTIVITY_PAGE_SIZE,
  );
}

/** Failed and blocked sign-ins in the last day, officers' and cards', for the top of the Activity tab. */
export async function recentFailures(db: DB, at = now()): Promise<{ officer: number; card: number; addresses: number }> {
  const r = await db.get<{ officer: number | null; card: number | null; addresses: number | null }>(
    `SELECT SUM(kind IN ('sign-in-failed', 'sign-in-blocked')) AS officer, SUM(kind IN ('card-sign-in-failed', 'card-sign-in-blocked')) AS card,
       COUNT(DISTINCT ip) AS addresses
     FROM activity_log WHERE at >= ? AND kind IN ('sign-in-failed', 'sign-in-blocked', 'card-sign-in-failed', 'card-sign-in-blocked')`,
    at - 86_400,
  );
  return { officer: Number(r?.officer ?? 0), card: Number(r?.card ?? 0), addresses: Number(r?.addresses ?? 0) };
}

/** A short name for a browser or app from its user agent, like "Safari on iPhone". The full text is kept too. */
export function deviceSummary(ua: string): string {
  if (!ua) return "";
  const os =
    /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "Chromebook" : /Linux/.test(ua) ? "Linux" : "";
  const app =
    /CathedralKnights|okhttp|CFNetwork|Dalvik/i.test(ua) ? "App"
    : /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari"
    : /curl|python|wget|go-http|node|axios/i.test(ua) ? "Script" : "";
  return [app, os].filter(Boolean).join(" on ") || ua.slice(0, 40);
}
