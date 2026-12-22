import { type DB, type SqlArg } from "./db.js";
import { currentDuesYear, duesCurrent, memberFromDbRow, type Member } from "./roster.js";

export interface RosterFilters {
  q: string;
  group: string;
  number: string;
  name: string;
  degree: string;
  type: string;
  class: string;
  since: string;
  paid: string;
  recurring: string;
  balance: string;
  wallet: string;
  sort: number;
  dir: "asc" | "desc";
  page: number;
  size: number;
}

/**
 * Whether a member's card is in Apple Wallet (a device registered it, and Apple tells the server when it's removed) or
 * in Google Wallet (he started Add to Google Wallet; Google doesn't say whether he finished).
 */
const IN_APPLE = `EXISTS (SELECT 1 FROM passes wp JOIN pass_registrations wr ON wr.serial = wp.serial WHERE wp.member_number = members.member_number)`;
const IN_GOOGLE = `EXISTS (SELECT 1 FROM passes wp WHERE wp.member_number = members.member_number AND wp.google_saved = 1)`;

const SORT_COLUMNS = [
  "CAST(member_number AS INTEGER)",
  "lower(last_name || ' ' || first_name || ' ' || middle_initial || ' ' || suffix)",
  "degree",
  `CASE
    WHEN member_type IN ('A', 'D') THEN 'Associate'
    WHEN member_type = 'I' THEN 'Insurance'
    WHEN member_type IS NULL THEN ''
    ELSE member_type
  END`,
  `CASE
    WHEN member_class = 'R' THEN 'Regular'
    WHEN member_class = 'H' THEN 'Honorary'
    WHEN member_class = 'L' THEN 'Honorary Life'
    WHEN member_class IS NULL THEN ''
    ELSE member_class
  END`,
  "NULLIF(substr(first_degree_date, 1, 4), '')",
  "CASE WHEN guest = 1 THEN NULL ELSE dues_paid_through END",
  "recurring_dues",
  "dues_assessment_balance",
  `CASE WHEN ${IN_APPLE} AND ${IN_GOOGLE} THEN 'Apple and Google' WHEN ${IN_APPLE} THEN 'Apple' WHEN ${IN_GOOGLE} THEN 'Google' ELSE '' END`,
] as const;

/** The Type and Class columns, named as the roster shows them (an A or D member is Associate, R is Regular, H is Honorary). */
export const TYPE_NAME = SORT_COLUMNS[3];
export const CLASS_NAME = SORT_COLUMNS[4];

export function rosterFilters(params: Record<string, string | undefined>): RosterFilters {
  const integer = (value: string | undefined, fallback: number) => {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : fallback;
  };

  const sort = Number(params.sort);

  return {
    q: (params.q ?? "").trim().slice(0, 100),
    group: params.group ?? "",
    number: (params.number ?? "").trim().slice(0, 30),
    name: (params.name ?? "").trim().slice(0, 100),
    degree: params.degree ?? "",
    type: params.type ?? "",
    class: params.class ?? "",
    since: (params.since ?? "").trim().slice(0, 30),
    paid: params.paid ?? "",
    recurring: params.recurring ?? "",
    balance: params.balance ?? "",
    wallet: params.wallet ?? "",
    sort: Number.isInteger(sort) && sort >= 0 && sort < SORT_COLUMNS.length ? sort : 1,
    dir: params.dir === "desc" ? "desc" : "asc",
    page: integer(params.page, 1),
    size: Number.isSafeInteger(Number(params.size)) && Number(params.size) >= 1 && Number(params.size) <= 100
      ? Number(params.size)
      : 10,
  };
}

function duesBehindThrough(): number {
  let firstCurrentYear = currentDuesYear();

  while (
    firstCurrentYear > 1800 &&
    duesCurrent({ active: true, guest: false, duesPaidThrough: firstCurrentYear - 1 })
  ) {
    firstCurrentYear--;
  }

  return firstCurrentYear - 1;
}

export function rosterWhere(filters: RosterFilters): { sql: string; args: SqlArg[] } {
  const conditions: string[] = [];
  const args: SqlArg[] = [];

  switch (filters.group) {
    case "inactive":
      conditions.push("active = 0");
      break;
    case "member":
      conditions.push("active = 1 AND guest = 0");
      break;
    case "guest":
      conditions.push("active = 1 AND guest = 1");
      break;
    case "officer":
      conditions.push("active = 1 AND guest = 0 AND officer = 1");
      break;
    case "behind":
      // A member on recurring dues has a card good a year past his paid-through year (see paidValidUntil).
      conditions.push("active = 1 AND guest = 0 AND dues_paid_through + recurring_dues <= ?");
      args.push(duesBehindThrough());
      break;
    case "owes":
      conditions.push("active = 1 AND guest = 0 AND COALESCE(dues_assessment_balance, 0) > 0");
      break;
    case "fourth":
      conditions.push("active = 1 AND degree = 4");
      break;
    case "recurring":
      conditions.push("active = 1 AND guest = 0 AND recurring_dues = 1");
      break;
    default:
      conditions.push("active = 1");
      break;
  }

  if (filters.q) {
    conditions.push(`instr(lower(
      member_number || ' ' || first_name || ' ' || middle_initial || ' ' ||
      last_name || ' ' || suffix || ' ' || clergy_status || ' ' ||
      council_number || ' ' || degree || ' ' || ${TYPE_NAME} || ' ' || ${CLASS_NAME} || ' ' ||
      first_degree_date || ' ' || dues_paid_through || ' ' ||
      recurring_dues ||
      CASE WHEN recurring_dues = 1 THEN ' Yes' ELSE '' END || ' ' ||
      COALESCE(dues_assessment_balance, '') || ' ' ||
      CASE
        WHEN dues_assessment_balance IS NULL THEN ''
        WHEN dues_assessment_balance > 0
          THEN printf('$%.2f owed', abs(dues_assessment_balance))
        WHEN dues_assessment_balance < 0
          THEN printf('$%.2f credit', abs(dues_assessment_balance))
        ELSE '$0.00'
      END || ' ' ||
      CASE WHEN guest = 1 THEN 'Guest, Council ' || council_number ELSE '' END ||
      ' ' || officer_title || ' ' || assembly_officer_title
    ), lower(?)) > 0`);
    args.push(filters.q);
  }

  if (filters.number) {
    const number = filters.number.replace(/\s/g, "");
    conditions.push("substr(member_number, 1, length(?)) = ?");
    args.push(number, number);
  }

  if (filters.name) {
    conditions.push(`instr(lower(
      last_name || ' ' || first_name || ' ' || middle_initial || ' ' || suffix
    ), lower(?)) > 0`);
    args.push(filters.name);
  }

  if (/^[1-4]$/.test(filters.degree)) {
    conditions.push("degree = ?");
    args.push(Number(filters.degree));
  }

  if (filters.type) {
    conditions.push(`${TYPE_NAME} = ?`);
    args.push(filters.type === "(none)" ? "" : filters.type);
  }

  if (filters.class) {
    conditions.push(`${CLASS_NAME} = ?`);
    args.push(filters.class === "(none)" ? "" : filters.class);
  }

  if (filters.since) {
    const range = filters.since.match(/^(\d{4})\s*(?:-|to)\s*(\d{4})$/i);
    if (range) {
      conditions.push("substr(first_degree_date, 1, 4) BETWEEN ? AND ?");
      args.push(range[1], range[2]);
    } else {
      conditions.push("substr(first_degree_date, 1, length(?)) = ?");
      args.push(filters.since, filters.since);
    }
  }

  if (/^\d{4}$/.test(filters.paid)) {
    conditions.push("guest = 0 AND dues_paid_through = ?");
    args.push(Number(filters.paid));
  }

  if (filters.recurring === "yes" || filters.recurring === "no") {
    conditions.push("recurring_dues = ?");
    args.push(filters.recurring === "yes" ? 1 : 0);
  }

  if (filters.balance === "owes") {
    conditions.push("COALESCE(dues_assessment_balance, 0) > 0");
  } else if (filters.balance === "zero") {
    conditions.push("dues_assessment_balance <= 0");
  } else if (filters.balance === "none") {
    conditions.push("dues_assessment_balance IS NULL");
  }

  switch (filters.wallet) {
    case "apple":
      conditions.push(IN_APPLE);
      break;
    case "google":
      conditions.push(IN_GOOGLE);
      break;
    case "both":
      conditions.push(`${IN_APPLE} AND ${IN_GOOGLE}`);
      break;
    case "either":
      conditions.push(`(${IN_APPLE} OR ${IN_GOOGLE})`);
      break;
    case "none":
      conditions.push(`NOT ${IN_APPLE} AND NOT ${IN_GOOGLE}`);
      break;
  }

  return { sql: conditions.join(" AND "), args };
}

export interface RosterOptions {
  activeMembers: number;
  guests: number;
  types: string[];
  classes: string[];
  paidYears: number[];
}

export async function queryRosterOptions(db: DB): Promise<RosterOptions> {
  const [counts, types, classes, years] = await Promise.all([
    db.get<{ activeMembers: number; guests: number }>(
      `SELECT
         SUM(CASE WHEN active = 1 AND guest = 0 THEN 1 ELSE 0 END) AS activeMembers,
         SUM(CASE WHEN active = 1 AND guest = 1 THEN 1 ELSE 0 END) AS guests
       FROM members`,
    ),
    db.all<{ value: string }>(`SELECT DISTINCT ${TYPE_NAME} AS value FROM members ORDER BY value`),
    db.all<{ value: string }>(`SELECT DISTINCT ${CLASS_NAME} AS value FROM members ORDER BY value`),
    db.all<{ year: number }>(
      `SELECT DISTINCT dues_paid_through AS year
       FROM members
       WHERE guest = 0
       ORDER BY year DESC`,
    ),
  ]);

  return {
    activeMembers: Number(counts?.activeMembers ?? 0),
    guests: Number(counts?.guests ?? 0),
    types: types.map((row) => row.value ?? ""),
    classes: classes.map((row) => row.value ?? ""),
    paidYears: years.map((row) => Number(row.year)),
  };
}

/** Where a member's card is: Apple Wallet, Google Wallet (started), both or neither. */
export interface WalletUse {
  apple: boolean;
  google: boolean;
}

export interface RosterPage {
  members: Member[];
  /** By member number, for the members on this page. */
  wallets: Map<string, WalletUse>;
  total: number;
  page: number;
  size: number;
  pages: number;
}

function rosterOrderBy(filters: RosterFilters): string {
  const expression = SORT_COLUMNS[filters.sort];
  const direction = filters.dir.toUpperCase();

  return `
    CASE WHEN ${expression} IS NULL OR CAST(${expression} AS TEXT) = '' THEN 1 ELSE 0 END ASC,
    ${expression} ${direction},
    last_name ASC, first_name ASC, member_number ASC
  `;
}

export async function queryRoster(db: DB, filters: RosterFilters): Promise<RosterPage> {
  const where = rosterWhere(filters);
  const count = await db.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM members WHERE ${where.sql}`,
    ...where.args,
  );

  const total = Number(count?.total ?? 0);
  const pages = Math.max(1, Math.ceil(total / filters.size));
  const page = Math.min(filters.page, pages);
  const offset = (page - 1) * filters.size;
  const orderBy = rosterOrderBy(filters);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT *, ${IN_APPLE} AS wallet_apple, ${IN_GOOGLE} AS wallet_google FROM members
     WHERE ${where.sql}
     ORDER BY ${orderBy},
       last_name ASC, first_name ASC, member_number ASC
     LIMIT ? OFFSET ?`,
    ...where.args,
    filters.size,
    offset,
  );

  const wallets = new Map(rows.map((r) => [String(r.member_number), { apple: Number(r.wallet_apple) === 1, google: Number(r.wallet_google) === 1 }]));
  return { members: rows.map(memberFromDbRow), wallets, total, page, size: filters.size, pages };
}

export async function listFilteredRoster(db: DB, filters: RosterFilters): Promise<Member[]> {
  const where = rosterWhere(filters);
  const rows = await db.all(
    `SELECT * FROM members
     WHERE ${where.sql}
     ORDER BY ${rosterOrderBy(filters)}`,
    ...where.args,
  );
  return rows.map(memberFromDbRow);
}
