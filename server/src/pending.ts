/**
 * New members waiting for a member number from Supreme. They aren't on the roster and get no card until an
 * officer enters the number, which moves them onto the roster.
 */
import { type DB, now } from "./db.js";
import { csvLine, displayName, historyStatement, type ChangedBy } from "./roster.js";

export interface PendingMember {
  id: number;
  firstName: string;
  middleInitial: string;
  lastName: string;
  suffix: string;
  degree: number;
  /** The year his dues are paid through, if he's paid. */
  duesPaidThrough: number | null;
  recurringDues: boolean;
  note: string;
}

export const PENDING_COLUMNS = ["first_name", "middle_initial", "last_name", "suffix", "degree", "dues_paid_through", "recurring_dues", "note"] as const;

function rowToPending(r: Record<string, unknown>): PendingMember {
  return {
    id: Number(r.id),
    firstName: String(r.first_name),
    middleInitial: String(r.middle_initial),
    lastName: String(r.last_name),
    suffix: String(r.suffix),
    degree: Number(r.degree),
    duesPaidThrough: r.dues_paid_through == null ? null : Number(r.dues_paid_through),
    recurringDues: Number(r.recurring_dues) === 1,
    note: String(r.note ?? ""),
  };
}

export async function listPending(db: DB): Promise<PendingMember[]> {
  return (await db.all("SELECT * FROM pending_members ORDER BY last_name, first_name")).map(rowToPending);
}

export async function getPending(db: DB, id: number): Promise<PendingMember | undefined> {
  const r = await db.get("SELECT * FROM pending_members WHERE id = ?", id);
  return r ? rowToPending(r) : undefined;
}

/** The waiting list as CSV, in the columns pending.csv used. */
export function pendingCsv(list: PendingMember[]): string {
  return [csvLine([...PENDING_COLUMNS]), ...list.map((p) => csvLine([p.firstName, p.middleInitial, p.lastName, p.suffix, String(p.degree),
    p.duesPaidThrough == null ? "" : String(p.duesPaidThrough), p.recurringDues ? "yes" : "no", p.note]))].join("\n") + "\n";
}

/** Reads the pending form. Returns the member or the reasons it's refused. */
export function pendingFromForm(f: Record<string, unknown>): { pending?: Omit<PendingMember, "id">; errors: string[] } {
  const text = (k: string, max = 60) => String(f[k] ?? "").trim().slice(0, max);
  const errors: string[] = [];
  const degree = Number(text("degree") || "1");
  const paidText = text("dues_paid_through");
  const paid = paidText ? Number(paidText) : null;
  if (!text("first_name") || !text("last_name")) errors.push("First and last name are required.");
  if (![1, 2, 3, 4].includes(degree)) errors.push("Degree must be 1, 2, 3 or 4.");
  if (paid !== null && !(Number.isInteger(paid) && paid >= 2000 && paid <= 2100)) errors.push("Paid through must be a year like 2026, or blank.");
  if (errors.length) return { errors };
  return {
    pending: {
      firstName: text("first_name"),
      middleInitial: text("middle_initial", 1).replace(/\.$/, ""),
      lastName: text("last_name"),
      suffix: text("suffix", 10),
      degree,
      duesPaidThrough: paid,
      recurringDues: f.recurring_dues === "yes",
      note: text("note", 200),
    },
    errors: [],
  };
}

export const pendingName = (p: Pick<PendingMember, "firstName" | "middleInitial" | "lastName" | "suffix">) =>
  displayName({ ...p } as never);

const pendingChanges = (before: Omit<PendingMember, "id"> | undefined, after: Omit<PendingMember, "id"> | undefined) => {
  const row = (p?: Omit<PendingMember, "id">) => p ? {
    first_name: p.firstName, middle_initial: p.middleInitial, last_name: p.lastName, suffix: p.suffix, degree: String(p.degree),
    dues_paid_through: p.duesPaidThrough == null ? "" : String(p.duesPaidThrough), recurring_dues: p.recurringDues ? "yes" : "no", note: p.note,
  } : undefined;
  const a = row(before), b = row(after);
  return PENDING_COLUMNS.filter((c) => (a?.[c] ?? "") !== (b?.[c] ?? "")).map((c) => ({ field: c, before: a?.[c] ?? "", after: b?.[c] ?? "" }));
};

export async function addPending(db: DB, p: Omit<PendingMember, "id">, by: ChangedBy): Promise<void> {
  const ts = now();
  await db.batch([
    ["INSERT INTO pending_members (first_name, middle_initial, last_name, suffix, degree, dues_paid_through, recurring_dues, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [p.firstName, p.middleInitial, p.lastName, p.suffix, p.degree, p.duesPaidThrough, p.recurringDues ? 1 : 0, p.note, ts, ts]],
    historyStatement(by, "pending add", "", pendingName(p), pendingChanges(undefined, p), ts),
  ]);
}

export async function updatePending(db: DB, id: number, p: Omit<PendingMember, "id">, by: ChangedBy): Promise<boolean> {
  const prev = await getPending(db, id);
  if (!prev) return false;
  const changes = pendingChanges(prev, p);
  if (!changes.length) return true;
  const ts = now();
  await db.batch([
    ["UPDATE pending_members SET first_name = ?, middle_initial = ?, last_name = ?, suffix = ?, degree = ?, dues_paid_through = ?, recurring_dues = ?, note = ?, updated_at = ? WHERE id = ?",
      [p.firstName, p.middleInitial, p.lastName, p.suffix, p.degree, p.duesPaidThrough, p.recurringDues ? 1 : 0, p.note, ts, id]],
    historyStatement(by, "pending edit", "", pendingName(p), changes, ts),
  ]);
  return true;
}

export async function removePending(db: DB, id: number, by: ChangedBy): Promise<boolean> {
  const prev = await getPending(db, id);
  if (!prev) return false;
  const ts = now();
  await db.batch([
    ["DELETE FROM pending_members WHERE id = ?", [id]],
    historyStatement(by, "pending remove", "", pendingName(prev), pendingChanges(prev, undefined), ts),
  ]);
  return true;
}
