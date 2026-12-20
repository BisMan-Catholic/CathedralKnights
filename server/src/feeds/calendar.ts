import * as rruleNs from "rrule";
import { decodeEntities, htmlToText } from "../util/html.js";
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
  /** How it repeats, only when asked for with `includeRepeat` (the Apple TV display), so the app's /events stays as it was. */
  repeat?: Repeat | null;
}

export interface Repeat {
  /** "other" covers every second week, every few months and the like. */
  frequency: "daily" | "weekly" | "monthly" | "yearly" | "other";
  /** In words: "Every Saturday", "4th Sunday of the month". */
  label: string;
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
  /** Add each event's `repeat` (how often it happens). */
  includeRepeat?: boolean;
}

const WEEKDAYS: Record<string, string> = { MO: "Monday", TU: "Tuesday", WE: "Wednesday", TH: "Thursday", FR: "Friday", SA: "Saturday", SU: "Sunday" };
const ordinal = (n: number) => (n === -1 ? "Last" : n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);

/** Describes an RRULE value in words, for the few patterns eCatholic writes. */
export function describeRepeat(rrule: string): Repeat {
  const parts = Object.fromEntries(rrule.split(";").map((p) => p.split("=") as [string, string]).map(([k, v]) => [k.toUpperCase(), v ?? ""]));
  const interval = Number(parts.INTERVAL ?? 1) || 1;
  const days = (parts.BYDAY ?? "").split(",").filter(Boolean);
  const freq = (parts.FREQ ?? "").toUpperCase();
  if (interval > 1) {
    const unit = freq === "WEEKLY" ? "weeks" : freq === "MONTHLY" ? "months" : freq === "DAILY" ? "days" : "years";
    return { frequency: "other", label: interval === 2 && freq === "WEEKLY" && days.length ? `Every other ${days.map((d) => WEEKDAYS[d.slice(-2)] ?? d).join(" and ")}` : `Every ${interval} ${unit}` };
  }
  if (freq === "DAILY") return { frequency: "daily", label: "Every day" };
  if (freq === "YEARLY") return { frequency: "yearly", label: "Every year" };
  if (freq === "WEEKLY") {
    const names = days.map((d) => WEEKDAYS[d.slice(-2)]).filter(Boolean);
    return { frequency: "weekly", label: names.length ? `Every ${names.join(" and ")}` : "Every week" };
  }
  if (freq === "MONTHLY") {
    // BYDAY=SU;BYSETPOS=4 and BYDAY=4SU both mean the 4th Sunday.
    const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(days[0] ?? "");
    const pos = Number(m?.[1] ?? parts.BYSETPOS ?? NaN);
    if (m && days.length === 1 && Number.isFinite(pos) && pos !== 0 && WEEKDAYS[m[2]]) return { frequency: "monthly", label: `${ordinal(pos)} ${WEEKDAYS[m[2]]} of the month` };
    const day = Number(parts.BYMONTHDAY);
    if (Number.isFinite(day) && day > 0) return { frequency: "monthly", label: `The ${ordinal(day)} of every month` };
    return { frequency: "monthly", label: "Every month" };
  }
  return { frequency: "other", label: "Repeats" };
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
        ...(opts.includeRepeat ? { repeat: get("RRULE") ? describeRepeat(get("RRULE")!.value) : null } : {}),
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

/** An event as the website's events page lists it: the page its title opens and its picture, full size. */
export interface ListedEvent {
  url: string;
  imageUrl: string | null;
}

/** An event title as the events page and the calendar feed can both spell it, for matching the two. */
export const eventTitleKey = (title: string) =>
  decodeEntities(title).normalize("NFKC").replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The events on the website's events page (/events), by title: where each title's link goes and its picture. The
 * calendar feed has neither, and an event's page can't be worked out from its title ("Men's Movie Night" opens
 * /events/mens-movie-night-2, the men's groups open their tab on the Men page). The page shows a small copy of each
 * picture under /pictures-calendar-thumb/; the full-size one is the same file under /pictures/. A repeating event's
 * link to one day's page (/events/the-forge/20261221) becomes its page (/events/the-forge).
 */
export function listedEvents(html: string, website: string): Map<string, ListedEvent> {
  const base = website.replace(/\/$/, "");
  const absolute = (href: string) => {
    try {
      return new URL(decodeEntities(href), `${base}/`).toString();
    } catch {
      return null;
    }
  };
  const thumbs = new Map<string, string>();
  const titles: [string, string][] = [];
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = absolute(m[1]);
    if (!href) continue;
    const inner = m[2];
    const img = inner.match(/<img\b[^>]*?\b(?:data-src|src)\s*=\s*["']([^"']*\/pictures-calendar-thumb\/[^"']+)["']/i);
    if (img) {
      if (!thumbs.has(href)) thumbs.set(href, decodeEntities(img[1]).replace("/pictures-calendar-thumb/", "/pictures/"));
      continue;
    }
    const text = inner.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    if (text && !/^(read more|more info|see more|sign up|join meeting|volunteer)/i.test(text)) titles.push([text, href]);
  }
  const out = new Map<string, ListedEvent>();
  for (const [text, href] of titles) {
    const key = eventTitleKey(text);
    if (out.has(key) || !thumbs.has(href) && !/\/events\/|#tabContent/i.test(href)) continue;
    out.set(key, { url: href.replace(/(\/events\/[^/?#]+)\/\d{8}(?=$|[?#])/, "$1"), imageUrl: thumbs.get(href) ?? null });
  }
  return out;
}

/** Each event's page: the one the events page links its title to, else the address worked out from its title. */
export function listedEventUrl(listed: Map<string, ListedEvent>, website: string) {
  const guess = websiteEventUrl(website);
  return (title: string) => listed.get(eventTitleKey(title))?.url ?? guess(title);
}

/** @deprecated Prefer websiteEventUrl so "View on website" opens the event, not the calendar index. */
export function websiteCalendarUrl(website: string) {
  return websiteEventUrl(website);
}
