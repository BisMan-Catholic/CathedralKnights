import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { type DB, now } from "./db.js";
import { yearIn, zonedToUtc, zoneFormatter } from "./util/time.js";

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
  /** Pays dues automatically on the council website (roster column recurring_dues). */
  recurringDues: boolean;
  // Details from the KofC fraternal and billing extracts, shown on the Wallet cards.
  /** Clergy title shown before the name, like "Father" (roster column clergy_status), or "". */
  clergyTitle: string;
  /** Membership type code (member_type), like "A" or "I", or "". */
  memberType: string;
  /** Membership class code (member_class), like "R", "H" or "L", or "". */
  memberClass: string;
  /** First Degree date as YYYY-MM-DD (first_degree_date), or "". The member-since year comes from it. */
  firstDegreeDate: string;
  /** Fourth Degree date as YYYY-MM-DD (fourth_degree_date), or "". */
  fourthDegreeDate: string;
  /** Continuous years of service in the council (years_of_service_council), or null when blank. */
  yearsOfServiceCouncil: number | null;
  /** Continuous years of service in the assembly (years_of_service_assembly), or null when blank. */
  yearsOfServiceAssembly: number | null;
  /** Dues and assessments balance in dollars (dues_assessment_balance): owed above 0, credit below. Null when blank. */
  duesAssessmentBalance: number | null;
  /**
   * A Knight in another council, carried as a friend of this one (roster column guest). He keeps his Wallet card and
   * app sign-in, with his own council number, but isn't counted as a member, owes no dues here and gets no council
   * message notifications.
   */
  guest: boolean;
  /** A council officer (roster column officer). His office goes on his Wallet card, and the app shows him the Officers tab. */
  officer: boolean;
  /**
   * His offices, like "Grand Knight, Trustee" (roster column officer_title): one or more, highest first, separated by
   * commas. Required for an officer, blank otherwise. officerTitles() gives them as a list.
   */
  officerTitle: string;
  /**
   * His Fourth Degree assembly offices, like "Faithful Navigator" (roster column assembly_officer_title): highest first,
   * separated by commas. Only a Fourth Degree member holds one, and it shows only on his Assembly card.
   * assemblyOfficerTitles() gives them as a list.
   */
  assemblyOfficerTitle: string;
  /**
   * The last time he tapped "I just paid my dues" in the app (columns dues_claimed_at, dues_claim_until and
   * dues_claim_paid_through), or null. Not a roster column: it isn't imported, exported or kept in backups.
   */
  duesClaim?: DuesClaim | null;
}

/** "I just paid my dues": his card is good for the grace period while the payment is recorded. */
export interface DuesClaim {
  /** When he tapped it, in seconds. */
  claimedAt: number;
  /** When the card it gave him runs out, in seconds. */
  until: number;
  /** His paid-through year when he tapped it. Once dues are recorded and that changes, the claim no longer counts. */
  paidThrough: number;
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
  "recurring_dues",
  "dues_assessment_balance",
  "member_type",
  "member_class",
  "years_of_service_council",
  "first_degree_date",
  "fourth_degree_date",
  "years_of_service_assembly",
  "clergy_status",
  "guest",
  "officer",
  "officer_title",
  "assembly_officer_title",
] as const;

const RECURRING_YES = ["yes", "y", "true", "1"];
const RECURRING_NO = ["no", "n", "false", "0", ""];
const YES_OR_NO = new Set([...RECURRING_YES, ...RECURRING_NO]);

/** "09-24-2023" (the extract's MM-DD-YYYY), "9/24/2023" or "2023-09-24" → "2023-09-24". Blank → "". Anything else → undefined. */
export function parseRosterDate(text: string): string | undefined {
  if (!text) return "";
  let y: number, mo: number, d: number;
  const us = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (us) [mo, d, y] = [Number(us[1]), Number(us[2]), Number(us[3])];
  else if (iso) [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else return undefined;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1882 || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return undefined;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A blank number is null; anything that isn't a number is undefined. */
function parseOptionalNumber(text: string, integer: boolean): number | null | undefined {
  if (!text) return null;
  const n = Number(text.replace(/[$,]/g, ""));
  if (!Number.isFinite(n) || (integer && (!Number.isInteger(n) || n < 0))) return undefined;
  return n;
}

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
  return rows.filter((r) => r.some((f) => f.trim() !== "")).map((r) => r.map(fromSpreadsheetSafe));
}

/**
 * Cells a spreadsheet would treat as a formula start with one of these. A downloaded roster could otherwise run a
 * formula someone typed into a member's name or a note when an officer opens it in Excel or Numbers.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** A cell for a CSV file that people open in a spreadsheet: a formula-like value starts with ' so it shows as text. */
export const spreadsheetSafe = (s: string) => (FORMULA_START.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s);

/** Takes off the ' that spreadsheetSafe added, so a downloaded roster imports with the values it had. */
const fromSpreadsheetSafe = (s: string) => (s.startsWith("'") && FORMULA_START.test(s.slice(1)) && !PLAIN_NUMBER.test(s.slice(1)) ? s.slice(1) : s);

/** CSV text made safe to open in a spreadsheet (spreadsheetSafe on every cell), for downloads. */
export const spreadsheetSafeCsv = (csv: string) => parseCsv(csv).map((r) => csvLine(r.map(spreadsheetSafe))).join("\n") + "\n";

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

  // Column positions are looked up once, not for every field of every row.
  const at = new Map(header.map((h, i) => [h, i] as const).reverse());
  const get = (r: string[], name: string) => {
    const i = at.get(name);
    return i === undefined ? "" : (r[i] ?? "").trim();
  };
  const seen = new Set<string>();
  const members: Member[] = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const memberNumber = get(r, "member_number");
    const degree = Number(get(r, "degree"));
    const paid = Number(get(r, "dues_paid_through"));
    const status = (get(r, "status") || "active").toLowerCase();
    const recurring = get(r, "recurring_dues").toLowerCase();
    const guest = get(r, "guest").toLowerCase();
    const officer = get(r, "officer").toLowerCase();
    const officerTitle = get(r, "officer_title");
    const assemblyTitles = splitOffices(get(r, "assembly_officer_title"), ASSEMBLY_OFFICES);
    if (!/^\d{5,10}$/.test(memberNumber)) errors.push(`line ${line}: member_number must be 5-10 digits`);
    if (seen.has(memberNumber)) errors.push(`line ${line}: duplicate member_number ${memberNumber}`);
    seen.add(memberNumber);
    if (!get(r, "first_name") || !get(r, "last_name")) errors.push(`line ${line}: first_name and last_name are required`);
    if (![1, 2, 3, 4].includes(degree)) errors.push(`line ${line}: degree must be 1, 2, 3 or 4`);
    if (!Number.isInteger(paid) || paid < 2000 || paid > 2100) errors.push(`line ${line}: dues_paid_through must be a year like 2026`);
    if (!["active", "inactive"].includes(status)) errors.push(`line ${line}: status must be active or inactive`);
    if (!YES_OR_NO.has(recurring)) errors.push(`line ${line}: recurring_dues must be yes or no (or blank for no)`);
    if (!YES_OR_NO.has(guest)) errors.push(`line ${line}: guest must be yes or no (or blank for no)`);
    const councilNumber = get(r, "council_number") || config.council.number;
    if (RECURRING_YES.includes(guest) && councilNumber === config.council.number) {
      errors.push(`line ${line}: a guest needs his own council's number, not ${config.council.number}`);
    }
    if (!YES_OR_NO.has(officer)) errors.push(`line ${line}: officer must be yes or no (or blank for no)`);
    if (RECURRING_YES.includes(officer) && !officerTitle) errors.push(`line ${line}: an officer needs at least one office in officer_title, like Grand Knight`);
    if (RECURRING_YES.includes(officer) && RECURRING_YES.includes(guest)) errors.push(`line ${line}: a guest from another council can't be an officer here`);
    const titles = splitOffices(officerTitle);
    if (titles.some((t) => t.length > 40)) errors.push(`line ${line}: each office in officer_title must be 40 characters or fewer`);
    if (titles.length > MAX_OFFICES) errors.push(`line ${line}: officer_title can list up to ${MAX_OFFICES} offices`);
    if (assemblyTitles.some((t) => t.length > 40)) errors.push(`line ${line}: each office in assembly_officer_title must be 40 characters or fewer`);
    if (assemblyTitles.length > MAX_OFFICES) errors.push(`line ${line}: assembly_officer_title can list up to ${MAX_OFFICES} offices`);
    const assembly = get(r, "assembly_number") || (degree === 4 ? config.council.defaultAssembly ?? "" : "");
    if (degree === 4 && !assembly) errors.push(`line ${line}: 4th degree member needs assembly_number (or set DEFAULT_ASSEMBLY_NUMBER)`);
    const date = (name: string) => {
      const value = parseRosterDate(get(r, name));
      if (value === undefined) errors.push(`line ${line}: ${name} must be a date like 09-24-2023, or blank`);
      return value ?? "";
    };
    const number = (name: string, integer: boolean) => {
      const value = parseOptionalNumber(get(r, name), integer);
      if (value === undefined) errors.push(`line ${line}: ${name} must be ${integer ? "a whole number of years" : "an amount like 40.00"}, or blank`);
      return value ?? null;
    };
    members.push({
      memberNumber,
      firstName: get(r, "first_name"),
      middleInitial: get(r, "middle_initial").replace(/\.$/, ""),
      lastName: get(r, "last_name"),
      suffix: get(r, "suffix"),
      degree,
      councilNumber,
      assemblyNumber: assembly,
      duesPaidThrough: paid,
      active: status === "active",
      recurringDues: RECURRING_YES.includes(recurring),
      clergyTitle: get(r, "clergy_status"),
      memberType: get(r, "member_type").toUpperCase(),
      memberClass: get(r, "member_class").toUpperCase(),
      firstDegreeDate: date("first_degree_date"),
      fourthDegreeDate: date("fourth_degree_date"),
      yearsOfServiceCouncil: number("years_of_service_council", true),
      yearsOfServiceAssembly: number("years_of_service_assembly", true),
      duesAssessmentBalance: number("dues_assessment_balance", false),
      guest: RECURRING_YES.includes(guest),
      officer: RECURRING_YES.includes(officer),
      // A title only counts for an officer, so unticking the box takes it off the card.
      officerTitle: RECURRING_YES.includes(officer) ? titles.join(", ") : "",
      // Assembly offices are for Sir Knights only, so a member who isn't Fourth Degree holds none.
      assemblyOfficerTitle: degree === 4 ? assemblyTitles.join(", ") : "",
    });
  });
  return { members, errors };
}

// ---------- Offices ----------

/** The council's offices, highest first. A member can hold several; any other title can be typed too. */
export const OFFICES = [
  "Grand Knight", "Deputy Grand Knight", "Chaplain", "Chancellor", "Recorder", "Financial Secretary", "Treasurer", "Lecturer", "Advocate",
  "Warden", "Inside Guard", "Outside Guard", "Trustee", "Program Director", "Membership Director", "Faith Director", "Family Director",
  "Community Director", "Life Director",
];

/** The Fourth Degree assembly's offices, highest first. Any other title can be typed too. */
export const ASSEMBLY_OFFICES = [
  "Faithful Navigator", "Faithful Captain", "Faithful Friar", "Faithful Admiral", "Faithful Pilot", "Faithful Comptroller",
  "Faithful Purser", "Faithful Scribe", "Faithful Inner Sentinel", "Faithful Outer Sentinel", "Faithful Trustee", "Color Corps Commander",
];

/** The most offices one member's record holds. */
export const MAX_OFFICES = 6;

/**
 * The offices in an officer_title ("Trustee; grand knight" or "Grand Knight, Trustee"), each once, the council's own
 * spelling for the offices it knows, highest first, and any other title after them in the order given.
 */
export function splitOffices(text: string, known: string[] = OFFICES): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[,;]/)) {
    const typed = raw.trim().replace(/\s+/g, " ");
    if (!typed) continue;
    const title = known.find((o) => o.toLowerCase() === typed.toLowerCase()) ?? typed;
    if (!out.some((t) => t.toLowerCase() === title.toLowerCase())) out.push(title);
  }
  const rank = (t: string) => {
    const i = known.indexOf(t);
    return i < 0 ? known.length : i;
  };
  return out.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map(({ t }) => t);
}

/** A member's offices, highest first. None for someone who isn't an officer, or for a guest. */
export function officerTitles(m: Member): string[] {
  return m.officer && !m.guest ? splitOffices(m.officerTitle) : [];
}

/** A Sir Knight's assembly offices, highest first. None for a member who isn't Fourth Degree. Guests can hold them, since an assembly takes in several councils. */
export function assemblyOfficerTitles(m: Member): string[] {
  return m.degree === 4 ? splitOffices(m.assemblyOfficerTitle, ASSEMBLY_OFFICES) : [];
}

// ---------- Dues ----------

/** End of Dec 31 of the paid-through year (plus grace days), in the council's time zone. */
// Every member paid through the same year shares one end date, so each is worked out once (the roster and the
// Overview ask for it for every member).
const validUntilCache = new Map<string, number>();

/** The grace period set on the dashboard's Settings tab, put in effect for each request (see settings.ts). */
let graceDaysSetting: number | undefined;

export function setGraceDays(days: number | undefined): void {
  graceDaysSetting = days;
}

/** Days after Dec 31 of the paid-through year that a card stays valid: the Settings tab's, or else DUES_GRACE_DAYS. */
export function graceDays(): number {
  return graceDaysSetting ?? config.dues.graceDays;
}

/** His "I just paid my dues" claim, while his dues still aren't recorded. Null once they are, or if he never tapped it. */
export function openDuesClaim(m: Pick<Member, "duesPaidThrough" | "duesClaim">): DuesClaim | null {
  return m.duesClaim && m.duesClaim.paidThrough === m.duesPaidThrough ? m.duesClaim : null;
}

/** What the card's end depends on. Recurring dues is optional for callers that work out a plain paid-through year. */
type CardDues = Pick<Member, "duesPaidThrough"> & Partial<Pick<Member, "recurringDues">>;

/**
 * The card's end: Dec 31 of the paid-through year plus the grace period (a year later for recurring dues), or the end
 * of his open dues claim if later.
 */
export function cardValidUntil(m: CardDues & Pick<Member, "duesClaim">): Date {
  const paid = paidValidUntil(m);
  const claim = openDuesClaim(m);
  return claim && claim.until * 1000 > paid.getTime() ? new Date(claim.until * 1000) : paid;
}

/**
 * When the dues he's paid run out: Dec 31 of the paid-through year plus the grace period, in the council's time zone.
 * A member on recurring dues pays on the council website every Jan 1, but the billing office's upload can come weeks
 * later, so his card runs a year past his paid-through year: paid through 2026, his card is good through 2027. His
 * paid-through year itself stays what was recorded, and his next payment is Jan 1 of the year after it.
 */
export function paidValidUntil(m: CardDues): Date {
  const year = m.duesPaidThrough + (m.recurringDues ? 1 : 0);
  const key = `${config.council.timeZone}|${graceDays()}|${year}`;
  let ms = validUntilCache.get(key);
  if (ms === undefined) {
    const endOfYear = zonedToUtc(year + 1, 1, 1, 0, 0, 0, config.council.timeZone);
    ms = endOfYear.getTime() + graceDays() * 86_400_000 - 1000;
    validUntilCache.set(key, ms);
  }
  return new Date(ms);
}

/** Dues are paid for the year. A guest pays his own council, not this one, so he's current while he's active. */
export function duesCurrent(m: CardDues & Pick<Member, "active" | "guest" | "duesClaim">, at = new Date()): boolean {
  return m.active && (m.guest || at.getTime() <= cardValidUntil(m).getTime());
}

export function currentDuesYear(at = new Date()): number {
  return yearIn(at, config.council.timeZone);
}

/**
 * Honorary Life members owe no dues, so they're kept paid through next year with a $0 balance: their Wallet cards never
 * run out while the year's billing is recorded. (Recurring dues is handled by the card's end date instead, see
 * paidValidUntil, so his recorded paid-through year stays as it is.) Guests and inactive members are left as they are.
 */
export function keptPaidAhead(m: Pick<Member, "active" | "guest" | "memberClass">): boolean {
  return m.active && !m.guest && m.memberClass === "L";
}

/** The member with that rule applied: what saveMembers stores, and what the nightly check fixes. */
export function withDuesRules(m: Member, at = new Date()): Member {
  if (!keptPaidAhead(m)) return m;
  const ahead = currentDuesYear(at) + 1;
  const paid = m.duesPaidThrough < ahead ? ahead : m.duesPaidThrough;
  return paid === m.duesPaidThrough && m.duesAssessmentBalance === 0 ? m : { ...m, duesPaidThrough: paid, duesAssessmentBalance: 0 };
}

export function displayName(m: Pick<Member, "firstName" | "middleInitial" | "lastName" | "suffix">): string {
  return [m.firstName, m.middleInitial, m.lastName, m.suffix].filter(Boolean).join(" ");
}

/** The name on the Wallet cards: the clergy title, if any, then the name ("Father John Q Sample"). */
export function cardName(m: Pick<Member, "clergyTitle" | "firstName" | "middleInitial" | "lastName" | "suffix">): string {
  return [m.clergyTitle, displayName(m)].filter(Boolean).join(" ");
}

// ---------- DB ----------

export function memberFromDbRow(r: Record<string, unknown>): Member {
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
    recurringDues: Number(r.recurring_dues) === 1,
    clergyTitle: String(r.clergy_status ?? ""),
    memberType: String(r.member_type ?? ""),
    memberClass: String(r.member_class ?? ""),
    firstDegreeDate: String(r.first_degree_date ?? ""),
    fourthDegreeDate: String(r.fourth_degree_date ?? ""),
    yearsOfServiceCouncil: r.years_of_service_council == null ? null : Number(r.years_of_service_council),
    yearsOfServiceAssembly: r.years_of_service_assembly == null ? null : Number(r.years_of_service_assembly),
    duesAssessmentBalance: r.dues_assessment_balance == null ? null : Number(r.dues_assessment_balance),
    guest: Number(r.guest ?? 0) === 1,
    officer: Number(r.officer ?? 0) === 1,
    officerTitle: String(r.officer_title ?? ""),
    assemblyOfficerTitle: String(r.assembly_officer_title ?? ""),
    // Left off when he never tapped it, so a member from the roster file and one read back are the same.
    ...(duesClaimFromRow(r) ? { duesClaim: duesClaimFromRow(r) } : {}),
  };
}

export function duesClaimFromRow(r: Record<string, unknown>): DuesClaim | null {
  return r.dues_claimed_at == null || r.dues_claim_until == null || r.dues_claim_paid_through == null
    ? null
    : { claimedAt: Number(r.dues_claimed_at), until: Number(r.dues_claim_until), paidThrough: Number(r.dues_claim_paid_through) };
}

export async function getMember(db: DB, memberNumber: string): Promise<Member | undefined> {
  const r = await db.get("SELECT * FROM members WHERE member_number = ?", memberNumber);
  return r ? memberFromDbRow(r) : undefined;
}

export async function listMembers(db: DB): Promise<Member[]> {
  return (await db.all("SELECT * FROM members ORDER BY last_name, first_name")).map(memberFromDbRow);
}

export interface SyncResult {
  added: number;
  updated: number;
  removed: number;
  /** Member numbers whose card content changed (their Wallet passes need a push). */
  changed: string[];
}

const cardKey = (m: Member) =>
  JSON.stringify([m.firstName, m.middleInitial, m.lastName, m.suffix, m.degree, m.councilNumber, m.assemblyNumber, m.duesPaidThrough, m.active,
    m.clergyTitle, m.memberType, m.memberClass, m.firstDegreeDate, m.fourthDegreeDate,
    m.yearsOfServiceCouncil, m.yearsOfServiceAssembly, m.duesAssessmentBalance, m.guest, m.officer, m.officerTitle, m.assemblyOfficerTitle,
    // Recurring dues isn't shown on the card, but it moves the card's expiration date a year out (see paidValidUntil).
    m.recurringDues]);

const UPSERT = `
  INSERT INTO members (member_number, first_name, middle_initial, last_name, suffix, degree,
                       council_number, assembly_number, dues_paid_through, active, recurring_dues, updated_at,
                       clergy_status, member_type, member_class, first_degree_date, fourth_degree_date,
                       years_of_service_council, years_of_service_assembly, dues_assessment_balance, guest, officer, officer_title,
                       assembly_officer_title)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(member_number) DO UPDATE SET
    first_name=excluded.first_name, middle_initial=excluded.middle_initial, last_name=excluded.last_name,
    suffix=excluded.suffix, degree=excluded.degree, council_number=excluded.council_number,
    assembly_number=excluded.assembly_number, dues_paid_through=excluded.dues_paid_through,
    active=excluded.active, recurring_dues=excluded.recurring_dues, updated_at=excluded.updated_at,
    clergy_status=excluded.clergy_status, member_type=excluded.member_type, member_class=excluded.member_class,
    first_degree_date=excluded.first_degree_date, fourth_degree_date=excluded.fourth_degree_date,
    years_of_service_council=excluded.years_of_service_council, years_of_service_assembly=excluded.years_of_service_assembly,
    dues_assessment_balance=excluded.dues_assessment_balance, guest=excluded.guest,
    officer=excluded.officer, officer_title=excluded.officer_title, assembly_officer_title=excluded.assembly_officer_title`;

type Statement = [string, (string | number | null)[]];

const upsertArgs = (m: Member, ts: number): (string | number | null)[] => [m.memberNumber, m.firstName, m.middleInitial, m.lastName, m.suffix, m.degree,
  m.councilNumber, m.assemblyNumber, m.duesPaidThrough, m.active ? 1 : 0, m.recurringDues ? 1 : 0, ts,
  m.clergyTitle, m.memberType, m.memberClass, m.firstDegreeDate, m.fourthDegreeDate,
  m.yearsOfServiceCouncil, m.yearsOfServiceAssembly, m.duesAssessmentBalance, m.guest ? 1 : 0, m.officer ? 1 : 0, m.officerTitle, m.assemblyOfficerTitle];

// ---------- Saving, with a change history ----------

export type RosterColumn = (typeof ROSTER_COLUMNS)[number];
export type RosterRow = Record<RosterColumn, string>;

/** "2023-09-24" → "09-24-2023", the date format roster.csv and the KofC extract use. */
const usDate = (iso: string) => (iso ? `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}` : "");
const optional = (n: number | null, money = false) => (n == null ? "" : money ? n.toFixed(2) : String(n));

/** A member as a roster.csv row (every column, as text). */
export function memberToRow(m: Member): RosterRow {
  return {
    member_number: m.memberNumber,
    first_name: m.firstName,
    middle_initial: m.middleInitial,
    last_name: m.lastName,
    suffix: m.suffix,
    degree: String(m.degree),
    council_number: m.councilNumber,
    assembly_number: m.assemblyNumber,
    dues_paid_through: String(m.duesPaidThrough),
    status: m.active ? "active" : "inactive",
    recurring_dues: m.recurringDues ? "yes" : "no",
    dues_assessment_balance: optional(m.duesAssessmentBalance, true),
    member_type: m.memberType,
    member_class: m.memberClass,
    years_of_service_council: optional(m.yearsOfServiceCouncil),
    first_degree_date: usDate(m.firstDegreeDate),
    fourth_degree_date: usDate(m.fourthDegreeDate),
    years_of_service_assembly: optional(m.yearsOfServiceAssembly),
    clergy_status: m.clergyTitle,
    guest: m.guest ? "yes" : "no",
    officer: m.officer ? "yes" : "no",
    officer_title: m.officerTitle,
    assembly_officer_title: m.assemblyOfficerTitle,
  };
}

const csvField = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export const csvLine = (fields: string[]) => fields.map(csvField).join(",");

/** Rows as roster.csv text, with the header. */
export function rowsToCsv(rows: RosterRow[]): string {
  return [csvLine([...ROSTER_COLUMNS]), ...rows.map((r) => csvLine(ROSTER_COLUMNS.map((c) => r[c] ?? "")))].join("\n") + "\n";
}

/** The roster as roster.csv, members and former members alike. */
export const rosterCsv = (members: Member[]) => rowsToCsv(members.map(memberToRow));

/** Checks one member the way a roster.csv row is checked. Returns the member or the reasons it's refused. */
export function memberFromRow(row: Partial<RosterRow>): { member?: Member; errors: string[] } {
  const full = Object.fromEntries(ROSTER_COLUMNS.map((c) => [c, row[c] ?? ""])) as RosterRow;
  const { members, errors } = parseRoster(rowsToCsv([full]));
  return errors.length ? { errors: errors.map((e) => e.replace(/^line \d+: /, "")) } : { member: members[0], errors: [] };
}

export interface FieldChange {
  field: RosterColumn;
  before: string;
  after: string;
}

/** What differs between two versions of a member, column by column. */
export function memberChanges(before: Member | undefined, after: Member): FieldChange[] {
  const a = before ? memberToRow(before) : undefined;
  const b = memberToRow(after);
  return ROSTER_COLUMNS.filter((c) => c !== "member_number" && (a ? a[c] !== b[c] : b[c] !== "" && !((c === "recurring_dues" || c === "guest" || c === "officer") && b[c] === "no") && !(c === "status" && b[c] === "active")))
    .map((c) => ({ field: c, before: a?.[c] ?? "", after: b[c] }));
}

/** Who made a change: an officer, or "sync" for the old Sync roster from the Membership repo. */
export interface ChangedBy {
  username: string;
  name: string;
}

export const SYNC_USER: ChangedBy = { username: "sync", name: "Sync roster" };

/** The nightly check that keeps Honorary Life members paid through next year (see withDuesRules). */
export const DUES_RULES_USER: ChangedBy = { username: "dues-rules", name: "Paid ahead automatically" };

export const historyStatement = (by: ChangedBy, action: string, memberNumber: string, name: string, changes: unknown, ts = now()): Statement => [
  "INSERT INTO roster_changes (at, officer, officer_name, action, member_number, name, changes) VALUES (?, ?, ?, ?, ?, ?, ?)",
  [ts, by.username, by.name, action, memberNumber, name, JSON.stringify(changes)],
];

/** Once an officer changes the roster on the dashboard, the old Sync roster from the Membership repo is turned off. */
const DASHBOARD_FLAG: Statement = ["INSERT OR IGNORE INTO roster_settings (key, value) VALUES ('managed_in', 'dashboard')", []];

export async function rosterManagedInDashboard(db: DB): Promise<boolean> {
  return !!(await db.get("SELECT 1 AS yes FROM roster_settings WHERE key = 'managed_in' AND value = 'dashboard'"));
}

export interface SaveOptions {
  by: ChangedBy;
  /** What the history calls it: add, edit, dues, inactive, active, import, restore or sync. */
  action: string;
  /** Mark members who aren't in the list inactive (Sync roster and restoring a backup do). */
  deactivateMissing?: boolean;
  /** Extra statements to run in the same transaction, like removing a pending member. */
  also?: Statement[];
  /** The roster as the caller just read it in this request, so it isn't read and built again. */
  current?: Member[];
}

/**
 * Saves members in one transaction, records each change in the history, and marks the passes whose card content
 * changed so Wallet picks them up. Members are never deleted: a member left out (with deactivateMissing) is marked
 * inactive, which voids his cards.
 */
export async function saveMembers(db: DB, members: Member[], opts: SaveOptions): Promise<SyncResult> {
  const existing = new Map((opts.current ?? (await listMembers(db))).map((m) => [m.memberNumber, m]));
  const result: SyncResult = { added: 0, updated: 0, removed: 0, changed: [] };
  const ts = now();
  const at = new Date(ts * 1000);
  const stmts: Statement[] = [];
  for (const given of members) {
    const m = withDuesRules(given, at);
    const prev = existing.get(m.memberNumber);
    if (!prev) result.added++;
    else if (cardKey(prev) !== cardKey(m)) {
      result.updated++;
      result.changed.push(m.memberNumber);
    }
    if (!prev || cardKey(prev) !== cardKey(m)) {
      stmts.push([UPSERT, upsertArgs(m, ts)]);
      stmts.push(historyStatement(opts.by, prev ? opts.action : opts.action === "sync" ? "sync" : opts.action === "edit" ? "add" : opts.action, m.memberNumber, displayName(m), memberChanges(prev, m), ts));
    }
    existing.delete(m.memberNumber);
  }
  if (opts.deactivateMissing) {
    for (const gone of existing.values()) {
      if (gone.active) {
        stmts.push(["UPDATE members SET active = 0, updated_at = ? WHERE member_number = ?", [ts, gone.memberNumber]]);
        stmts.push(historyStatement(opts.by, opts.action, gone.memberNumber, displayName(gone), [{ field: "status", before: "active", after: "inactive" }], ts));
        result.removed++;
        result.changed.push(gone.memberNumber);
      }
    }
  }
  for (const n of result.changed) stmts.push(["UPDATE passes SET updated_at = ? WHERE member_number = ?", [ts, n]]);
  // The nightly dues check isn't an officer at the dashboard, so it leaves the old Sync roster as it was.
  if (opts.by.username !== SYNC_USER.username && opts.by.username !== DUES_RULES_USER.username) stmts.push(DASHBOARD_FLAG);
  stmts.push(...(opts.also ?? []));
  await db.batch(stmts);
  return result;
}

/**
 * Moves Honorary Life members to next year's paid-through (and their balances to $0) once a new year starts, or when
 * an older change left one behind. Runs nightly; a night with nothing to change only reads.
 * Returns the members whose cards changed, for refreshCards.
 */
export async function applyDuesRules(db: DB, at = new Date()): Promise<SyncResult> {
  const current = await listMembers(db);
  const putBackDone = await recurringPutBackDone(db);
  const putBack = putBackDone ? [] : await recurringPaidAheadToPutBack(db, current);
  const byNumber = new Map(putBack.map((m) => [m.memberNumber, m]));
  const due = current.map((m) => byNumber.get(m.memberNumber) ?? m).filter((m) => byNumber.has(m.memberNumber) || withDuesRules(m, at) !== m);
  const done: Statement[] = putBackDone ? [] : [PUT_BACK_DONE];
  if (!due.length) {
    if (done.length) await db.batch(done);
    return { added: 0, updated: 0, removed: 0, changed: [] };
  }
  return saveMembers(db, due, { by: DUES_RULES_USER, action: "dues", current, also: done });
}

/**
 * Once: puts back the paid-through years that the nightly check moved a year ahead for members on recurring dues, from
 * when it did that (Dec 2026). Only a year it moved and nobody has changed since goes back, and only for a member
 * still on recurring dues who isn't Honorary Life. His card is then good a year past the year put back.
 */
const PUT_BACK_KEY = "recurring_paid_ahead_put_back";
const PUT_BACK_DONE: Statement = [`INSERT OR IGNORE INTO roster_settings (key, value) VALUES ('${PUT_BACK_KEY}', 'yes')`, []];

async function recurringPutBackDone(db: DB): Promise<boolean> {
  return !!(await db.get(`SELECT 1 AS yes FROM roster_settings WHERE key = '${PUT_BACK_KEY}'`));
}

async function recurringPaidAheadToPutBack(db: DB, current: Member[]): Promise<Member[]> {
  // The last paid-through change for each member, oldest first so the last one read wins.
  const rows = await db.all<{ member_number: string; officer: string; changes: string }>(
    `SELECT member_number, officer, changes FROM roster_changes WHERE changes LIKE '%"dues_paid_through"%' ORDER BY at, id`);
  const last = new Map<string, { officer: string; before: string; after: string }>();
  for (const r of rows) {
    const f = (JSON.parse(r.changes) as FieldChange[]).find((c) => c.field === "dues_paid_through");
    if (f) last.set(r.member_number, { officer: r.officer, before: f.before, after: f.after });
  }
  return current.flatMap((m) => {
    const l = last.get(m.memberNumber);
    if (!l || l.officer !== DUES_RULES_USER.username || !m.recurringDues || m.memberClass === "L") return [];
    const before = Number(l.before);
    return String(m.duesPaidThrough) === l.after && Number.isInteger(before) && before > 0 && before < m.duesPaidThrough
      ? [{ ...m, duesPaidThrough: before }] : [];
  });
}

/**
 * Replaces the members table with the roster, in one transaction. Members missing from the
 * roster are marked inactive (not deleted) so their issued passes can be updated to show it.
 */
export function syncRoster(db: DB, members: Member[]): Promise<SyncResult> {
  return saveMembers(db, members, { by: SYNC_USER, action: "sync", deactivateMissing: true });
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
  | { ok: false; reason: "not_found" | "inactive" | "dues_unpaid"; member?: Member; numberHolder?: string };

/**
 * Member number + last name must both match the roster. numberHolder is the name of the member whose number it was, when
 * the last name didn't match or he's inactive, for the activity log only: never show it to whoever tried.
 */
export async function verifyMember(db: DB, memberNumber: string, lastName: string): Promise<VerifyOutcome> {
  const m = await getMember(db, memberNumber.replace(/\D/g, ""));
  if (!m) return { ok: false, reason: "not_found" };
  if (!sameText(m.lastName, lastName)) return { ok: false, reason: "not_found", numberHolder: displayName(m) };
  if (!m.active) return { ok: false, reason: "inactive", numberHolder: displayName(m) };
  if (!duesCurrent(m)) return { ok: false, reason: "dues_unpaid", member: m };
  return { ok: true, member: m };
}

// ---------- "I just paid my dues" ----------

/** Who the history names for a tap of "I just paid my dues": the member himself, in the app. */
export const memberInApp = (m: Member): ChangedBy => ({ username: "app", name: displayName(m) });

/**
 * A member who's behind can tap "I just paid my dues" in the app once for each year he owes, when the dashboard sets a
 * grace period. Guests pay their own council, so they never need it.
 */
export function canClaimDuesPaid(m: Member, at = new Date()): boolean {
  return m.active && !m.guest && graceDays() > 0 && !openDuesClaim(m) && !duesCurrent(m, at);
}

/** The end of the day, in the council's time zone, that the grace period after a tap at `at` runs to. */
export function duesClaimEnd(at = new Date()): Date {
  const parts = Object.fromEntries(
    zoneFormatter(config.council.timeZone, { year: "numeric", month: "numeric", day: "numeric" }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  return new Date(zonedToUtc(Number(parts.year), Number(parts.month), Number(parts.day) + graceDays() + 1, 0, 0, 0, config.council.timeZone).getTime() - 1000);
}

/**
 * Records his tap of "I just paid my dues": his card is good until the end of the grace period, and the passes he has
 * are marked changed so Wallet picks up the new date. The roster history shows officers who tapped it and when.
 * Returns him with the claim, or undefined when he can't claim (see canClaimDuesPaid).
 */
export async function claimDuesPaid(db: DB, m: Member, at = new Date()): Promise<Member | undefined> {
  if (!canClaimDuesPaid(m, at)) return undefined;
  const ts = Math.floor(at.getTime() / 1000);
  const claim: DuesClaim = { claimedAt: ts, until: Math.floor(duesClaimEnd(at).getTime() / 1000), paidThrough: m.duesPaidThrough };
  await db.batch([
    ["UPDATE members SET dues_claimed_at = ?, dues_claim_until = ?, dues_claim_paid_through = ? WHERE member_number = ?",
      [claim.claimedAt, claim.until, claim.paidThrough, m.memberNumber]],
    ["UPDATE passes SET updated_at = ? WHERE member_number = ?", [ts, m.memberNumber]],
    historyStatement(memberInApp(m), "dues claim", m.memberNumber, displayName(m), [], ts),
  ]);
  return { ...m, duesClaim: claim };
}

export async function createSession(db: DB, memberNumber: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.run("INSERT INTO sessions (token_hash, member_number, created_at) VALUES (?, ?, ?)", sha256(token), memberNumber, now());
  return token;
}

export async function memberForSession(db: DB, token: string | undefined): Promise<Member | undefined> {
  if (!token) return undefined;
  const r = await db.get<{ member_number: string }>("SELECT member_number FROM sessions WHERE token_hash = ?", sha256(token));
  return r ? getMember(db, r.member_number) : undefined;
}

export async function deleteSession(db: DB, token: string): Promise<void> {
  await db.run("DELETE FROM sessions WHERE token_hash = ?", sha256(token));
}
