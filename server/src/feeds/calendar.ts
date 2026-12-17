import * as rruleNs from "rrule";
import { htmlToText } from "../util/html.js";
import { zonedToUtc, zoneFormatter } from "../util/time.js";

// rrule ships CommonJS for Node and ESM for bundlers; take rrulestr from whichever shape we get.
type RRuleModule = typeof import("rrule");
const rruleMod = ((rruleNs as unknown as { default?: RRuleModule }).default ?? rruleNs) as RRuleModule;
const rrulestr = rruleMod.rrulestr ?? (rruleNs as RRuleModule).rrulestr;

/**
 * Turns the eCatholic iCalendar feeds (cathedralknights.church/icalendar1.ics, and the parish's
 * cathedralparish.com/icalendar1.ics) into a flat list of upcoming occurrences the app can show
 * without its own RRULE engine.
 */

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

export interface CalendarEvent {
  id: string; // uid + occurrence start, stable per occurrence
  uid: string;
  title: string;
  start: string; // ISO UTC
  end: string; // ISO UTC
  allDay: boolean;
  location: string;
  description: string; // plain text (markdown links preserved from HTML anchors)
  url: string | null; // event page on the website
  meetingUrl: string | null; // Google Meet / Zoom / Teams link for "Tap to Join"
  category: EventCategory;
  recurring: boolean;
  /** Which calendar it came from. Older app builds ignore this and only read `category`. */
  source: EventSource;
}

export type EventSource = "council" | "parish";

export type EventCategory = "meeting" | "mass" | "prayer" | "mensGroup" | "social" | "service" | "fundraiser" | "other";

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function parseLine(line: string): Prop | undefined {
  // NAME;PARAM=V;PARAM="V:x":VALUE  — the value starts at the first colon outside quotes.
  let inQuote = false;
  let split = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inQuote = !inQuote;
    else if (line[i] === ":" && !inQuote) {
      split = i;
      break;
    }
  }
  if (split < 0) return undefined;
  const [name, ...paramParts] = line.slice(0, split).split(";");
  const params: Record<string, string> = {};
  for (const p of paramParts) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(split + 1) };
}

const unescapeText = (v: string) => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");

interface ParsedDate {
  /** wall-clock components */
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  utc: boolean;
  allDay: boolean;
  tzid?: string;
}

function parseDate(p: Prop): ParsedDate {
  const v = p.value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v);
  if (!m) throw new Error(`Bad date ${v}`);
  return {
    y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] ?? 0), mi: +(m[5] ?? 0), s: +(m[6] ?? 0),
    utc: m[7] === "Z",
    allDay: p.params.VALUE === "DATE" || m[4] === undefined,
    tzid: p.params.TZID,
  };
}

function toUtc(pd: ParsedDate, defaultTz: string): Date {
  if (pd.utc) return new Date(Date.UTC(pd.y, pd.mo - 1, pd.d, pd.h, pd.mi, pd.s));
  return zonedToUtc(pd.y, pd.mo, pd.d, pd.h, pd.mi, pd.s, pd.tzid ?? defaultTz);
}

/** rrule works on "floating" dates: wall-clock components stored in UTC fields. */
const floating = (pd: ParsedDate) => new Date(Date.UTC(pd.y, pd.mo - 1, pd.d, pd.h, pd.mi, pd.s));
const fmtFloating = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "");

const MEETING_RE = /https?:\/\/(?:meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|teams\.live\.com)\/[^\s"'<>)]+/i;

export function categorize(title: string): EventCategory {
  const t = title.toLowerCase();
  if (/meeting|officers/.test(t)) return "meeting";
  if (/\bmass\b|holy hour|adoration/.test(t)) return "mass";
  if (/rosary|prayer|novena/.test(t)) return "prayer";
  if (/foxhole|forge|mary's men|reasonable faith|dads in|breach|men'?s|retreat/.test(t)) return "mensGroup";
  if (/wine|gala|dinner|fundrais|raffle|tickets|sponsor/.test(t)) return "fundraiser";
  if (/blood drive|volunteer|clean|build|coat|food|beds|service/.test(t)) return "service";
  if (/breakfast|movie|picnic|party|social|festival|fair|nativity/.test(t)) return "social";
  return "other";
}

interface RawEvent {
  props: Prop[];
}

function parseVEvents(ics: string): RawEvent[] {
  const events: RawEvent[] = [];
  let current: RawEvent | null = null;
  let depth = 0; // ignore nested components such as VALARM
  for (const line of unfold(ics)) {
    if (!line) continue;
    if (line === "BEGIN:VEVENT") {
      current = { props: [] };
      depth = 0;
      continue;
    }
    if (!current) continue;
    if (line.startsWith("BEGIN:")) depth++;
    else if (line.startsWith("END:") && depth > 0) depth--;
    else if (line === "END:VEVENT") {
      events.push(current);
      current = null;
    } else if (depth === 0) {
      const p = parseLine(line);
      if (p) current.props.push(p);
    }
  }
  return events;
}

export interface ExpandOptions {
  from: Date;
  to: Date;
  defaultTimeZone: string;
  /** Turns a title + date into the website's event page, if known. */
  eventUrl?: (title: string, start: Date) => string | null;
  /** Which calendar this feed is. Defaults to the council's. */
  source?: EventSource;
}

/** Parses the feed and returns all occurrences overlapping [from, to], sorted by start. */
export function expandCalendar(ics: string, opts: ExpandOptions): CalendarEvent[] {
  const tzMatch = /X-WR-TIMEZONE:(.+)/.exec(ics);
  const defaultTz = tzMatch ? tzMatch[1].trim() : opts.defaultTimeZone;
  const out: CalendarEvent[] = [];
  const overrides = new Map<string, Prop[]>(); // uid|recurrence-id -> props

  const raw = parseVEvents(ics);
  for (const ev of raw) {
    const rid = ev.props.find((p) => p.name === "RECURRENCE-ID");
    const uid = ev.props.find((p) => p.name === "UID")?.value ?? "";
    if (rid) overrides.set(`${uid}|${toUtc(parseDate(rid), defaultTz).toISOString()}`, ev.props);
  }

  for (const ev of raw) {
    const get = (n: string) => ev.props.find((p) => p.name === n);
    if (get("RECURRENCE-ID")) continue;
    const dtstartP = get("DTSTART");
    if (!dtstartP) continue;
    if ((get("STATUS")?.value ?? "").toUpperCase() === "CANCELLED") continue;
    const uid = get("UID")?.value ?? `${get("SUMMARY")?.value}-${dtstartP.value}`;
    const start = parseDate(dtstartP);
    const tz = start.tzid ?? defaultTz;
    const startUtc = toUtc(start, defaultTz);
    const dtendP = get("DTEND");
    let durationMs: number;
    if (dtendP) durationMs = toUtc(parseDate(dtendP), defaultTz).getTime() - startUtc.getTime();
    else durationMs = start.allDay ? 86_400_000 : 3_600_000;

    const base = (props: Prop[], occStart: Date, occEnd: Date, recurring: boolean): CalendarEvent => {
      const pick = (n: string) => props.find((p) => p.name === n)?.value ?? ev.props.find((p) => p.name === n)?.value;
      const title = unescapeText(pick("SUMMARY") ?? "Event").trim();
      const description = htmlToText(unescapeText(pick("DESCRIPTION") ?? ""));
      const location = unescapeText(pick("LOCATION") ?? "").trim();
      const url = pick("URL") ?? opts.eventUrl?.(title, occStart) ?? null;
      const meeting = MEETING_RE.exec(`${pick("DESCRIPTION") ?? ""} ${pick("URL") ?? ""} ${location}`);
      return {
        id: `${uid}@${occStart.toISOString()}`,
        uid,
        title,
        start: occStart.toISOString(),
        end: occEnd.toISOString(),
        allDay: start.allDay,
        location,
        description,
        url,
        meetingUrl: meeting ? meeting[0].replace(/[.,;]+$/, "") : null,
        category: categorize(title),
        recurring,
        source: opts.source ?? "council",
      };
    };

    const rruleP = get("RRULE");
    if (!rruleP) {
      const end = new Date(startUtc.getTime() + durationMs);
      if (end > opts.from && startUtc < opts.to) out.push(base(ev.props, startUtc, end, false));
      continue;
    }

    // Build an rrule set on floating wall-clock time so DST is handled when converting back.
    const lines = [`DTSTART:${fmtFloating(floating(start))}`, `RRULE:${rruleP.value}`];
    for (const ex of ev.props.filter((p) => p.name === "EXDATE")) {
      for (const v of ex.value.split(",")) {
        const pd = parseDate({ ...ex, value: v });
        const wall = pd.utc ? utcToWall(new Date(Date.UTC(pd.y, pd.mo - 1, pd.d, pd.h, pd.mi, pd.s)), tz) : floating(pd);
        lines.push(`EXDATE:${fmtFloating(wall)}`);
      }
    }
    const set = rrulestr(lines.join("\n"), { forceset: true });
    // Widen the window by a day on each side; filter precisely after converting.
    const occ = set.between(new Date(opts.from.getTime() - 2 * 86_400_000 - durationMs), new Date(opts.to.getTime() + 2 * 86_400_000), true);
    for (const f of occ) {
      const s = start.allDay
        ? zonedToUtc(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate(), 0, 0, 0, tz)
        : zonedToUtc(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate(), f.getUTCHours(), f.getUTCMinutes(), f.getUTCSeconds(), tz);
      const override = overrides.get(`${uid}|${s.toISOString()}`);
      let occStart = s;
      let occEnd = new Date(s.getTime() + durationMs);
      if (override) {
        const os = override.find((p) => p.name === "DTSTART");
        const oe = override.find((p) => p.name === "DTEND");
        if (os) occStart = toUtc(parseDate(os), defaultTz);
        occEnd = oe ? toUtc(parseDate(oe), defaultTz) : new Date(occStart.getTime() + durationMs);
        if ((override.find((p) => p.name === "STATUS")?.value ?? "").toUpperCase() === "CANCELLED") continue;
      }
      if (occEnd > opts.from && occStart < opts.to) out.push(base(override ?? ev.props, occStart, occEnd, true));
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

function utcToWall(d: Date, tz: string): Date {
  const parts = Object.fromEntries(
    zoneFormatter(tz, { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second));
}

const sameTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Adds the parish's events to the council's. A parish event with the same title and start as a
 * council event is the same event posted on both sites, so only the council's copy is kept.
 */
export function mergeCalendars(council: CalendarEvent[], parish: CalendarEvent[]): CalendarEvent[] {
  const seen = new Set(council.map((e) => `${e.start}|${sameTitle(e.title)}`));
  const extra = parish.filter((e) => !seen.has(`${e.start}|${sameTitle(e.title)}`));
  return [...council, ...extra].sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

/** Parish events link to the parish site's event list (the feed has no per-event URL). */
export function parishEventsUrl(icsUrl: string) {
  const origin = new URL(icsUrl).origin;
  return (): string => `${origin}/events`;
}

/**
 * eCatholic event pages use /events/{slug} from the title (lowercase, non-letters become hyphens).
 * The ICS feed often has no URL property, so we build the same path the website uses.
 */
export function websiteEventUrl(website: string) {
  const base = website.replace(/\/$/, "");
  return (title: string): string => {
    const slug = title
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&/g, " ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return slug ? `${base}/events/${slug}` : `${base}/events`;
  };
}

/** @deprecated Prefer websiteEventUrl so "View on website" opens the event, not the calendar index. */
export function websiteCalendarUrl(website: string) {
  return websiteEventUrl(website);
}
