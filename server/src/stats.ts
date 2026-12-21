/**
 * Counts for the officer dashboard's Overview: the roster, Wallet cards, the app and Tap to Join. Everything here is a
 * count of what the server already stores; nothing tracks visits or what a member opens.
 */
import { config } from "./config.js";
import type { DB } from "./db.js";
import { memberClassName, memberTypeName } from "./passes/membership.js";
import { cardName, currentDuesYear, DUES_RULES_USER, duesClaimFromRow, duesCurrent, openDuesClaim, paidValidUntil, type Member } from "./roster.js";
import { esc } from "./util/html.js";
import { zonedToUtc, zoneFormatter } from "./util/time.js";

export type Counts = [label: string, n: number][];

type DashboardMember = Pick<Member,
  | "memberNumber" | "firstName" | "middleInitial" | "lastName" | "suffix"
  | "degree" | "duesPaidThrough" | "active" | "recurringDues"
  | "clergyTitle" | "memberType" | "memberClass" | "firstDegreeDate"
  | "yearsOfServiceCouncil" | "duesAssessmentBalance" | "guest" | "duesClaim"
>;

type DashboardMemberRow = {
  memberNumber: string | number;
  firstName: string | null;
  middleInitial: string | null;
  lastName: string | null;
  suffix: string | null;
  degree: string | number;
  duesPaidThrough: string | number;
  active: string | number;
  recurringDues: string | number;
  clergyTitle: string | null;
  memberType: string | null;
  memberClass: string | null;
  firstDegreeDate: string | null;
  yearsOfServiceCouncil: string | number | null;
  duesAssessmentBalance: string | number | null;
  guest: string | number | null;
  dues_claimed_at: string | number | null;
  dues_claim_until: string | number | null;
  dues_claim_paid_through: string | number | null;
};

/** Counts each label, keeping the order given by `order` (labels not in it come after, in first-seen order). */
function tally(values: string[], order: string[] = []): Counts {
  const m = new Map<string, number>(order.map((k) => [k, 0]));
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m].filter(([, n]) => n > 0);
}

const NOT_LISTED = "Not listed";
const ordinal = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"} degree`;

function serviceBucket(y: number | null): string {
  if (y == null) return NOT_LISTED;
  if (y < 5) return "Under 5 years";
  if (y < 10) return "5 to 9 years";
  if (y < 20) return "10 to 19 years";
  if (y < 30) return "20 to 29 years";
  return "30 years or more";
}

const count = async (db: DB, sql: string) => (await db.get<{ n: number }>(sql))?.n ?? 0;

export async function dashboardStats(db: DB, at = new Date()) {
  const rows = await db.all<DashboardMemberRow>(`
    SELECT
      member_number AS memberNumber,
      first_name AS firstName,
      middle_initial AS middleInitial,
      last_name AS lastName,
      suffix,
      degree,
      dues_paid_through AS duesPaidThrough,
      active,
      recurring_dues AS recurringDues,
      clergy_status AS clergyTitle,
      member_type AS memberType,
      member_class AS memberClass,
      first_degree_date AS firstDegreeDate,
      years_of_service_council AS yearsOfServiceCouncil,
      dues_assessment_balance AS duesAssessmentBalance,
      guest,
      dues_claimed_at,
      dues_claim_until,
      dues_claim_paid_through
    FROM members
    WHERE active = 1
    ORDER BY last_name, first_name
  `);

  const everyone: DashboardMember[] = rows.map((r) => ({
    memberNumber: String(r.memberNumber),
    firstName: String(r.firstName ?? ""),
    middleInitial: String(r.middleInitial ?? ""),
    lastName: String(r.lastName ?? ""),
    suffix: String(r.suffix ?? ""),
    degree: Number(r.degree),
    duesPaidThrough: Number(r.duesPaidThrough),
    active: Number(r.active) === 1,
    recurringDues: Number(r.recurringDues) === 1,
    clergyTitle: String(r.clergyTitle ?? ""),
    memberType: String(r.memberType ?? ""),
    memberClass: String(r.memberClass ?? ""),
    firstDegreeDate: String(r.firstDegreeDate ?? ""),
    yearsOfServiceCouncil: r.yearsOfServiceCouncil == null ? null : Number(r.yearsOfServiceCouncil),
    duesAssessmentBalance: r.duesAssessmentBalance == null ? null : Number(r.duesAssessmentBalance),
    guest: Number(r.guest ?? 0) === 1,
    duesClaim: duesClaimFromRow(r),
  }));

  // Guests are Knights of other councils: they have cards, but aren't counted as members here.
  const members = everyone.filter((m) => !m.guest);
  const year = currentDuesYear(at);
  const current = members.filter((m) => duesCurrent(m, at));
  const paid = current.filter((m) => m.duesPaidThrough >= year).length;
  // Behind, with the card good for the grace period because he tapped "I just paid my dues" in the app.
  const saidPaid = current.filter((m) => openDuesClaim(m) && at.getTime() > paidValidUntil(m).getTime()).length;
  // Paid through last year, with the card still good in the dues grace period (Settings tab): not counted as behind.
  const inGrace = current.length - paid - saidPaid;
  const balances = members.map((m) => m.duesAssessmentBalance ?? 0);
  const decades = members
    .map((m) => (/^\d{4}/.test(m.firstDegreeDate) ? `${Math.floor(Number(m.firstDegreeDate.slice(0, 4)) / 10) * 10}s` : NOT_LISTED))
    .sort((a, b) => (a === NOT_LISTED ? 1 : b === NOT_LISTED ? -1 : a.localeCompare(b)));

  // Tap to Join requests per month for the last 12 months, in the council's time zone. Each month's start is worked
  // out once, so sorting thousands of history rows into months needs no date formatting per row.
  const tz = config.council.timeZone;
  const monthLabel = zoneFormatter(tz, { month: "short", year: "numeric" });
  const nowParts = zoneFormatter(tz, { year: "numeric", month: "numeric" }).formatToParts(at);
  const nowYear = Number(nowParts.find((p) => p.type === "year")?.value);
  const nowMonth = Number(nowParts.find((p) => p.type === "month")?.value);
  const months: string[] = [];
  const starts: number[] = []; // 13 starts, in seconds: the first shown month's through the month after this one
  for (let k = 11; k >= -1; k--) {
    const first = new Date(Date.UTC(nowYear, nowMonth - 1 - k, 1));
    starts.push(Math.floor(zonedToUtc(first.getUTCFullYear(), first.getUTCMonth() + 1, 1, 0, 0, 0, tz).getTime() / 1000));
    if (k >= 0) months.push(monthLabel.format(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 15, 12))));
  }
  /** The shown month a time (in seconds) falls in, or -1 outside the last 12 months. */
  const monthIndex = (sec: number) => {
    if (sec < starts[0] || sec >= starts[12]) return -1;
    let i = 0;
    while (sec >= starts[i + 1]) i++;
    return i;
  };
  const since = starts[0];

  // Dues behind, by how many years of dues are owed.
  const behindBy = members.filter((m) => !duesCurrent(m, at)).map((m) => year - m.duesPaidThrough);
  const duesStatus: Counts = [
    [`Paid for ${year} or later`, paid],
    ["Owes 1 year", behindBy.filter((n) => n <= 1).length],
    ["Owes 2 years or more", behindBy.filter((n) => n >= 2).length],
  ];

  // Dues recorded and balances paid down per month, from the roster's change history (dashboard edits and imports).
  // Only changes that touch dues or a balance are read and parsed. The nightly move of Honorary Life and recurring
  // members to next year isn't money coming in, so it's left out.
  const changes = await db.all<{ at: number; changes: string }>(
    `SELECT at, changes FROM roster_changes WHERE at >= ? AND action <> 'sync' AND officer <> '${DUES_RULES_USER.username}'
       AND (changes LIKE '%"dues_paid_through"%' OR changes LIKE '%"dues_assessment_balance"%') ORDER BY at`,
    since,
  );
  const duesMonths = new Map<string, number>(), paidDown = new Map<string, number>();
  for (const ch of changes) {
    const i = monthIndex(ch.at);
    if (i < 0) continue;
    const k = months[i];
    for (const f of JSON.parse(ch.changes) as { field: string; before: string; after: string }[]) {
      if (f.field === "dues_paid_through" && f.before && Number(f.after) > Number(f.before)) duesMonths.set(k, (duesMonths.get(k) ?? 0) + 1);
      if (f.field === "dues_assessment_balance" && f.before !== "") {
        const drop = Number(f.before) - (f.after === "" ? 0 : Number(f.after));
        if (drop > 0) paidDown.set(k, (paidDown.get(k) ?? 0) + drop);
      }
    }
  }
  const firstChange = await count(db, "SELECT MIN(at) AS n FROM roster_changes WHERE action <> 'sync'");
  const startMonth = firstChange ? monthIndex(firstChange) : -1;
  const trendMonths = firstChange ? months.slice(Math.max(startMonth, 0)) : [];
  const duesByMonth: Counts = trendMonths.map((k) => [k, duesMonths.get(k) ?? 0]);
  const paidDownByMonth: [string, number][] = trendMonths.map((k) => [k, Math.round((paidDown.get(k) ?? 0) * 100) / 100]);

  // Share of active members using each part of the app.
  const active = (sql: string) => count(db, `SELECT COUNT(DISTINCT t.member_number) AS n FROM ${sql} JOIN members m ON m.member_number = t.member_number AND m.active = 1 AND m.guest = 0`);
  const adoption: Counts = [
    ["Wallet card added", await active("passes t")],
    ["Apple Wallet card on a phone", await active("(SELECT p.member_number FROM passes p JOIN pass_registrations r ON r.serial = p.serial) t")],
    ["Google Wallet card started", await active("(SELECT member_number FROM passes WHERE google_saved = 1) t")],
    ["Signed in to the app", await active("sessions t")],
    ["Notifications on", await active("app_devices t")],
  ];

  // 25, 50 and 75 years since the First Degree, this year and next.
  const milestones = members
    .filter((m) => /^\d{4}/.test(m.firstDegreeDate))
    .map((m) => ({ m, years: year - Number(m.firstDegreeDate.slice(0, 4)) }))
    .flatMap(({ m, years }) => [0, 1].filter((ahead) => [25, 50, 75].includes(years + ahead))
      .map((ahead) => ({ number: m.memberNumber, name: cardName(m), years: years + ahead, year: year + ahead, date: m.firstDegreeDate })))
    .sort((a, b) => a.year - b.year || a.date.slice(5).localeCompare(b.date.slice(5)) || a.name.localeCompare(b.name));

  // Everyone with a balance, highest first, for the Overview's Who owes dues list.
  const owes = members
    .filter((m) => (m.duesAssessmentBalance ?? 0) > 0)
    .map((m) => ({ number: m.memberNumber, name: cardName(m), balance: m.duesAssessmentBalance ?? 0, paidThrough: m.duesPaidThrough }))
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));

  return {
    year,
    owes,
    guests: everyone.length - members.length,
    duesStatus,
    duesByMonth,
    paidDownByMonth,
    trendSince: firstChange,
    adoption,
    milestones,
    members: members.length,
    paid,
    inGrace,
    saidPaid,
    behind: members.length - current.length,
    fourth: members.filter((m) => m.degree === 4).length,
    recurring: members.filter((m) => m.recurringDues).length,
    clergy: members.filter((m) => m.clergyTitle).length,
    owed: balances.filter((b) => b > 0).reduce((a, b) => a + b, 0),
    owing: balances.filter((b) => b > 0).length,
    credit: Math.abs(balances.filter((b) => b < 0).reduce((a, b) => a + b, 0)),
    lastSync: await count(db, "SELECT MAX(updated_at) AS n FROM members"),
    byDegree: tally(members.map((m) => ordinal(m.degree)), [1, 2, 3, 4].map(ordinal)),
    byType: tally(members.map((m) => (m.memberType ? memberTypeName(m.memberType) : NOT_LISTED)), ["Associate", "Insurance"]),
    byClass: tally(members.map((m) => (m.memberClass && m.memberClass !== "R" ? memberClassName(m.memberClass) : "Regular")), ["Regular"]),
    byService: tally(members.map((m) => serviceBucket(m.yearsOfServiceCouncil)), [
      "Under 5 years", "5 to 9 years", "10 to 19 years", "20 to 29 years", "30 years or more", NOT_LISTED,
    ]),
    byDecade: tally(decades),
    withCard: await count(db, "SELECT COUNT(DISTINCT p.member_number) AS n FROM passes p JOIN members m USING (member_number) WHERE m.active = 1 AND m.guest = 0"),
    cards: await count(db, "SELECT COUNT(*) AS n FROM passes"),
    appleOnPhones: await count(db, "SELECT COUNT(DISTINCT serial) AS n FROM pass_registrations"),
    googlePasses: await count(db, "SELECT COUNT(*) AS n FROM passes WHERE google_saved = 1"),
    iphones: await count(db, "SELECT COUNT(*) AS n FROM app_devices WHERE platform = 'ios'"),
    androids: await count(db, "SELECT COUNT(*) AS n FROM app_devices WHERE platform = 'android'"),
    signedIn: await count(db, "SELECT COUNT(DISTINCT member_number) AS n FROM sessions"),
    messages: await count(db, "SELECT COUNT(*) AS n FROM messages"),
  };
}

/** A small bar chart as a table: label, bar, count. Bars are relative to `total`, or to the largest count. */
export function bars(rows: Counts, total?: number, format: (n: number) => string = String): string {
  if (!rows.length) return '<p class="muted">Nothing yet.</p>';
  const max = total || Math.max(...rows.map(([, n]) => n), 1);
  return `<table class="chart">${rows
    .map(([label, n]) => `<tr><td>${esc(label)}</td><td><div class="fill" style="width:${Math.round((n / max) * 100)}%"></div></td><td>${esc(format(n))}</td></tr>`)
    .join("")}</table>`;
}
