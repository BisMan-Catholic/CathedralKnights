/**
 * Counts for the officer dashboard's Overview: the roster, Wallet cards, the app and Tap to Join. Everything here is a
 * count of what the server already stores; nothing tracks visits or what a member opens.
 */
import { config } from "./config.js";
import type { DB } from "./db.js";
import { memberClassName, memberTypeName } from "./passes/membership.js";
import { currentDuesYear, duesCurrent, listMembers } from "./roster.js";
import { esc } from "./util/html.js";

export type Counts = [label: string, n: number][];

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
  const members = (await listMembers(db)).filter((m) => m.active);
  const year = currentDuesYear(at);
  const paid = members.filter((m) => duesCurrent(m, at)).length;
  const balances = members.map((m) => m.duesAssessmentBalance ?? 0);
  const decades = members
    .map((m) => (/^\d{4}/.test(m.firstDegreeDate) ? `${Math.floor(Number(m.firstDegreeDate.slice(0, 4)) / 10) * 10}s` : NOT_LISTED))
    .sort((a, b) => (a === NOT_LISTED ? 1 : b === NOT_LISTED ? -1 : a.localeCompare(b)));

  // Tap to Join requests per month for the last 12 months, in the council's time zone.
  const monthKey = (d: Date) => d.toLocaleDateString("en-US", { timeZone: config.council.timeZone, month: "short", year: "numeric" });
  const months: string[] = [];
  for (let k = 11; k >= 0; k--) {
    const d = new Date(at);
    d.setUTCDate(15);
    d.setUTCMonth(d.getUTCMonth() - k);
    months.push(monthKey(d));
  }
  const since = Math.floor(at.getTime() / 1000) - 400 * 86_400;
  const joins = await db.all<{ created_at: number }>("SELECT created_at FROM join_requests WHERE created_at > ?", since);
  const byMonth = tally(joins.map((j) => monthKey(new Date(j.created_at * 1000))).filter((k) => months.includes(k)), months);
  const joinsByMonth: Counts = joins.length ? months.map((k) => [k, byMonth.find(([l]) => l === k)?.[1] ?? 0]) : [];

  return {
    year,
    members: members.length,
    paid,
    behind: members.length - paid,
    fourth: members.filter((m) => m.degree === 4).length,
    recurring: members.filter((m) => m.recurringDues).length,
    clergy: members.filter((m) => m.clergyTitle).length,
    owed: balances.filter((b) => b > 0).reduce((a, b) => a + b, 0),
    owing: balances.filter((b) => b > 0).length,
    credit: -balances.filter((b) => b < 0).reduce((a, b) => a + b, 0),
    lastSync: await count(db, "SELECT MAX(updated_at) AS n FROM members"),
    byDegree: tally(members.map((m) => ordinal(m.degree)), [1, 2, 3, 4].map(ordinal)),
    byType: tally(members.map((m) => (m.memberType ? memberTypeName(m.memberType) : NOT_LISTED)), ["Associate", "Insurance"]),
    byClass: tally(members.map((m) => (m.memberClass && m.memberClass !== "R" ? memberClassName(m.memberClass) : "Regular")), ["Regular"]),
    byService: tally(members.map((m) => serviceBucket(m.yearsOfServiceCouncil)), [
      "Under 5 years", "5 to 9 years", "10 to 19 years", "20 to 29 years", "30 years or more", NOT_LISTED,
    ]),
    byDecade: tally(decades),
    withCard: await count(db, "SELECT COUNT(DISTINCT p.member_number) AS n FROM passes p JOIN members m USING (member_number) WHERE m.active = 1"),
    cards: await count(db, "SELECT COUNT(*) AS n FROM passes"),
    appleOnPhones: await count(db, "SELECT COUNT(DISTINCT serial) AS n FROM pass_registrations"),
    googlePasses: await count(db, "SELECT COUNT(*) AS n FROM passes WHERE google_saved = 1"),
    iphones: await count(db, "SELECT COUNT(*) AS n FROM app_devices WHERE platform = 'ios'"),
    androids: await count(db, "SELECT COUNT(*) AS n FROM app_devices WHERE platform = 'android'"),
    signedIn: await count(db, "SELECT COUNT(DISTINCT member_number) AS n FROM sessions"),
    messages: await count(db, "SELECT COUNT(*) AS n FROM messages"),
    joinsByMonth,
  };
}

/** A small bar chart as a table: label, bar, count. Bars are relative to `total`, or to the largest count. */
export function bars(rows: Counts, total?: number): string {
  if (!rows.length) return '<p class="muted">Nothing yet.</p>';
  const max = total || Math.max(...rows.map(([, n]) => n), 1);
  return `<table class="chart">${rows
    .map(([label, n]) => `<tr><td>${esc(label)}</td><td><div class="fill" style="width:${Math.round((n / max) * 100)}%"></div></td><td>${n}</td></tr>`)
    .join("")}</table>`;
}
