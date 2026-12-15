/**
 * Officer accounts for the dashboard (/admin): the main admin (ADMIN_USER + ADMIN_PASSWORD) plus officers the main
 * admin adds, each with a hashed password and optional two-step verification (authenticator-app codes, RFC 6238).
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { type DB, now } from "./db.js";

export interface Officer {
  username: string;
  name: string;
  /** The main admin signs in with ADMIN_PASSWORD, can't be removed and is the only one who manages officers. */
  main: boolean;
  /** Signed in with a temporary password and must choose their own first. */
  mustChangePassword: boolean;
}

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

// ---------- Passwords ----------

const PBKDF2_ITERATIONS = 100_000; // Cloudflare Workers' limit for PBKDF2

async function pbkdf2(password: string, salt: Buffer, iterations: number): Promise<Buffer> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations }, key, 256);
  return Buffer.from(bits);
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
}

export async function findOfficer(db: DB, username: string): Promise<Officer | undefined> {
  if (username === mainUsername()) return { username, name: "", main: true, mustChangePassword: false };
  const r = await db.get<OfficerRow>("SELECT * FROM officers WHERE username = ?", username);
  return r && { username: r.username, name: r.name, main: false, mustChangePassword: !!r.must_change_password };
}

/** Checks a user name and password. The main admin's user name is matched without regard to case. */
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
  return db.all<{ username: string; name: string; must_change_password: number; two_factor: number; created_at: number }>(
    `SELECT o.username, o.name, o.must_change_password, o.created_at,
       EXISTS (SELECT 1 FROM officer_two_factor t WHERE t.username = o.username AND t.confirmed = 1) AS two_factor
     FROM officers o ORDER BY o.name COLLATE NOCASE`,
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
    ["DELETE FROM officers WHERE username = ?", [username]],
  ]);
}

/** Sets an officer's own password and signs out their other sessions. */
export async function setOwnPassword(db: DB, username: string, password: string, keepTokenHash: string): Promise<void> {
  await db.batch([
    ["UPDATE officers SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE username = ?", [await hashPassword(password), now(), username]],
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
}

export const twoFactorFor = (db: DB, username: string) =>
  db.get<TwoFactorRow>("SELECT * FROM officer_two_factor WHERE username = ?", username);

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
  const backups = newBackupCodes();
  await db.run("UPDATE officer_two_factor SET confirmed = 1, last_step = ?, backup_codes = ? WHERE username = ?", step, hashBackupCodes(backups), username);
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

export async function turnOffTwoFactor(db: DB, username: string): Promise<void> {
  await db.run("DELETE FROM officer_two_factor WHERE username = ?", username);
}
