import { randomBytes } from "node:crypto";
import { type DB, now } from "./db.js";
import { newTotpSecret, sha256, totpCode, totpStep } from "./officers.js";

/**
 * Pairing Apple TVs with the display. A TV that isn't paired asks for a pairing request and shows a six-digit code that
 * changes every 30 seconds, worked out from the request's secret the way an authenticator app does. An officer types
 * the code and a name for the TV on the Slides tab's TVs page; the TV, asking every few seconds, then collects a token
 * of its own and shows the slides with it until an officer unpairs it.
 */

/** How long a TV's code works before it has to ask for a new one (the TV asks again when the remote is pressed). */
export const PAIRING_SECONDS = 10 * 60;
/** Requests waiting at once, so a flood of them can't fill the table or make codes match by chance. */
export const MAX_WAITING_PAIRINGS = 50;
export const MAX_TV_NAME = 60;

export interface PairingStart {
  /** Kept by the TV and sent back to ask whether it's been paired. Stored only as a hash. */
  request: string;
  /** Base32 seed for the TV's codes (RFC 6238: SHA-1, six digits, 30 seconds). */
  secret: string;
  expiresAt: number;
}

export type PairingStatus = { status: "waiting" | "expired" } | { status: "paired"; token: string; name: string };

export interface DisplayDevice {
  id: number;
  name: string;
  pairedBy: string;
  pairedAt: number;
  lastSeenAt: number;
}

const newSecretToken = () => randomBytes(32).toString("base64url");

const clearExpired = (db: DB, t = now()) => db.run("DELETE FROM display_pairings WHERE expires_at <= ?", t);

/** A new pairing request for a TV, or undefined when too many are already waiting. */
export async function startPairing(db: DB): Promise<PairingStart | undefined> {
  const t = now();
  await clearExpired(db, t);
  const waiting = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM display_pairings");
  if (Number(waiting?.n ?? 0) >= MAX_WAITING_PAIRINGS) return undefined;
  const request = newSecretToken();
  const secret = newTotpSecret();
  const expiresAt = t + PAIRING_SECONDS;
  await db.run("INSERT INTO display_pairings (request_hash, secret, created_at, expires_at) VALUES (?, ?, ?, ?)", sha256(request), secret, t, expiresAt);
  return { request, secret, expiresAt };
}

/**
 * What the TV hears when it asks about its request. Once an officer has paired it, the TV gets its token, once: the
 * request is deleted as the device is added.
 */
export async function pairingStatus(db: DB, request: string): Promise<PairingStatus> {
  const t = now();
  const row = await db.get<{ request_hash: string; expires_at: number; device_name: string | null; paired_by: string | null; paired_at: number | null }>(
    "SELECT request_hash, expires_at, device_name, paired_by, paired_at FROM display_pairings WHERE request_hash = ?",
    sha256(request),
  );
  if (!row) return { status: "expired" };
  if (row.device_name === null) return Number(row.expires_at) > t ? { status: "waiting" } : { status: "expired" };
  const token = newSecretToken();
  await db.batch([
    ["DELETE FROM display_pairings WHERE request_hash = ?", [row.request_hash]],
    ["INSERT INTO display_devices (name, token_hash, paired_by, paired_at, last_seen_at) VALUES (?, ?, ?, ?, ?)", [row.device_name, sha256(token), row.paired_by ?? "", Number(row.paired_at ?? t), t]],
  ]);
  return { status: "paired", token, name: row.device_name };
}

export type PairResult = "paired" | "no_match" | "ambiguous";

/**
 * Pairs the TV showing this code. The code matches the current 30 seconds or the ones either side, for a TV whose clock
 * is a little off. When it matches more than one waiting TV it pairs none, so nobody can pair their own TV by
 * starting many requests and waiting for a code to match.
 */
export async function pairByCode(db: DB, code: string, name: string, by: string): Promise<PairResult> {
  const c = code.replace(/\D/g, "");
  if (c.length !== 6) return "no_match";
  const t = now();
  await clearExpired(db, t);
  const waiting = await db.all<{ request_hash: string; secret: string }>("SELECT request_hash, secret FROM display_pairings WHERE device_name IS NULL");
  const step = totpStep(t);
  const matches = waiting.filter((p) => [step, step - 1, step + 1].some((s) => totpCode(p.secret, s) === c));
  if (!matches.length) return "no_match";
  if (matches.length > 1) return "ambiguous";
  const res = await db.run(
    "UPDATE display_pairings SET device_name = ?, paired_by = ?, paired_at = ? WHERE request_hash = ? AND device_name IS NULL",
    name.trim().slice(0, MAX_TV_NAME) || "Apple TV", by, t, matches[0].request_hash,
  );
  return res.changes ? "paired" : "no_match";
}

/** The paired TV a token belongs to, noting when it last asked for slides (at most every few minutes, to save writes). */
export async function deviceForToken(db: DB, token: string | undefined): Promise<DisplayDevice | undefined> {
  if (!token) return undefined;
  const row = await db.get<Record<string, unknown>>("SELECT id, name, paired_by, paired_at, last_seen_at FROM display_devices WHERE token_hash = ?", sha256(token));
  if (!row) return undefined;
  const t = now();
  if (Number(row.last_seen_at) < t - 5 * 60) await db.run("UPDATE display_devices SET last_seen_at = ? WHERE id = ?", t, Number(row.id));
  return { ...toDevice(row), lastSeenAt: t };
}

const toDevice = (r: Record<string, unknown>): DisplayDevice => ({
  id: Number(r.id),
  name: String(r.name),
  pairedBy: String(r.paired_by),
  pairedAt: Number(r.paired_at),
  lastSeenAt: Number(r.last_seen_at),
});

export async function listDevices(db: DB): Promise<DisplayDevice[]> {
  return (await db.all("SELECT id, name, paired_by, paired_at, last_seen_at FROM display_devices ORDER BY paired_at")).map(toDevice);
}

export async function unpairDevice(db: DB, id: number): Promise<string | undefined> {
  const row = await db.get<{ name: string }>("SELECT name FROM display_devices WHERE id = ?", id);
  if (!row) return undefined;
  await db.run("DELETE FROM display_devices WHERE id = ?", id);
  return row.name;
}

export async function renameDevice(db: DB, id: number, name: string): Promise<boolean> {
  const n = name.trim().slice(0, MAX_TV_NAME);
  if (!n) return false;
  return (await db.run("UPDATE display_devices SET name = ? WHERE id = ?", n, id)).changes > 0;
}
