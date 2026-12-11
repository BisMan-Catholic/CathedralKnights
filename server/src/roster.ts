import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { type DB, now } from "./db.js";
import { yearIn, zonedToUtc } from "./util/time.js";

export interface Member {
  memberNumber: string;
  firstName: string;
  middleInitial: string;
  lastName: string;
  suffix: string;
  degree: number;
  councilNumber: string;
  assemblyNumber: string;
  duesPaidThrough: number;
  active: boolean;
}

export const ROSTER_COLUMNS = [
  "member_number",
  "first_name",
  "middle_initial",
  "last_name",
  "suffix",
  "degree",
  "council_number",
  "assembly_number",
  "dues_paid_through",
  "status",
] as const;

// ---------- CSV ----------

/** RFC 4180-ish CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export interface RosterParseResult {
  members: Member[];
  errors: string[];
}

/** Parses and validates roster.csv text. Any error means the whole file is rejected. */
export function parseRoster(text: string): RosterParseResult {
  const rows = parseCsv(text);
  const errors: string[] = [];
  if (rows.length === 0) return { members: [], errors: ["roster is empty"] };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.indexOf(name);
  for (const required of ["member_number", "first_name", "last_name", "degree", "dues_paid_through"]) {
    if (idx(required) < 0) errors.push(`missing column "${required}"`);
  }
  if (errors.length) return { members: [], errors };

  const get = (r: string[], name: string) => (idx(name) >= 0 ? (r[idx(name)] ?? "").trim() : "");
  const seen = new Set<string>();
  const members: Member[] = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const memberNumber = get(r, "member_number");
    const degree = Number(get(r, "degree"));
    const paid = Number(get(r, "dues_paid_through"));
    const status = (get(r, "status") || "active").toLowerCase();
    if (!/^\d{5,10}$/.test(memberNumber)) errors.push(`line ${line}: member_number must be 5-10 digits`);
    if (seen.has(memberNumber)) errors.push(`line ${line}: duplicate member_number ${memberNumber}`);
    seen.add(memberNumber);
    if (!get(r, "first_name") || !get(r, "last_name")) errors.push(`line ${line}: first_name and last_name are required`);
    if (![1, 2, 3, 4].includes(degree)) errors.push(`line ${line}: degree must be 1, 2, 3 or 4`);
    if (!Number.isInteger(paid) || paid < 2000 || paid > 2100) errors.push(`line ${line}: dues_paid_through must be a year like 2026`);
    if (!["active", "inactive"].includes(status)) errors.push(`line ${line}: status must be active or inactive`);
    const assembly = get(r, "assembly_number") || (degree === 4 ? config.council.defaultAssembly ?? "" : "");
    if (degree === 4 && !assembly) errors.push(`line ${line}: 4th degree member needs assembly_number (or set DEFAULT_ASSEMBLY_NUMBER)`);
    members.push({
      memberNumber,
      firstName: get(r, "first_name"),
      middleInitial: get(r, "middle_initial").replace(/\.$/, ""),
      lastName: get(r, "last_name"),
      suffix: get(r, "suffix"),
      degree,
      councilNumber: get(r, "council_number") || config.council.number,
      assemblyNumber: assembly,
      duesPaidThrough: paid,
      active: status === "active",
    });
  });
  return { members, errors };
}

// ---------- Dues ----------

/** End of Dec 31 of the paid-through year (plus grace days), in the council's time zone. */
export function cardValidUntil(m: Pick<Member, "duesPaidThrough">): Date {
  const endOfYear = zonedToUtc(m.duesPaidThrough + 1, 1, 1, 0, 0, 0, config.council.timeZone);
  return new Date(endOfYear.getTime() + config.dues.graceDays * 86_400_000 - 1000);
}

export function duesCurrent(m: Member, at = new Date()): boolean {
  return m.active && at.getTime() <= cardValidUntil(m).getTime();
}

export function currentDuesYear(at = new Date()): number {
  return yearIn(at, config.council.timeZone);
}

export function displayName(m: Member): string {
  return [m.firstName, m.middleInitial, m.lastName, m.suffix].filter(Boolean).join(" ");
}

// ---------- DB ----------

function rowToMember(r: Record<string, unknown>): Member {
  return {
    memberNumber: String(r.member_number),
    firstName: String(r.first_name),
    middleInitial: String(r.middle_initial),
    lastName: String(r.last_name),
    suffix: String(r.suffix),
    degree: Number(r.degree),
    councilNumber: String(r.council_number),
    assemblyNumber: String(r.assembly_number),
    duesPaidThrough: Number(r.dues_paid_through),
    active: Number(r.active) === 1,
  };
}

export function getMember(db: DB, memberNumber: string): Member | undefined {
  const r = db.prepare("SELECT * FROM members WHERE member_number = ?").get(memberNumber);
  return r ? rowToMember(r as Record<string, unknown>) : undefined;
}

export function listMembers(db: DB): Member[] {
  return (db.prepare("SELECT * FROM members ORDER BY last_name, first_name").all() as Record<string, unknown>[]).map(rowToMember);
}

export interface SyncResult {
  added: number;
  updated: number;
  removed: number;
  /** Member numbers whose card content changed (their Wallet passes need a push). */
  changed: string[];
}

const cardKey = (m: Member) =>
  JSON.stringify([m.firstName, m.middleInitial, m.lastName, m.suffix, m.degree, m.councilNumber, m.assemblyNumber, m.duesPaidThrough, m.active]);

/**
 * Replaces the members table with the roster. Members missing from the roster are
 * marked inactive (not deleted) so their issued passes can be updated to show it.
 */
export function syncRoster(db: DB, members: Member[]): SyncResult {
  const existing = new Map(listMembers(db).map((m) => [m.memberNumber, m]));
  const result: SyncResult = { added: 0, updated: 0, removed: 0, changed: [] };
  const upsert = db.prepare(`
    INSERT INTO members (member_number, first_name, middle_initial, last_name, suffix, degree,
                         council_number, assembly_number, dues_paid_through, active, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(member_number) DO UPDATE SET
      first_name=excluded.first_name, middle_initial=excluded.middle_initial, last_name=excluded.last_name,
      suffix=excluded.suffix, degree=excluded.degree, council_number=excluded.council_number,
      assembly_number=excluded.assembly_number, dues_paid_through=excluded.dues_paid_through,
      active=excluded.active, updated_at=excluded.updated_at`);
  const ts = now();
  db.exec("BEGIN");
  try {
    for (const m of members) {
      const prev = existing.get(m.memberNumber);
      if (!prev) result.added++;
      else if (cardKey(prev) !== cardKey(m)) {
        result.updated++;
        result.changed.push(m.memberNumber);
      }
      upsert.run(m.memberNumber, m.firstName, m.middleInitial, m.lastName, m.suffix, m.degree,
        m.councilNumber, m.assemblyNumber, m.duesPaidThrough, m.active ? 1 : 0, ts);
      existing.delete(m.memberNumber);
    }
    const deactivate = db.prepare("UPDATE members SET active = 0, updated_at = ? WHERE member_number = ?");
    for (const gone of existing.values()) {
      if (gone.active) {
        deactivate.run(ts, gone.memberNumber);
        result.removed++;
        result.changed.push(gone.memberNumber);
      }
    }
    if (result.changed.length) {
      const bump = db.prepare("UPDATE passes SET updated_at = ? WHERE member_number = ?");
      for (const n of result.changed) bump.run(ts, n);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return result;
}

// ---------- Member sign-in ----------

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function sameText(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize("NFKD").replace(/[^\p{L}]/gu, "").toLowerCase();
  const x = Buffer.from(norm(a));
  const y = Buffer.from(norm(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export type VerifyOutcome =
  | { ok: true; member: Member }
  | { ok: false; reason: "not_found" | "inactive" | "dues_unpaid"; member?: Member };

/** Member number + last name must both match the roster. */
export function verifyMember(db: DB, memberNumber: string, lastName: string): VerifyOutcome {
  const m = getMember(db, memberNumber.replace(/\D/g, ""));
  if (!m || !sameText(m.lastName, lastName)) return { ok: false, reason: "not_found" };
  if (!m.active) return { ok: false, reason: "inactive" };
  if (!duesCurrent(m)) return { ok: false, reason: "dues_unpaid", member: m };
  return { ok: true, member: m };
}

export function createSession(db: DB, memberNumber: string): string {
  const token = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions (token_hash, member_number, created_at) VALUES (?, ?, ?)").run(sha256(token), memberNumber, now());
  return token;
}

export function memberForSession(db: DB, token: string | undefined): Member | undefined {
  if (!token) return undefined;
  const r = db.prepare("SELECT member_number FROM sessions WHERE token_hash = ?").get(sha256(token)) as
    | { member_number: string }
    | undefined;
  return r ? getMember(db, r.member_number) : undefined;
}

export function deleteSession(db: DB, token: string): void {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}
