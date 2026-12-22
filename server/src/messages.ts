import { type DB, now } from "./db.js";
import { pushToApp, type ApnsTransport } from "./push/apns.js";
import { pushToAndroid, type FetchFn } from "./push/fcm.js";
import { zonedToUtc, zoneFormatter } from "./util/time.js";

/**
 * Council messages officers post on the dashboard's Messages tab. A message shows in the apps from its active time
 * (active_at, or when it was posted) until its expiry time (expires_at, or never). A message given a later active time
 * is scheduled: it stays out of the apps until then, and its notification, if the officer asked for one, goes out
 * when it starts showing (the five-minute cron in worker.ts, or the minute timer in index.ts).
 */
export interface CouncilMessage {
  id: number;
  title: string;
  body: string;
  link: string | null;
  author: string | null;
  createdAt: number;
  /** When it starts showing in the apps (unix seconds). */
  activeAt: number;
  /** When it stops showing (unix seconds), or null to keep it. */
  expiresAt: number | null;
  /** Whether the officer asked for a notification to everyone's phone. */
  notify: boolean;
  /** Whether that notification has gone out. */
  pushed: boolean;
}

/** A notification for a message that went live more than this long ago is dropped instead of sent late. */
export const LATE_PUSH_SECONDS = 24 * 3600;

const COLUMNS = "id, title, body, link, author, created_at, COALESCE(active_at, created_at) AS active_at, expires_at, notify, pushed";

function toMessage(r: Record<string, unknown>): CouncilMessage {
  return {
    id: Number(r.id),
    title: String(r.title),
    body: String(r.body),
    link: r.link ? String(r.link) : null,
    author: r.author ? String(r.author) : null,
    createdAt: Number(r.created_at),
    activeAt: Number(r.active_at),
    expiresAt: r.expires_at == null ? null : Number(r.expires_at),
    notify: Number(r.notify) === 1,
    pushed: Number(r.pushed) === 1,
  };
}

export type MessageState = "scheduled" | "live" | "expired";

export function messageState(m: CouncilMessage, at = now()): MessageState {
  if (m.activeAt > at) return "scheduled";
  if (m.expiresAt != null && m.expiresAt <= at) return "expired";
  return "live";
}

/** The messages the apps show right now, newest first. */
export async function liveMessages(db: DB, at = now(), limit = 100): Promise<CouncilMessage[]> {
  const rows = await db.all(
    `SELECT ${COLUMNS} FROM messages WHERE COALESCE(active_at, created_at) <= ? AND (expires_at IS NULL OR expires_at > ?)
     ORDER BY COALESCE(active_at, created_at) DESC, id DESC LIMIT ?`,
    at, at, limit,
  );
  return rows.map(toMessage);
}

/** The dashboard's list, by when each starts showing, latest first, so scheduled messages are at the top. */
export async function dashboardMessages(db: DB, limit = 30): Promise<CouncilMessage[]> {
  const rows = await db.all(`SELECT ${COLUMNS} FROM messages ORDER BY COALESCE(active_at, created_at) DESC, id DESC LIMIT ?`, limit);
  return rows.map(toMessage);
}

export async function getMessage(db: DB, id: number): Promise<CouncilMessage | undefined> {
  const r = await db.get(`SELECT ${COLUMNS} FROM messages WHERE id = ?`, id);
  return r ? toMessage(r) : undefined;
}

export interface MessageFields {
  title: string;
  body: string;
  link: string | null;
  author: string | null;
  activeAt: number | null;
  expiresAt: number | null;
  notify: boolean;
}

/** A dashboard datetime-local value ("2027-01-04T18:30"), read as the council's wall-clock time. */
export function parseLocalDateTime(value: unknown, timeZone: string): number | null | "invalid" {
  const s = String(value ?? "").trim();
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) return "invalid";
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? "0"].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return "invalid";
  return Math.floor(zonedToUtc(y, mo, d, h, mi, se, timeZone).getTime() / 1000);
}

/** The datetime-local value for a time, in the council's wall-clock time. */
export function localDateTimeValue(unix: number | null, timeZone: string): string {
  if (unix == null) return "";
  const p = Object.fromEntries(
    zoneFormatter(timeZone, { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(unix * 1000))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * A message's link, if it's one the apps can open safely: a web page (http or https), an email (mailto:, which opens
 * the email app) or a phone number (tel:). Anything else, like javascript:, is refused.
 */
export function messageLink(raw: string): string | null {
  const link = raw.trim();
  if (!link || link.length > 500 || /\s/.test(link)) return null;
  if (/^https?:\/\/[^/]/i.test(link)) {
    try {
      return new URL(link).toString() ? link : null;
    } catch {
      return null;
    }
  }
  // mailto:one@example.org (more addresses and ?subject=… allowed), without anything that isn't part of an address or query.
  if (/^mailto:[^\s<>"'`\\]+@[^\s<>"'`\\]+$/i.test(link)) return link;
  // tel:+1 (701) 555-0100, written without spaces: digits, +, -, ., ( and ).
  if (/^tel:\+?[0-9().-]{3,30}$/i.test(link)) return link;
  return null;
}

/** Reads and checks the dashboard's message form. Returns the fields, or what to tell the officer. */
export function readMessageForm(f: Record<string, unknown>, timeZone: string): MessageFields | { error: string } {
  const title = String(f.title ?? "").trim().slice(0, 80);
  const body = String(f.body ?? "").trim().slice(0, 2000);
  const link = String(f.link ?? "").trim();
  if (!title || !body) return { error: "Title and message are required" };
  if (link && !messageLink(link)) return { error: "Link has to be a web address (https://…), an email (mailto:…) or a phone number (tel:…)" };
  const activeAt = parseLocalDateTime(f.active_at, timeZone);
  const expiresAt = parseLocalDateTime(f.expires_at, timeZone);
  if (activeAt === "invalid") return { error: "Active from isn't a date and time" };
  if (expiresAt === "invalid") return { error: "Expires isn't a date and time" };
  if (expiresAt != null && expiresAt <= (activeAt ?? now())) return { error: "Expires has to be after the message starts showing" };
  return {
    title,
    body,
    link: messageLink(link),
    author: String(f.author ?? "").trim().slice(0, 80) || null,
    activeAt,
    expiresAt,
    notify: f.push === "1",
  };
}

export async function createMessage(db: DB, m: MessageFields): Promise<number> {
  const r = await db.run(
    "INSERT INTO messages (title, body, link, author, created_at, active_at, expires_at, notify) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    m.title, m.body, m.link, m.author, now(), m.activeAt, m.expiresAt, m.notify ? 1 : 0,
  );
  return r.lastRowId;
}

/** Saves an officer's edit. A notification already sent isn't sent again. */
export async function updateMessage(db: DB, id: number, m: MessageFields): Promise<boolean> {
  const r = await db.run(
    "UPDATE messages SET title = ?, body = ?, link = ?, author = ?, active_at = COALESCE(?, created_at), expires_at = ?, notify = ? WHERE id = ?",
    m.title, m.body, m.link, m.author, m.activeAt, m.expiresAt, m.notify ? 1 : 0, id,
  );
  return r.changes > 0;
}

export interface PushOutcome {
  messages: number;
  sent: number;
}

/**
 * Sends the notification of every message that has started showing, asked for one and hasn't had it yet. Each message
 * is claimed (pushed = 1) before it's sent, so two runs at once never send it twice. One that went live more than a
 * day ago, while notifications couldn't go out, is dropped rather than sent late.
 */
export async function sendDueNotifications(db: DB, apns: ApnsTransport, googleFetch?: FetchFn, at = now()): Promise<PushOutcome> {
  const due = (
    await db.all(
      `SELECT ${COLUMNS} FROM messages WHERE notify = 1 AND pushed = 0 AND COALESCE(active_at, created_at) <= ?
       AND (expires_at IS NULL OR expires_at > ?) ORDER BY COALESCE(active_at, created_at), id LIMIT 10`,
      at, at,
    )
  ).map(toMessage);
  let messages = 0;
  let sent = 0;
  for (const m of due) {
    const claimed = await db.run("UPDATE messages SET pushed = 1 WHERE id = ? AND pushed = 0", m.id);
    if (!claimed.changes || at - m.activeAt > LATE_PUSH_SECONDS) continue;
    const alert = { title: m.title, body: m.body, data: { messageId: m.id, kind: "message" } };
    const failed = (what: string) => (e: unknown) => {
      console.error(`${what} push failed`, e);
      return { sent: 0, failed: 0 };
    };
    const [ios, android] = await Promise.all([
      pushToApp(db, apns, alert).catch(failed("app")),
      pushToAndroid(db, alert, googleFetch).catch(failed("android")),
    ]);
    messages++;
    sent += ios.sent + android.sent;
  }
  return { messages, sent };
}

/** What the apps get from /api/messages. postedAt is when it started showing, so a scheduled message sorts by that. */
export function messageJson(m: CouncilMessage) {
  return {
    id: m.id,
    title: m.title,
    body: m.body,
    link: m.link,
    author: m.author,
    postedAt: new Date(m.activeAt * 1000).toISOString(),
    expiresAt: m.expiresAt == null ? null : new Date(m.expiresAt * 1000).toISOString(),
  };
}
