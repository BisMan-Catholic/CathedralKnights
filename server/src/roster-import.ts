/**
 * Importing a roster file on the dashboard: the KofC member export, or a roster.csv (a download or a nightly
 * backup). Rows are matched to the roster by member number. A file only changes the columns it has, so the
 * council's own columns (like recurring dues) stay as they are. Nothing is saved until an officer who may import presses Apply.
 */
import { config } from "./config.js";
import {
  currentDuesYear, displayName, memberChanges, memberToRow, parseCsv, parseRoster, ROSTER_COLUMNS, rowsToCsv,
  type FieldChange, type Member, type RosterColumn, type RosterRow, withDuesRules,
} from "./roster.js";

/** Header names seen in roster files, lowercased with anything but letters and digits turned into "_". */
const ALIASES: Record<string, RosterColumn> = {
  member_number: "member_number", member_no: "member_number", member: "member_number", membership_number: "member_number",
  member_id: "member_number", mbr_no: "member_number", mbr_number: "member_number", member_num: "member_number",
  first_name: "first_name", first: "first_name", firstname: "first_name", given_name: "first_name",
  middle_initial: "middle_initial", middle_name: "middle_initial", middle: "middle_initial", mi: "middle_initial",
  last_name: "last_name", last: "last_name", lastname: "last_name", surname: "last_name",
  suffix: "suffix", name_suffix: "suffix",
  degree: "degree", current_degree: "degree", highest_degree: "degree",
  council_number: "council_number", council: "council_number", council_no: "council_number",
  assembly_number: "assembly_number", assembly: "assembly_number", assembly_no: "assembly_number",
  dues_paid_through: "dues_paid_through", paid_through: "dues_paid_through",
  status: "status",
  recurring_dues: "recurring_dues",
  guest: "guest",
  officer: "officer",
  officer_title: "officer_title", title: "officer_title", office: "officer_title",
  assembly_officer_title: "assembly_officer_title", assembly_office: "assembly_officer_title", assembly_title: "assembly_officer_title",
  dues_assessment_balance: "dues_assessment_balance", dues_balance: "dues_assessment_balance", balance: "dues_assessment_balance",
  member_type: "member_type", membership_type: "member_type",
  member_class: "member_class", membership_class: "member_class",
  years_of_service_council: "years_of_service_council", years_of_service: "years_of_service_council", council_years_of_service: "years_of_service_council",
  years_of_continuous_service_council: "years_of_service_council",
  first_degree_date: "first_degree_date", "1st_degree_date": "first_degree_date", first_degree: "first_degree_date",
  fourth_degree_date: "fourth_degree_date", "4th_degree_date": "fourth_degree_date", fourth_degree: "fourth_degree_date",
  years_of_service_assembly: "years_of_service_assembly", assembly_years_of_service: "years_of_service_assembly",
  years_of_continuous_service_assembly: "years_of_service_assembly",
  clergy_status: "clergy_status", clergy: "clergy_status", clergy_title: "clergy_status",
};

export const normalizeHeader = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** The degree each date column stands for, as headers normalize: the fraternal extract has a date for each degree. */
const DEGREE_DATE_HEADERS: Record<string, number> = {
  "1st_degree_date": 1, first_degree_date: 1, "2nd_degree_date": 2, second_degree_date: 2,
  "3rd_degree_date": 3, third_degree_date: 3, "4th_degree_date": 4, fourth_degree_date: 4,
};

const DEGREE_WORDS: Record<string, string> = { first: "1", second: "2", third: "3", fourth: "4" };

/** "3rd", "Third Degree" or "3" → "3". Anything else stays as it is, for the roster check to refuse. */
function cleanDegree(s: string): string {
  const t = s.trim().toLowerCase();
  const digit = t.match(/^([1-4])(st|nd|rd|th)?(\s+degree)?$/);
  if (digit) return digit[1];
  const word = t.match(/^(first|second|third|fourth)(\s+degree)?$/);
  return word ? DEGREE_WORDS[word[1]] : s.trim();
}

/**
 * The year dues are paid through. The billing extract gives the last day of that year ("12-31-2026"), the member
 * export and roster.csv just the year.
 */
function paidThroughYear(s: string): string {
  const t = s.trim();
  const us = t.match(/^\d{1,2}[-/]\d{1,2}[-/](\d{4})$/);
  const iso = t.match(/^(\d{4})-\d{1,2}-\d{1,2}$/);
  return us?.[1] ?? iso?.[1] ?? t;
}

/** A roster file read into rows that hold only the columns the file has. */
export interface ImportFile {
  rows: Partial<RosterRow>[];
  /** The roster columns the file has. */
  columns: RosterColumn[];
  /** Headers the roster doesn't keep (like addresses). They're dropped, never stored. */
  ignored: string[];
  errors: string[];
  /**
   * True when the file has no degree column and each row's degree came from its highest degree date, as in the
   * fraternal extract. Such a degree only ever raises a member's degree, since an old record can be missing a date.
   */
  degreeFromDates?: boolean;
}

export function readImportFile(text: string): ImportFile {
  const table = parseCsv(text);
  if (!table.length) return { rows: [], columns: [], ignored: [], errors: ["The file is empty."] };
  const header = table[0];
  const map: (RosterColumn | undefined)[] = header.map((h) => ALIASES[normalizeHeader(h)]);
  const columns = [...new Set(map.filter((c): c is RosterColumn => !!c))];
  // Without a degree column, the degree comes from the highest degree date the row has.
  const degreeDates: (number | undefined)[] = header.map((h) => DEGREE_DATE_HEADERS[normalizeHeader(h)]);
  const degreeFromDates = !columns.includes("degree") && degreeDates.some(Boolean);
  if (degreeFromDates) columns.push("degree");
  const ignored = header.filter((h, i) => !map[i] && !(degreeFromDates && degreeDates[i]) && h.trim()).map((h) => h.trim());
  const errors: string[] = [];
  if (!columns.includes("member_number")) errors.push("The file needs a member number column.");
  const seen = new Set<string>();
  const rows: Partial<RosterRow>[] = [];
  table.slice(1).forEach((cells, i) => {
    const row: Partial<RosterRow> = {};
    map.forEach((col, j) => {
      if (!col || row[col]) return;
      let v = (cells[j] ?? "").trim();
      if (col === "member_number") v = v.replace(/[\s-]/g, "");
      if (col === "middle_initial") v = v.replace(/\.$/, "").slice(0, 1);
      if (col === "degree") v = cleanDegree(v);
      if (col === "dues_paid_through") v = paidThroughYear(v);
      row[col] = v;
    });
    if (degreeFromDates) {
      const highest = Math.max(0, ...degreeDates.map((d, j) => (d && (cells[j] ?? "").trim() ? d : 0)));
      row.degree = highest ? String(highest) : "";
    }
    const n = row.member_number ?? "";
    if (columns.includes("member_number")) {
      if (!n) errors.push(`Line ${i + 2}: no member number.`);
      else if (seen.has(n)) errors.push(`Line ${i + 2}: member number ${n} is in the file twice.`);
    }
    seen.add(n);
    rows.push(row);
  });
  return degreeFromDates ? { rows, columns, ignored, errors, degreeFromDates } : { rows, columns, ignored, errors };
}

export interface ImportChange {
  member: Member;
  name: string;
  changes: FieldChange[];
}

export interface ImportPlan {
  added: ImportChange[];
  changed: ImportChange[];
  unchanged: number;
  /** Active members (not guests) the file doesn't have. They're marked inactive only if the officer ticks the box. */
  missing: Member[];
  /** New members whose file gave no paid-through year; they're added as behind on dues. */
  noDuesYear: string[];
  errors: string[];
}

/** Compares a file with the roster as it is now. */
export function planImport(current: Member[], file: ImportFile): ImportPlan {
  const byNumber = new Map(current.map((m) => [m.memberNumber, m]));
  const plan: ImportPlan = { added: [], changed: [], unchanged: 0, missing: [], noDuesYear: [], errors: [...file.errors] };
  if (plan.errors.length) return plan;
  const inFile = new Set<string>();
  // Every row is checked in one pass of the roster parser, not one pass per row, to stay inside the Worker's CPU limit.
  // A row that repeats what's on the roster word for word is left out of the parse altogether.
  const newYear = String(currentDuesYear() - 1);
  const same = new Set<number>();
  // Only the file's own columns can differ from the roster, so only they are compared, and a full row is built
  // just for the rows that change something.
  const merged: (RosterRow | undefined)[] = file.rows.map((row, i) => {
    const n = row.member_number!;
    inFile.add(n);
    const prev = byNumber.get(n);
    const base: Partial<RosterRow> = prev
      ? memberToRow(prev)
      : { status: "active", recurring_dues: "no", council_number: config.council.number, degree: "1", dues_paid_through: newYear };
    const out: Partial<RosterRow> = { ...base };
    let differs = !prev;
    for (const c of file.columns) {
      if (c === "degree" && file.degreeFromDates && prev) {
        // A degree worked out from the dates only raises his degree; no dates leave it as it is.
        if (Number(row.degree) > prev.degree) out.degree = row.degree;
        if ((out.degree ?? "") !== (base.degree ?? "")) differs = true;
        continue;
      }
      // A blank cell clears the field, except where it would leave a new member without a default, or a member on
      // the roster without the paid-through year the roster needs: the billing extract leaves it blank for a member
      // who hasn't paid in years, and he keeps the year he's paid through.
      const keep = row[c] === "" && !!base[c] && (prev === undefined || c === "dues_paid_through");
      if (row[c] !== undefined && !keep) out[c] = row[c];
      if ((out[c] ?? "") !== (base[c] ?? "")) differs = true;
    }
    if (!differs) {
      same.add(i);
      return undefined;
    }
    const full = {} as RosterRow;
    for (const c of ROSTER_COLUMNS) full[c] = out[c] ?? "";
    return full;
  });
  const toParse = merged.map((_, i) => i).filter((i) => !same.has(i));
  const parsedRows = parseRoster(rowsToCsv(toParse.map((i) => merged[i]!)));
  // Back to the file's own row numbers.
  const parsed = { members: [] as (Member | undefined)[], errors: parsedRows.errors.map((e) => e.replace(/^line (\d+):/, (_, l) => `line ${toParse[Number(l) - 2] + 2}:`)) };
  toParse.forEach((i, k) => { parsed.members[i] = parsedRows.members[k]; });
  const errorsByRow = new Map<number, string[]>();
  for (const e of parsed.errors) {
    const m = /^line (\d+): (.*)$/.exec(e);
    if (!m) { plan.errors.push(e); continue; }
    const i = Number(m[1]) - 2;
    errorsByRow.set(i, [...(errorsByRow.get(i) ?? []), m[2]]);
  }
  file.rows.forEach((row, i) => {
    const n = row.member_number!;
    const prev = byNumber.get(n);
    const errors = errorsByRow.get(i);
    if (errors) {
      plan.errors.push(...errors.map((e) => `Line ${i + 2} (${[row.first_name, row.last_name].filter(Boolean).join(" ") || n}): ${e}`));
      return;
    }
    if (same.has(i)) {
      plan.unchanged++;
      return;
    }
    // Saving keeps Honorary Life and recurring-dues members paid ahead, so the preview shows what will really change.
    const member = withDuesRules(parsed.members[i]!);
    const changes = memberChanges(prev, member);
    if (!prev) {
      plan.added.push({ member, name: displayName(member), changes });
      if (!row.dues_paid_through) plan.noDuesYear.push(displayName(member));
    } else if (changes.length) plan.changed.push({ member, name: displayName(member), changes });
    else plan.unchanged++;
  });
  // Guests belong to other councils, so they're never in this council's file and never offered for marking inactive.
  plan.missing = current.filter((m) => m.active && !m.guest && !inFile.has(m.memberNumber));
  return plan;
}
