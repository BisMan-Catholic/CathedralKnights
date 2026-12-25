/**
 * Officer accounts for the dashboard (/admin): the shared officer login (ADMIN_USER + ADMIN_PASSWORD) plus officers that
 * an admin adds, each with a hashed password. Officers can be made admins, and once at least two admins have their own
 * accounts the shared login can be turned off (see sharedLoginOn). Everyone must use a second step after the password: authenticator-app codes
 * (RFC 6238) or a passkey (see passkeys.ts). Each officer picks one as their main method; the other is an optional backup.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { type DB, now } from "./db.js";

export interface Officer {
  username: string;
  name: string;
  /** The shared officer login (ADMIN_PASSWORD): an admin that can't be removed, only turned off. */
  main: boolean;
  /** Has every permission: the shared login, and officers made admins on the Officers tab. */
  admin: boolean;
  /** May import a roster file on the Roster tab. */
  canImport: boolean;
  /** May add, reset and remove officers and give them permissions, on the Officers tab. */
  canManageOfficers: boolean;
  /** May see, download and restore the nightly roster backups. */
  canBackups: boolean;
  /** Sees everything on the dashboard but can't change anything, not even the roster or messages. Never an admin. */
  readOnly: boolean;
  /** Signed in with a temporary password and must choose their own first. */
  mustChangePassword: boolean;
  /** Tabs they can't open, set on the Officers tab. Admins can open every tab. */
  hiddenTabs: LimitedTab[];
  /**
   * Until when an officer without a second step may set one up (see SETUP_SECONDS); 0 once it's past or was never
   * opened. The shared login has none: it's tied to ADMIN_PASSWORD instead.
   */
  setupUntil: number;
}

/** The tabs an officer's permissions can take away. Account always stays, and Officers follows Manage officers. */
export const LIMITED_TABS = ["overview", "roster", "messages", "slides", "settings"] as const;
export type LimitedTab = (typeof LIMITED_TABS)[number];
export const isLimitedTab = (t: string): t is LimitedTab => (LIMITED_TABS as readonly string[]).includes(t);
export const canOpenTab = (o: Officer, tab: LimitedTab) => !o.hiddenTabs.includes(tab);
/** The hidden tabs as the database keeps them: a comma-separated list, empty for every tab. */
export const parseHiddenTabs = (v: string | null | undefined): LimitedTab[] => [...new Set((v ?? "").split(",").map((t) => t.trim()).filter(isLimitedTab))];

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const mainUsername = () => config.admin.user.trim().toLowerCase();
export const normalizeUsername = (s: unknown) => String(s ?? "").trim().toLowerCase();
export const validUsername = (s: string) => /^[a-z0-9][a-z0-9._-]{1,31}$/.test(s);
export const MIN_PASSWORD_LENGTH = 12;
/**
 * How long an officer has to set up two-step verification after choosing their own password, or after an admin resets
 * their two-step. After that a password alone can't set one up (someone who learned the password could otherwise add
 * their own authenticator or passkey): an admin gives them a new temporary password or resets their two-step again.
 */
export const SETUP_SECONDS = 24 * 60 * 60;

// ---------- Passwords ----------

const PBKDF2_ITERATIONS = 100_000; // Cloudflare Workers' limit for PBKDF2

async function pbkdf2(password: string, salt: Buffer, iterations: number): Promise<Buffer> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations }, key, 256);
  return Buffer.from(bits);
}

/**
 * A value tied to ADMIN_PASSWORD for one purpose, stored to notice when the password changes (see sharedLoginOn and
 * twoFactorFor). It's PBKDF2 like an officer's password, so the database copy can't be used to guess ADMIN_PASSWORD
 * quickly, and it's worked out once per running copy of the server, not on every request.
 */
const markers = new Map<string, Promise<string>>();
function passwordMarker(purpose: "shared-login-off" | "two-factor"): Promise<string> {
  const password = config.admin.password ?? "";
  const key = `${purpose}\u0000${password}`;
  let marker = markers.get(key);
  if (!marker) {
    marker = pbkdf2(password, Buffer.from(`cathedralknights-marker:${purpose}`), PBKDF2_ITERATIONS).then((b) => `pbkdf2$${b.toString("base64url")}`);
    marker.catch(() => markers.delete(key));
    markers.set(key, marker);
  }
  return marker;
}

/**
 * Whether a stored marker matches ADMIN_PASSWORD now: "current", "old" for one stored before markers used PBKDF2 (a bare
 * SHA-256), or false. An old one can't be checked without hashing the password the fast way, so it's taken as current and
 * rewritten: that keeps the shared login off, and its two-step setup in place, as they were.
 */
async function markerMatch(stored: string, purpose: "shared-login-off" | "two-factor"): Promise<"current" | "old" | false> {
  if (/^[0-9a-f]{64}$/.test(stored)) return "old";
  return stored && safeEq(stored, await passwordMarker(purpose)) ? "current" : false;
}

/** "pbkdf2-sha256$iterations$salt$hash" (base64url). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split("$");
  if (scheme !== "pbkdf2-sha256" || !salt || !hash) return false;
  const got = await pbkdf2(password, Buffer.from(salt, "base64url"), Number(iter));
  const want = Buffer.from(hash, "base64url");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Letters and digits that can't be mistaken for each other when read aloud or retyped. */
const READABLE = "abcdefghjkmnpqrstuvwxyz23456789";
const readable = (n: number) => Array.from({ length: n }, () => READABLE[randomInt(READABLE.length)]).join("");

/** A temporary password to pass along, like "k7mq-2xrd-p9ta-vh4n" (about 79 bits). */
export const temporaryPassword = () => [readable(4), readable(4), readable(4), readable(4)].join("-");

// ---------- Accounts ----------

interface OfficerRow {
  username: string;
  name: string;
  password_hash: string;
  must_change_password: number;
  can_import: number;
  can_manage_officers: number;
  can_backups: number;
  is_admin: number;
  read_only: number;
  hidden_tabs: string | null;
  setup_until: number | null;
}

export async function findOfficer(db: DB, username: string): Promise<Officer | undefined> {
  if (username === mainUsername()) {
    if (!(await sharedLoginOn(db))) return undefined;
    return { username, name: "", main: true, admin: true, mustChangePassword: false, canImport: true, canManageOfficers: true, canBackups: true, readOnly: false, hiddenTabs: [], setupUntil: 0 };
  }
  const r = await db.get<OfficerRow>("SELECT * FROM officers WHERE username = ?", username);
  if (!r) return undefined;
  const admin = !!r.is_admin;
  const readOnly = !admin && !!r.read_only;
  return {
    username: r.username, name: r.name, main: false, admin, mustChangePassword: !!r.must_change_password,
    canImport: admin || (!readOnly && !!r.can_import), canManageOfficers: admin || (!readOnly && !!r.can_manage_officers),
    canBackups: admin || (!readOnly && !!r.can_backups), readOnly,
    hiddenTabs: admin ? [] : parseHiddenTabs(r.hidden_tabs),
    setupUntil: Number(r.setup_until ?? 0),
  };
}

/** Sets what an officer (never the shared login) may do beyond seeing the dashboard. */
/** Read only clears the others, and an admin is never read only. */
/** Hidden tabs are left as they were unless given; an admin opens every tab whatever is kept. */
export async function setPermissions(db: DB, username: string, p: { admin: boolean; canImport: boolean; canManageOfficers: boolean; canBackups: boolean; readOnly?: boolean; hiddenTabs?: LimitedTab[] }) {
  const readOnly = !p.admin && !!p.readOnly;
  const extra = (on: boolean) => (on && !readOnly ? 1 : 0);
  await db.run(
    "UPDATE officers SET is_admin = ?, can_import = ?, can_manage_officers = ?, can_backups = ?, read_only = ?, updated_at = ? WHERE username = ?",
    p.admin ? 1 : 0, extra(p.canImport), extra(p.canManageOfficers), extra(p.canBackups), readOnly ? 1 : 0, now(), username,
  );
  if (p.hiddenTabs) await db.run("UPDATE officers SET hidden_tabs = ? WHERE username = ?", p.hiddenTabs.filter(isLimitedTab).join(","), username);
}

// ---------- Admins and the shared officer login ----------

/** At least this many admins with their own accounts before the shared login can be turned off, and after. */
export const MIN_ADMINS = 2;

/** Officers made admins (not the shared login). */
export async function adminCount(db: DB): Promise<number> {
  return (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM officers WHERE is_admin = 1"))!.n;
}

/** Admins who have chosen their own password and set up two-step verification, so they can sign in on their own. */
export async function readyAdminCount(db: DB): Promise<number> {
  return (await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM officers o WHERE o.is_admin = 1 AND o.must_change_password = 0
       AND (EXISTS (SELECT 1 FROM officer_two_factor t WHERE t.username = o.username AND t.confirmed = 1)
         OR EXISTS (SELECT 1 FROM officer_passkeys p WHERE p.username = o.username))`,
  ))!.n;
}

/**
 * Turning the shared login off is tied to the ADMIN_PASSWORD it was turned off with. Setting a new ADMIN_PASSWORD and
 * running Deploy server turns it back on, which is the way back in if every admin is locked out.
 */
/** Whether the shared officer login can sign in: ADMIN_PASSWORD is set and no admin has turned it off. */
export async function sharedLoginOn(db: DB): Promise<boolean> {
  if (!config.admin.password) return false;
  const r = await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = 'shared_login_off'");
  if (!r) return true;
  const match = await markerMatch(r.value, "shared-login-off");
  if (match === "old") await db.run("UPDATE dashboard_settings SET value = ? WHERE key = 'shared_login_off'", await passwordMarker("shared-login-off"));
  return !match;
}

/** Turns the shared login off (ending its sessions) or back on. */
export async function setSharedLogin(db: DB, on: boolean) {
  await db.batch(on
    ? [["DELETE FROM dashboard_settings WHERE key = 'shared_login_off'", []]]
    : [
      ["INSERT INTO dashboard_settings (key, value) VALUES ('shared_login_off', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [await passwordMarker("shared-login-off")]],
      ["DELETE FROM admin_sessions WHERE username = ?", [mainUsername()]],
    ]);
}

/** Checks a user name and password. The shared login's user name is matched without regard to case. */
export async function checkPassword(db: DB, user: unknown, password: unknown): Promise<Officer | undefined> {
  const username = normalizeUsername(user);
  const pw = String(password ?? "");
  if (!username || !pw) return undefined;
  if (username === mainUsername()) {
    return config.admin.password && safeEq(pw.trim(), config.admin.password.trim()) ? findOfficer(db, username) : undefined;
  }
  const r = await db.get<OfficerRow>("SELECT * FROM officers WHERE username = ?", username);
  if (!r || !(await verifyPassword(pw, r.password_hash))) return undefined;
  return findOfficer(db, username);
}

export async function listOfficers(db: DB) {
  return db.all<{ username: string; name: string; must_change_password: number; two_factor: number; created_at: number; can_import: number; can_manage_officers: number; can_backups: number; is_admin: number; read_only: number; hidden_tabs: string | null; setup_until: number }>(
    `SELECT o.username, o.name, o.must_change_password, o.created_at, o.can_import, o.can_manage_officers, o.can_backups, o.is_admin, o.read_only, o.hidden_tabs, o.setup_until,
       (EXISTS (SELECT 1 FROM officer_two_factor t WHERE t.username = o.username AND t.confirmed = 1)
        OR EXISTS (SELECT 1 FROM officer_passkeys p WHERE p.username = o.username)) AS two_factor
     FROM officers o ORDER BY o.is_admin DESC, o.name COLLATE NOCASE`,
  );
}

/** Adds an officer and returns their temporary password. */
export async function addOfficer(db: DB, username: string, name: string): Promise<string> {
  const temp = temporaryPassword();
  await db.run(
    "INSERT INTO officers (username, name, password_hash, must_change_password, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
    username, name, await hashPassword(temp), now(), now(),
  );
  return temp;
}

/** Gives an officer a new temporary password and signs them out everywhere. */
export async function resetOfficerPassword(db: DB, username: string): Promise<string> {
  const temp = temporaryPassword();
  await db.batch([
    ["UPDATE officers SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE username = ?", [await hashPassword(temp), now(), username]],
    ["DELETE FROM admin_sessions WHERE username = ?", [username]],
  ]);
  return temp;
}

export async function removeOfficer(db: DB, username: string): Promise<void> {
  await db.batch([
    ["DELETE FROM admin_sessions WHERE username = ?", [username]],
    ["DELETE FROM officer_two_factor WHERE username = ?", [username]],
    ["DELETE FROM officer_passkeys WHERE username = ?", [username]],
    ["DELETE FROM officer_settings WHERE username = ?", [username]],
    ["DELETE FROM officer_layouts WHERE username = ?", [username]],
    ["DELETE FROM officers WHERE username = ?", [username]],
  ]);
}

/**
 * Whether an officer with no second step yet may set one up now: the shared login always (its password is the
 * ADMIN_PASSWORD secret), an officer still on a temporary password, or one within SETUP_SECONDS of choosing their own
 * password or of an admin resetting their two-step.
 */
export const setupOpen = (o: Officer) => o.main || o.mustChangePassword || o.setupUntil > now();

/**
 * Sets an officer's own password and signs out their other sessions. It opens the time to set up two-step
 * verification, which only matters until they have it.
 */
export async function setOwnPassword(db: DB, username: string, password: string, keepTokenHash: string): Promise<void> {
  await db.batch([
    ["UPDATE officers SET password_hash = ?, must_change_password = 0, setup_until = ?, updated_at = ? WHERE username = ?", [await hashPassword(password), now() + SETUP_SECONDS, now(), username]],
    ["DELETE FROM admin_sessions WHERE username = ? AND token_hash != ?", [username, keepTokenHash]],
  ]);
}

// ---------- Two-step verification (TOTP, RFC 6238: SHA-1, 6 digits, 30 seconds) ----------

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/[\s=]/g, "").toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const totpStep = (seconds = now()) => Math.floor(seconds / 30);

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  const n = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, "0");
}

/** The time step a code matches (allowing one step of clock drift), if it is newer than lastStep. */
export function matchTotp(secret: string, code: string, lastStep: number): number | undefined {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return undefined;
  const t = totpStep();
  for (const step of [t, t - 1, t + 1]) {
    if (step > lastStep && safeEq(totpCode(secret, step), c)) return step;
  }
  return undefined;
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function otpauthUrl(username: string, secret: string): string {
  const issuer = `Council ${config.council.number}`;
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${username}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Eight one-time backup codes like "k7mq-2xrd". Only their hashes are stored. */
export const newBackupCodes = () => Array.from({ length: 8 }, () => `${readable(4)}-${readable(4)}`);
const normalizeBackup = (s: string) => s.trim().toLowerCase().replace(/[\s-]/g, "");
export const hashBackupCodes = (codes: string[]) => codes.map((c) => sha256(normalizeBackup(c))).join(",");

interface TwoFactorRow {
  username: string;
  secret: string;
  confirmed: number;
  last_step: number;
  backup_codes: string;
  admin_marker: string;
}

/**
 * The shared login's two-step setup is tied to the ADMIN_PASSWORD it was made with, so setting a new ADMIN_PASSWORD and
 * running Deploy server is the way back in after losing the authenticator and the backup codes.
 */
const adminMarker = () => passwordMarker("two-factor");

export async function twoFactorFor(db: DB, username: string): Promise<TwoFactorRow | undefined> {
  const t = await db.get<TwoFactorRow>("SELECT * FROM officer_two_factor WHERE username = ?", username);
  const match = t?.confirmed && username === mainUsername() ? await markerMatch(t.admin_marker, "two-factor") : "current";
  if (match === "old") {
    const marker = await adminMarker();
    await db.run("UPDATE officer_two_factor SET admin_marker = ? WHERE username = ?", marker, username);
    return { ...t!, admin_marker: marker };
  }
  if (!match) {
    await db.run("DELETE FROM officer_two_factor WHERE username = ?", username);
    return undefined;
  }
  return t;
}

export async function twoFactorOn(db: DB, username: string): Promise<boolean> {
  return (await twoFactorFor(db, username))?.confirmed === 1;
}

/** Starts setup (or restarts an unfinished one) and returns the new secret. */
export async function startTwoFactor(db: DB, username: string): Promise<string> {
  const secret = newTotpSecret();
  await db.run(
    `INSERT INTO officer_two_factor (username, secret, confirmed, last_step, backup_codes, created_at) VALUES (?, ?, 0, 0, '', ?)
     ON CONFLICT (username) DO UPDATE SET secret = excluded.secret, confirmed = 0, last_step = 0, backup_codes = '', created_at = excluded.created_at
     WHERE officer_two_factor.confirmed = 0`,
    username, secret, now(),
  );
  return secret;
}

/** Finishes setup when the code matches; returns the backup codes to show once. */
export async function confirmTwoFactor(db: DB, username: string, code: string): Promise<string[] | undefined> {
  const t = await twoFactorFor(db, username);
  if (!t || t.confirmed) return undefined;
  const step = matchTotp(t.secret, code, t.last_step);
  if (step === undefined) return undefined;
  const first = !(await passkeysFor(db, username)).length;
  const backups = newBackupCodes();
  if (first) await setMainMethod(db, username, "code");
  await db.run(
    "UPDATE officer_two_factor SET confirmed = 1, last_step = ?, backup_codes = ?, admin_marker = ? WHERE username = ?",
    step, hashBackupCodes(backups), username === mainUsername() ? await adminMarker() : "", username,
  );
  return backups;
}

/** Checks a sign-in code: an authenticator code (each one works once) or an unused backup code (then used up). */
export async function verifySecondStep(db: DB, username: string, code: string): Promise<"code" | "backup" | undefined> {
  const t = await twoFactorFor(db, username);
  if (!t?.confirmed) return undefined;
  const step = matchTotp(t.secret, code, t.last_step);
  if (step !== undefined) {
    const r = await db.run("UPDATE officer_two_factor SET last_step = ? WHERE username = ? AND last_step < ?", step, username, step);
    return r.changes ? "code" : undefined;
  }
  const hash = sha256(normalizeBackup(code));
  const codes = t.backup_codes ? t.backup_codes.split(",") : [];
  if (!normalizeBackup(code) || !codes.includes(hash)) return undefined;
  const r = await db.run(
    "UPDATE officer_two_factor SET backup_codes = ? WHERE username = ? AND backup_codes = ?",
    codes.filter((c) => c !== hash).join(","), username, t.backup_codes,
  );
  return r.changes ? "backup" : undefined;
}

export async function remainingBackupCodes(db: DB, username: string): Promise<number> {
  const t = await twoFactorFor(db, username);
  return t?.backup_codes ? t.backup_codes.split(",").length : 0;
}

/** New backup codes (the old ones stop working). */
export async function replaceBackupCodes(db: DB, username: string): Promise<string[]> {
  const backups = newBackupCodes();
  await db.run("UPDATE officer_two_factor SET backup_codes = ? WHERE username = ? AND confirmed = 1", hashBackupCodes(backups), username);
  return backups;
}

/**
 * Clears an officer's two-step setup and passkeys (a lost phone) and signs them out; they set one up again at their
 * next sign-in, within SETUP_SECONDS.
 */
export async function resetTwoFactor(db: DB, username: string): Promise<void> {
  await db.batch([
    ["UPDATE officers SET setup_until = ? WHERE username = ?", [now() + SETUP_SECONDS, username]],
    ["DELETE FROM officer_two_factor WHERE username = ?", [username]],
    ["DELETE FROM officer_passkeys WHERE username = ?", [username]],
    ["DELETE FROM officer_settings WHERE username = ?", [username]],
    ["DELETE FROM admin_sessions WHERE username = ?", [username]],
  ]);
}

/** Removes the authenticator app, if the officer still has a passkey. */
export async function removeAuthenticator(db: DB, username: string): Promise<boolean> {
  if (!(await passkeysFor(db, username)).length) return false;
  await db.run("DELETE FROM officer_two_factor WHERE username = ?", username);
  return true;
}

// ---------- Passkeys and the main method ----------

export interface PasskeyRow {
  id: string;
  username: string;
  name: string;
  public_key: string;
  alg: number;
  sign_count: number;
  admin_marker: string;
  created_at: number;
  last_used_at: number | null;
}

export type Method = "code" | "passkey";

/** The officer's passkeys. Like the authenticator app, the shared login's are reset by a new ADMIN_PASSWORD. */
export async function passkeysFor(db: DB, username: string): Promise<PasskeyRow[]> {
  const rows = await db.all<PasskeyRow>("SELECT * FROM officer_passkeys WHERE username = ? ORDER BY created_at", username);
  if (username !== mainUsername()) return rows;
  const marker = await adminMarker();
  const kept: PasskeyRow[] = [];
  for (const r of rows) {
    const match = await markerMatch(r.admin_marker, "two-factor");
    if (match === "old") {
      await db.run("UPDATE officer_passkeys SET admin_marker = ? WHERE id = ?", marker, r.id);
      kept.push({ ...r, admin_marker: marker });
    } else if (match) {
      kept.push(r);
    } else {
      // Set up under an earlier ADMIN_PASSWORD: a new password resets the shared login's passkeys.
      await db.run("DELETE FROM officer_passkeys WHERE id = ?", r.id);
    }
  }
  return kept;
}

export async function findPasskey(db: DB, username: string, id: string): Promise<PasskeyRow | undefined> {
  return (await passkeysFor(db, username)).find((p) => p.id === id);
}

/** What the officer has set up for the second step, and which one they use first. */
export async function secondSteps(db: DB, username: string): Promise<{ code: boolean; passkeys: PasskeyRow[]; main?: Method }> {
  const code = await twoFactorOn(db, username);
  const passkeys = await passkeysFor(db, username);
  const chosen = (await db.get<{ main_method: string }>("SELECT main_method FROM officer_settings WHERE username = ?", username))?.main_method;
  const main: Method | undefined =
    code && passkeys.length ? (chosen === "passkey" ? "passkey" : "code") : code ? "code" : passkeys.length ? "passkey" : undefined;
  return { code, passkeys, main };
}

export async function hasSecondStep(db: DB, username: string): Promise<boolean> {
  return !!(await secondSteps(db, username)).main;
}

export async function setMainMethod(db: DB, username: string, method: Method): Promise<void> {
  await db.run(
    "INSERT INTO officer_settings (username, main_method) VALUES (?, ?) ON CONFLICT (username) DO UPDATE SET main_method = excluded.main_method",
    username, method,
  );
}

/** Stores a new passkey. The first method an officer sets up becomes their main one. */
export async function addPasskey(db: DB, username: string, p: { id: string; name: string; publicKey: string; alg: number; signCount: number }): Promise<void> {
  const first = !(await hasSecondStep(db, username));
  await db.run(
    "INSERT INTO officer_passkeys (id, username, name, public_key, alg, sign_count, admin_marker, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    p.id, username, p.name, p.publicKey, p.alg, p.signCount, username === mainUsername() ? await adminMarker() : "", now(),
  );
  if (first) await setMainMethod(db, username, "passkey");
}

export async function passkeyUsed(db: DB, id: string, signCount: number): Promise<void> {
  await db.run("UPDATE officer_passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?", signCount, now(), id);
}

/** Removes a passkey, unless it's the officer's only second step. */
export async function removePasskey(db: DB, username: string, id: string): Promise<boolean> {
  const s = await secondSteps(db, username);
  if (!s.passkeys.some((p) => p.id === id) || (!s.code && s.passkeys.length === 1)) return false;
  await db.run("DELETE FROM officer_passkeys WHERE id = ? AND username = ?", id, username);
  return true;
}
