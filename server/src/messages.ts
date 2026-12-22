import { type DB, type SqlArg, now } from "./db.js";
import { pushToApp, type ApnsTransport, type DeviceAudience } from "./push/apns.js";
import { pushToAndroid, type FetchFn } from "./push/fcm.js";
import { rosterFilters, rosterWhere } from "./roster-query.js";
import { sha256 } from "./officers.js";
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
  /** Who it's for, as Roster filters (see normalizeAudience), or null for everyone. */
  audience: string | null;
  /** Kept at the top of the list until it expires. One message at a time. */
  pinned: boolean;
  /** A picture from the Slides tab's library, or null. */
  pictureId: number | null;
  /** The calendar event it's about, for its reminder, or null. */
  eventTitle: string | null;
  eventStart: number | null;
  /** When the reminder notification goes out (unix seconds), or null for none. */
  reminderAt: number | null;
  reminderPushed: boolean;
}

/** A notification for a message that went live more than this long ago is dropped instead of sent late. */
export const LATE_PUSH_SECONDS = 24 * 3600;

const COLUMNS = `id, title, body, link, author, created_at, COALESCE(active_at, created_at) AS active_at, expires_at, notify, pushed,
  audience, pinned, picture_id, event_title, event_start, reminder_at, reminder_pushed`;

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
    audience: r.audience ? String(r.audience) : null,
    pinned: Number(r.pinned) === 1,
    pictureId: r.picture_id == null ? null : Number(r.picture_id),
    eventTitle: r.event_title ? String(r.event_title) : null,
    eventStart: r.event_start == null ? null : Number(r.event_start),
    reminderAt: r.reminder_at == null ? null : Number(r.reminder_at),
    reminderPushed: Number(r.reminder_pushed) === 1,
  };
}

// ---- Audience: who a message is for ----

/** The Roster tab's groups a message can go to. Inactive members and guests from other councils aren't among them. */
export const AUDIENCE_GROUPS: [string, string][] = [
  ["member", "Members"],
  ["officer", "Officers"],
  ["fourth", "4th degree"],
  ["behind", "Behind on dues"],
  ["owes", "Owes a balance"],
  ["recurring", "Recurring dues"],
];

export interface AudienceFilters {
  group: string;
  degree: string;
  type: string;
  class: string;
}

/**
 * A message's audience from the dashboard's filters, kept like a Roster address ("group=officer&degree=4"), or null
 * for everyone. A message with an audience goes only to members signed in to the app who match it: everyone else,
 * including phones nobody is signed in on, neither sees it nor gets its notification.
 */
export function normalizeAudience(f: Partial<Record<keyof AudienceFilters, unknown>>): string | null {
  const out = new URLSearchParams();
  const group = String(f.group ?? "");
  if (AUDIENCE_GROUPS.some(([v]) => v === group)) out.set("group", group);
  const degree = String(f.degree ?? "");
  if (/^[1-4]$/.test(degree)) out.set("degree", degree);
  for (const key of ["type", "class"] as const) {
    const value = String(f[key] ?? "").trim().slice(0, 40);
    if (value) out.set(key, value);
  }
  return out.size ? out.toString() : null;
}

export function parseAudience(audience: string | null): AudienceFilters {
  const p = new URLSearchParams(audience ?? "");
  return { group: p.get("group") ?? "", degree: p.get("degree") ?? "", type: p.get("type") ?? "", class: p.get("class") ?? "" };
}

const ORDINAL = ["", "1st", "2nd", "3rd", "4th"];

/** "Everyone", or the audience in words, like "Officers, 4th degree". */
export function audienceLabel(audience: string | null): string {
  if (!audience) return "Everyone";
  const a = parseAudience(audience);
  const parts = [
    AUDIENCE_GROUPS.find(([v]) => v === a.group)?.[1],
    a.degree ? `${ORDINAL[Number(a.degree)]} degree` : undefined,
    a.type ? (a.type === "(none)" ? "No type" : a.type) : undefined,
    a.class ? (a.class === "(none)" ? "No class" : a.class) : undefined,
  ].filter((x): x is string => !!x);
  return parts.join(", ") || "Members";
}

/** The members an audience covers, as a condition on the members table: active members of this council who match. */
function audienceWhere(audience: string): { sql: string; args: SqlArg[] } {
  const a = parseAudience(audience);
  const where = rosterWhere(rosterFilters({ group: a.group || "member", degree: a.degree, type: a.type, class: a.class }));
  return { sql: `active = 1 AND guest = 0 AND ${where.sql}`, args: where.args };
}

/** Whether a member is in a message's audience. A message for everyone covers him too. */
export async function audienceIncludes(db: DB, audience: string | null, memberNumber: string): Promise<boolean> {
  if (!audience) return true;
  const where = audienceWhere(audience);
  return !!(await db.get(`SELECT 1 FROM members WHERE member_number = ? AND ${where.sql}`, memberNumber, ...where.args));
}

/** The phones a message's notification goes to: those of matching members who are signed in. Undefined for everyone. */
export function deviceAudience(audience: string | null): DeviceAudience | undefined {
  if (!audience) return undefined;
  const where = audienceWhere(audience);
  return {
    sql: `member_number IN (SELECT member_number FROM members WHERE ${where.sql}) AND member_number IN (SELECT member_number FROM sessions)`,
    args: where.args,
  };
}

export type MessageState = "scheduled" | "live" | "expired";

export function messageState(m: CouncilMessage, at = now()): MessageState {
  if (m.activeAt > at) return "scheduled";
  if (m.expiresAt != null && m.expiresAt <= at) return "expired";
  return "live";
}

/**
 * The messages the apps show right now: the pinned one first, then newest first. A message with an audience shows only
 * to a signed-in member (memberNumber) in it.
 */
export async function liveMessages(db: DB, at = now(), limit = 100, memberNumber?: string): Promise<CouncilMessage[]> {
  const rows = await db.all(
    `SELECT ${COLUMNS} FROM messages WHERE COALESCE(active_at, created_at) <= ? AND (expires_at IS NULL OR expires_at > ?)
     ORDER BY pinned DESC, COALESCE(active_at, created_at) DESC, id DESC LIMIT ?`,
    at, at, limit,
  );
  const included = new Map<string, boolean>();
  const out: CouncilMessage[] = [];
  for (const m of rows.map(toMessage)) {
    if (m.audience) {
      if (!memberNumber) continue;
      if (!included.has(m.audience)) included.set(m.audience, await audienceIncludes(db, m.audience, memberNumber));
      if (!included.get(m.audience)) continue;
    }
    out.push(m);
  }
  return out;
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
  audience: string | null;
  pinned: boolean;
  pictureId: number | null;
  eventTitle: string | null;
  eventStart: number | null;
  reminderAt: number | null;
}

/** How long before the event a reminder can go out, as the dashboard offers it. */
export const REMINDER_OFFSETS: [number, string][] = [
  [3600, "1 hour before"],
  [3 * 3600, "3 hours before"],
  [86400, "1 day before"],
  [2 * 86400, "2 days before"],
  [7 * 86400, "1 week before"],
];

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
  const picture = String(f.picture_id ?? "").trim();
  const pictureId = /^[1-9]\d{0,9}$/.test(picture) ? Number(picture) : null;
  if (picture && pictureId == null) return { error: "Pick a picture from the list" };
  // The reminder's event comes as "start|title" (start in unix seconds), from the dashboard's list of upcoming events.
  let eventTitle: string | null = null;
  let eventStart: number | null = null;
  let reminderAt: number | null = null;
  const event = String(f.reminder_event ?? "").trim();
  if (event) {
    const m = /^(\d{9,11})\|(.+)$/s.exec(event);
    const offset = REMINDER_OFFSETS.find(([s]) => String(s) === String(f.reminder_offset ?? ""))?.[0];
    if (!m || !offset) return { error: "Pick the event and when to send its reminder" };
    eventStart = Number(m[1]);
    eventTitle = m[2].trim().slice(0, 120);
    if (eventStart <= now()) return { error: "That event has already started, so it can't have a reminder" };
    if (expiresAt != null && expiresAt <= eventStart - offset) return { error: "The message expires before its reminder would go out" };
    // A reminder time that has already passed goes out on the next run.
    reminderAt = Math.max(eventStart - offset, now());
  }
  return {
    title,
    body,
    link: messageLink(link),
    author: String(f.author ?? "").trim().slice(0, 80) || null,
    activeAt,
    expiresAt,
    notify: f.push === "1",
    audience: normalizeAudience({ group: f.audience_group, degree: f.audience_degree, type: f.audience_type, class: f.audience_class }),
    pinned: f.pinned === "1",
    pictureId,
    eventTitle,
    eventStart,
    reminderAt,
  };
}

/** Pinning a message unpins the one before it: one is kept at the top at a time. */
async function unpinOthers(db: DB, id: number) {
  await db.run("UPDATE messages SET pinned = 0 WHERE pinned = 1 AND id <> ?", id);
}

export async function createMessage(db: DB, m: MessageFields): Promise<number> {
  const r = await db.run(
    `INSERT INTO messages (title, body, link, author, created_at, active_at, expires_at, notify, audience, pinned, picture_id, event_title, event_start, reminder_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.title, m.body, m.link, m.author, now(), m.activeAt, m.expiresAt, m.notify ? 1 : 0,
    m.audience, m.pinned ? 1 : 0, m.pictureId, m.eventTitle, m.eventStart, m.reminderAt,
  );
  if (m.pinned) await unpinOthers(db, r.lastRowId);
  return r.lastRowId;
}

/**
 * Saves an officer's edit. A notification already sent isn't sent again, and neither is a reminder, unless the edit
 * picks another event.
 */
export async function updateMessage(db: DB, id: number, m: MessageFields): Promise<boolean> {
  const r = await db.run(
    `UPDATE messages SET title = ?, body = ?, link = ?, author = ?, active_at = COALESCE(?, created_at), expires_at = ?, notify = ?,
       audience = ?, pinned = ?, picture_id = ?,
       reminder_pushed = CASE WHEN event_start IS ? AND event_title IS ? THEN reminder_pushed ELSE 0 END,
       event_title = ?, event_start = ?, reminder_at = ?
     WHERE id = ?`,
    m.title, m.body, m.link, m.author, m.activeAt, m.expiresAt, m.notify ? 1 : 0,
    m.audience, m.pinned ? 1 : 0, m.pictureId,
    m.eventStart, m.eventTitle,
    m.eventTitle, m.eventStart, m.reminderAt, id,
  );
  if (r.changes > 0 && m.pinned) await unpinOthers(db, id);
  return r.changes > 0;
}

/** Deletes a message and who opened it. */
export async function deleteMessage(db: DB, id: number): Promise<void> {
  await db.run("DELETE FROM messages WHERE id = ?", id);
  await db.run("DELETE FROM message_reads WHERE message_id = ?", id);
}

// ---- Read counts ----

/**
 * Records that an app opened a message. reader is a random ID the app makes once per install, so the count is of
 * phones, not of names: the server keeps only its hash, and nothing ties it to a member.
 */
export async function recordRead(db: DB, messageId: number, reader: string, at = now()): Promise<boolean> {
  const live = await db.get(
    "SELECT 1 FROM messages WHERE id = ? AND COALESCE(active_at, created_at) <= ? AND (expires_at IS NULL OR expires_at > ?)",
    messageId, at, at,
  );
  if (!live) return false;
  await db.run("INSERT OR IGNORE INTO message_reads (message_id, reader, at) VALUES (?, ?, ?)", messageId, sha256(reader), at);
  return true;
}

/** How many phones opened each message. */
export async function readCounts(db: DB, ids: number[]): Promise<Map<number, number>> {
  if (!ids.length) return new Map();
  const rows = await db.all<{ message_id: number; n: number }>(
    `SELECT message_id, COUNT(*) AS n FROM message_reads WHERE message_id IN (${ids.map(() => "?").join(", ")}) GROUP BY message_id`,
    ...ids,
  );
  return new Map(rows.map((r) => [Number(r.message_id), Number(r.n)]));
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
    sent += await pushToAudience(db, apns, googleFetch, alert, m.audience);
    messages++;
  }
  return { messages, sent };
}

async function pushToAudience(db: DB, apns: ApnsTransport, googleFetch: FetchFn | undefined, alert: Parameters<typeof pushToApp>[2], audience: string | null) {
  const failed = (what: string) => (e: unknown) => {
    console.error(`${what} push failed`, e);
    return { sent: 0, failed: 0 };
  };
  const devices = deviceAudience(audience);
  const [ios, android] = await Promise.all([
    pushToApp(db, apns, alert, devices).catch(failed("app")),
    pushToAndroid(db, alert, googleFetch, devices).catch(failed("android")),
  ]);
  return ios.sent + android.sent;
}

/** "today at 7:00 PM", "tomorrow at 7:00 PM" or "Thursday, Jan 8 at 7:00 PM", in the council's time zone. */
export function eventWhen(start: number, at: number, timeZone: string): string {
  const day = (t: number) => zoneFormatter(timeZone, { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t * 1000));
  const time = zoneFormatter(timeZone, { hour: "numeric", minute: "2-digit" }).format(new Date(start * 1000));
  if (day(start) === day(at)) return `today at ${time}`;
  if (day(start) === day(at + 86400)) return `tomorrow at ${time}`;
  return `${zoneFormatter(timeZone, { weekday: "long", month: "short", day: "numeric" }).format(new Date(start * 1000))} at ${time}`;
}

/**
 * Sends each message's reminder when its time comes: a second notification, to the same members, before the event the
 * message is about. Claimed like the first notification, so it goes out once. A reminder that couldn't go out for a
 * day, or whose event has started, is dropped. A scheduled message's reminder waits until the message shows.
 */
export async function sendDueReminders(db: DB, apns: ApnsTransport, googleFetch: FetchFn | undefined, timeZone: string, at = now()): Promise<PushOutcome> {
  const due = (
    await db.all(
      `SELECT ${COLUMNS} FROM messages WHERE reminder_at IS NOT NULL AND reminder_pushed = 0 AND reminder_at <= ?
       AND COALESCE(active_at, created_at) <= ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY reminder_at, id LIMIT 10`,
      at, at, at,
    )
  ).map(toMessage);
  let messages = 0;
  let sent = 0;
  for (const m of due) {
    const claimed = await db.run("UPDATE messages SET reminder_pushed = 1 WHERE id = ? AND reminder_pushed = 0", m.id);
    if (!claimed.changes || m.eventStart == null || m.eventStart <= at) continue;
    if (at - Math.max(m.reminderAt ?? 0, m.activeAt) > LATE_PUSH_SECONDS) continue;
    const alert = {
      title: `Reminder: ${m.eventTitle ?? m.title}`,
      body: `${m.eventTitle ?? "It"} is ${eventWhen(m.eventStart, at, timeZone)}. ${m.title}`,
      data: { messageId: m.id, kind: "message" },
    };
    sent += await pushToAudience(db, apns, googleFetch, alert, m.audience);
    messages++;
  }
  return { messages, sent };
}

/**
 * What the apps get from /api/messages. postedAt is when it started showing, so a scheduled message sorts by that.
 * imageUrl is its picture's address (pictureUrl), left out when the picture was deleted from the library.
 */
export function messageJson(m: CouncilMessage, pictureUrl: string | null = null) {
  return {
    id: m.id,
    title: m.title,
    body: m.body,
    link: m.link,
    author: m.author,
    postedAt: new Date(m.activeAt * 1000).toISOString(),
    expiresAt: m.expiresAt == null ? null : new Date(m.expiresAt * 1000).toISOString(),
    pinned: m.pinned,
    /** Meant for some members only. The widgets and Apple Watch, which fetch without a session, keep their copy of it. */
    limited: m.audience != null,
    imageUrl: pictureUrl,
    event: m.eventTitle && m.eventStart != null ? { title: m.eventTitle, start: new Date(m.eventStart * 1000).toISOString() } : null,
  };
}
