import type { DB } from "../db.js";
import { now } from "../db.js";
import { decodeEntities } from "../util/html.js";
import { zoneFormatter } from "../util/time.js";
import type { CalendarEvent } from "./calendar.js";
import type { NewsEntry, NewsItem } from "./news.js";
import type { ResolvedLayout } from "../display-layouts.js";
import { SLIDE_KINDS, type SlideKind } from "../settings.js";

/**
 * The Apple TV display: a loop of slides built from what officers already post on the website, so
 * nothing has to be made twice. Award winners come from news posts and are kept in the database,
 * because the news feed only holds the last 20 posts and a Knight of the Year would drop out of it.
 */

export type AwardKind = "knightOfMonth" | "familyOfMonth" | "knightOfYear" | "familyOfYear";

export interface Award {
  kind: AwardKind;
  /** "2027-01" for a month, "2026" for a year, so periods sort as text. */
  period: string;
  /** "January 2027" or "2026". */
  label: string;
  /** Who was chosen, as the post names them ("Robert Schmidt", "Dave and Kylee Sandy Family"), or null if the post's wording wasn't recognized. */
  name: string | null;
  link: string;
  postId: string;
  published: string;
  /** The picture in the post's text (older posts), else the featured image (newer posts). */
  textImageUrl: string | null;
  featuredImageUrl: string | null;
  /** The post's own words, shown on the slide ("Brother Knight … has been chosen as the January 2027 Knight of the Month!"). */
  text: string;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_RE = new RegExp(`\\b(${MONTHS.join("|")})\\s+(\\d{4})\\s+(knight\\s+(?:and|&)\\s+family|family\\s+(?:and|&)\\s+knight|knight|family)\\s+of\\s+the\\s+month\\b`, "i");
const YEAR_RE = /\b(\d{4})\s+(knight\s+(?:and|&)\s+family|family\s+(?:and|&)\s+knight|knight|family)\s+of\s+the\s+year\b/i;
const YEAR_AFTER_RE = /\b(knight\s+(?:and|&)\s+family|family\s+(?:and|&)\s+knight|knight|family)\s+of\s+the\s+year(?:\s+(?:for\s+)?(\d{4}))?\b/i;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/** Words in front of a name that aren't part of it. */
const LEAD_IN = /^(?:congratulations(?:\s+to)?\s+|the\s+|our\s+|brother\s+knight\s+|sir\s+knight\s+|worthy\s+|knight\s+)+/i;

function cleanName(raw: string): string | null {
  const name = raw.replace(/\s+/g, " ").replace(LEAD_IN, "").replace(/[\s,;:!.]+$/, "").trim();
  if (!name || name.length > 140 || /\b(of the (month|year))\b/i.test(name)) return null;
  return name;
}

/**
 * Finds who was chosen in a post's text. Posts say "The Smith Family have been chosen as the January Family
 * of the Month!", "Brother Knight John Doe has been chosen as…", or, in the older combined posts, "John Doe is
 * the Knight of the Month, and the Smith family is the Family of the Month."
 */
export function awardName(text: string, word: "knight" | "family", combined: boolean): string | null {
  const clauses = text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // markdown links from htmlToText
    .split(/(?<=[.!?])\s+|\n+|,\s+and\s+(?=the\s|\w+\s+(?:is|are|was|has|have)\b)|;\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);
  const chosen = /^(.*?)\s+(?:has|have)\s+been\s+(?:chosen|selected|named|voted)\b/i;
  const isThe = /^(.*?)\s+(?:is|are|was|were)\s+(?:(?:chosen|selected|named|voted)\s+(?:as\s+)?)?(?:(?:the|our)\s+)?(?:[\w']+\s+)?(?:\d{4}\s+)?(?:knight|family)\s+of\s+the\s+(?:month|year)/i;
  const about = new RegExp(`\\b${word}\\s+of\\s+the\\s+(?:month|year)\\b`, "i");
  const pick = (c: string) => chosen.exec(c)?.[1] ?? isThe.exec(c)?.[1] ?? /^congratulations(?:\s+to)?\s+(.+?)(?:,|!|\s+(?:on|for)\b|$)/i.exec(c)?.[1];
  // A clause naming this award first; a single-award post may name it in one sentence and the award in the title only.
  for (const c of clauses.filter((c) => about.test(c))) {
    const n = pick(c);
    if (n) return cleanName(n);
  }
  if (combined) return null;
  for (const c of clauses) {
    const n = pick(c);
    if (n) return cleanName(n);
  }
  return null;
}

/** Reads the award (or awards) a news post announces from its title. */
export function awardsFromEntry(e: NewsEntry): Award[] {
  const title = e.item.title;
  const base = { link: e.item.link, postId: e.item.id, published: e.item.published, textImageUrl: e.textImageUrl, featuredImageUrl: e.featuredImageUrl, text: shortText(e.text, 400) };
  const kindsFor = (who: string, unit: "Month" | "Year"): [AwardKind, "knight" | "family"][] => {
    const w = who.toLowerCase();
    const both = /\band\b|&/.test(w);
    return [
      ...(both || w.startsWith("knight") ? [[`knightOf${unit}` as AwardKind, "knight"] as [AwardKind, "knight"]] : []),
      ...(both || w.startsWith("family") ? [[`familyOf${unit}` as AwardKind, "family"] as [AwardKind, "family"]] : []),
    ];
  };
  const m = MONTH_RE.exec(title);
  if (m) {
    const month = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    const kinds = kindsFor(m[3], "Month");
    return kinds.map(([kind, word]) => ({
      ...base,
      kind,
      period: `${m[2]}-${String(month).padStart(2, "0")}`,
      label: `${capital(m[1])} ${m[2]}`,
      name: awardName(e.text, word, kinds.length > 1),
    }));
  }
  const y = YEAR_RE.exec(title);
  const ya = y ? null : YEAR_AFTER_RE.exec(title);
  if (y || ya) {
    // A title without a year ("Knight of the Year announced") goes by the year it was posted.
    const year = y?.[1] ?? ya?.[2] ?? e.item.published.slice(0, 4);
    const kinds = kindsFor((y?.[2] ?? ya?.[1])!, "Year");
    return kinds.map(([kind, word]) => ({ ...base, kind, period: year, label: year, name: awardName(e.text, word, kinds.length > 1) }));
  }
  return [];
}

/**
 * The main picture on one of the website's pages (a news post or an event): eCatholic keeps uploads under
 * /pictures/, and the site's own icon (in the footer) is left out. The page's og:image is no help: on event pages
 * and older posts it's the council shield, whatever the page shows.
 */
export function pagePicture(html: string, pageUrl: string): string | null {
  for (const m of html.matchAll(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    let url: URL;
    try {
      url = new URL(decodeEntities(m[1]).trim(), pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    if (!/\/pictures\//.test(url.pathname)) continue;
    if (/apple-touch-icon|favicon/i.test(decodeURIComponent(url.pathname))) continue;
    return url.toString();
  }
  return null;
}

/** Keeps the awards found in the feed, writing only the ones that are new or changed. */
export async function saveAwards(db: DB, awards: Award[]): Promise<void> {
  if (!awards.length) return;
  const rows = await db.all<{ kind: string; period: string; label: string; name: string | null; link: string; post_id: string; published_at: string; text_image_url: string | null; featured_image_url: string | null; text: string }>(
    "SELECT kind, period, label, name, link, post_id, published_at, text_image_url, featured_image_url, text FROM display_awards",
  );
  const have = new Map(rows.map((r) => [`${r.kind}|${r.period}`, r]));
  const writes: [string, (string | number | null)[]][] = [];
  // When two posts name the same award (a correction), the newer one wins.
  const latest = new Map<string, Award>();
  for (const a of awards) {
    const k = `${a.kind}|${a.period}`;
    const prev = latest.get(k);
    if (!prev || a.published > prev.published) latest.set(k, a);
  }
  for (const a of latest.values()) {
    const r = have.get(`${a.kind}|${a.period}`);
    if (r && r.published_at > a.published) continue;
    if (r && r.label === a.label && r.name === a.name && r.link === a.link && r.post_id === a.postId && r.published_at === a.published && r.text_image_url === a.textImageUrl && r.featured_image_url === a.featuredImageUrl && r.text === a.text) continue;
    writes.push([
      `INSERT INTO display_awards (kind, period, label, name, link, post_id, published_at, text_image_url, featured_image_url, text, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (kind, period) DO UPDATE SET label = excluded.label, name = excluded.name, link = excluded.link, post_id = excluded.post_id,
         published_at = excluded.published_at, text_image_url = excluded.text_image_url, featured_image_url = excluded.featured_image_url,
         text = excluded.text, updated_at = excluded.updated_at`,
      [a.kind, a.period, a.label, a.name, a.link, a.postId, a.published, a.textImageUrl, a.featuredImageUrl, a.text, now()],
    ]);
  }
  if (writes.length) await db.batch(writes);
}

export async function latestAwards(db: DB): Promise<Award[]> {
  const rows = await db.all<{ kind: AwardKind; period: string; label: string; name: string | null; link: string; post_id: string; published_at: string; text_image_url: string | null; featured_image_url: string | null; text: string }>(
    `SELECT a.* FROM display_awards a
     WHERE a.period = (SELECT MAX(b.period) FROM display_awards b WHERE b.kind = a.kind)`,
  );
  return rows.map((r) => ({
    kind: r.kind,
    period: r.period,
    label: r.label,
    name: r.name,
    link: r.link,
    postId: r.post_id,
    published: r.published_at,
    textImageUrl: r.text_image_url,
    featuredImageUrl: r.featured_image_url,
    text: r.text ?? "",
  }));
}

/**
 * How long a page's picture is trusted before looking again: a day when there was one, so a changed picture shows the
 * next day, and an hour when there wasn't, so a picture just added to an event shows within the hour.
 */
const DAY = 86_400;
const PICTURE_FOUND_TTL = DAY;
const PICTURE_MISSING_TTL = 3_600;

/**
 * Pictures from the website's own pages (events have none in the calendar feed; newer posts' featured image is
 * a small copy). Each page is read at most once an hour (no picture yet) or a day and remembered, and only a few new pages are read
 * per request so a cold start stays quick.
 */
export async function pagePictures(db: DB, pages: string[], fetchText: (url: string) => Promise<string>, maxFetches = 4): Promise<Map<string, string | null>> {
  const unique = [...new Set(pages.filter(Boolean))];
  const out = new Map<string, string | null>();
  if (!unique.length) return out;
  const rows = await db.all<{ page_url: string; image_url: string | null; checked_at: number }>(
    `SELECT page_url, image_url, checked_at FROM display_pictures WHERE page_url IN (${unique.map(() => "?").join(", ")})`,
    ...unique,
  );
  const cached = new Map(rows.map((r) => [r.page_url, r]));
  const t = now();
  const stale: string[] = [];
  for (const p of unique) {
    const r = cached.get(p);
    if (r) out.set(p, r.image_url);
    if (!r || t - Number(r.checked_at) > (r.image_url ? PICTURE_FOUND_TTL : PICTURE_MISSING_TTL)) stale.push(p);
  }
  const toFetch = stale.slice(0, maxFetches);
  const found = await Promise.all(
    toFetch.map(async (p) => {
      try {
        return [p, pagePicture(await fetchText(p), p)] as const;
      } catch {
        // A page that can't be read (renamed, site down) keeps its last picture and is tried again tomorrow.
        return [p, cached.get(p)?.image_url ?? null] as const;
      }
    }),
  );
  if (found.length) {
    await db.batch(
      found.map(([p, img]) => [
        "INSERT INTO display_pictures (page_url, image_url, checked_at) VALUES (?, ?, ?) ON CONFLICT (page_url) DO UPDATE SET image_url = excluded.image_url, checked_at = excluded.checked_at",
        [p, img, t],
      ]),
    );
    for (const [p, img] of found) out.set(p, img);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Slides

export interface DisplayOptions {
  timeZone: string;
  councilName: string;
  councilNumber: string;
  joinUrl: string | null;
  /** The join slide's QR code, uploaded on the Slides tab. Without it the TV makes one for joinUrl. */
  joinQrImageUrl?: string | null;
  /** The meeting slide's logo, uploaded on the Slides tab. Without it the slide uses the meeting's picture on the website. */
  meetingLogoUrl?: string | null;
  /** Custom slides made on the Slides tab and turned on, in the order they were made, each placed after a kind of slide. */
  customSlides?: CustomSlide[];
  /** Kinds of slide turned off on the dashboard's Slides tab. Missing kinds are shown. */
  show?: Partial<Record<SlideKind, boolean>>;
  now?: Date;
}

export type Slide = (
  | { type: "meeting"; id: string; heading: string; date: string; time: string; location: string; start: string; imageUrl: string | null }
  | { type: "award"; id: string; kind: AwardKind; heading: string; period: string; name: string | null; displayName: string | null; imageUrl: string | null; text: string; note: string | null; link: string }
  | { type: "weeklyGroups"; id: string; heading: string; subheading: string; days: { weekday: string; items: { title: string; time: string; location: string; imageUrl: string | null }[] }[] }
  | { type: "monthlyGroups"; id: string; heading: string; subheading: string; items: { title: string; when: string; time: string; next: string; location: string; imageUrl: string | null }[] }
  | { type: "event"; id: string; title: string; date: string; time: string; location: string; summary: string; imageUrl: string | null; start: string }
  | { type: "join"; id: string; heading: string; body: string; url: string; qrImageUrl: string | null; logoUrl: string | null }
  | { type: "custom"; id: string; title: string }
) & {
  /** The slide's layout from the Slides tab, filled in with its content (added by the display feed). */
  layout?: ResolvedLayout;
};

/** Where a custom slide goes in the loop: first, last, or after the slides of one kind. */
export type Placement = "start" | SlideKind | "end";
export interface CustomSlide {
  id: string;
  title: string;
  after: Placement;
}

/** Which kind of slide a built slide is, for placing custom slides. */
function slideKind(s: Slide): SlideKind | null {
  switch (s.type) {
    case "award":
      return s.kind;
    case "custom":
      return null;
    default:
      return s.type;
  }
}

/**
 * Puts each custom slide after the slides of the kind it was placed after. When that kind shows nothing right now
 * (turned off, or nothing on the website), it goes where those slides would have been.
 */
export function placeCustomSlides(slides: Slide[], pictures: CustomSlide[]): Slide[] {
  const rank = (p: Placement) => (p === "start" ? -1 : p === "end" ? SLIDE_KINDS.length : SLIDE_KINDS.indexOf(p));
  const out = [...slides];
  // Later placements first, so earlier inserts don't move the spots of later ones; same placement keeps upload order.
  const groups = new Map<number, CustomSlide[]>();
  for (const p of pictures) {
    const r = rank(p.after);
    if (r < -1) continue;
    groups.set(r, [...(groups.get(r) ?? []), p]);
  }
  for (const r of [...groups.keys()].sort((a, b) => b - a)) {
    let at = 0;
    out.forEach((s, i) => {
      const k = slideKind(s);
      if (k !== null && SLIDE_KINDS.indexOf(k) <= r) at = i + 1;
    });
    out.splice(at, 0, ...groups.get(r)!.map((p): Slide => ({ type: "custom", id: `custom-${p.id}`, title: p.title })));
  }
  return out;
}

/** The next council meeting's picture on the website: the Knights' meeting logo the meeting and join slides show. */
export function meetingPicture(events: CalendarEvent[], pictures: Map<string, string | null>, now = new Date()): string | null {
  const next = events.find((e) => new Date(e.end) > now && e.source === "council" && isCouncilMeeting(e));
  return (next?.url && pictures.get(next.url)) || null;
}

/** The council meeting the meeting slide is about: the next event named Council Meeting, not the officers'. */
export const isCouncilMeeting = (e: CalendarEvent) => /council\s+meeting/i.test(e.title) && !/officer/i.test(e.title);

/**
 * The website pages whose pictures the slides use, most wanted first: award posts without a picture in the feed,
 * the meeting, each weekly and monthly group (its logo) and the one-time events (their flyers).
 */
export function picturePages(events: CalendarEvent[], awards: Award[], show: Partial<Record<SlideKind, boolean>>, now = new Date(), widgets: ReadonlySet<WidgetSource> = new Set()): string[] {
  const on = (kind: SlideKind) => show[kind] !== false;
  // A widget showing groups or events with pictures needs their pictures even with those slides turned off.
  const wants = (kind: SlideKind, source: WidgetSource) => on(kind) || widgets.has(source);
  const upcoming = events.filter((e) => new Date(e.end) > now && e.source === "council");
  // Each repeating event once, by its next time.
  const firstOf = (keep: (e: CalendarEvent) => boolean) => {
    const seen = new Set<string>();
    return upcoming.filter((e) => keep(e) && !seen.has(e.uid) && !!seen.add(e.uid)).map((e) => e.url ?? "");
  };
  const pages = [
    ...awards.filter((a) => !a.textImageUrl && on(a.kind)).map((a) => a.link),
    ...(on("meeting") || on("join") ? upcoming.filter(isCouncilMeeting).slice(0, 1).map((e) => e.url ?? "") : []),
    ...(wants("weeklyGroups", "weekly") ? firstOf((e) => e.repeat?.frequency === "weekly" && e.category !== "meeting") : []),
    ...(wants("monthlyGroups", "monthly") ? firstOf((e) => e.repeat?.frequency === "monthly" && e.category !== "meeting") : []),
    ...(wants("event", "events") ? upcoming.filter((e) => !e.recurring && e.category !== "meeting").slice(0, widgets.has("events") ? MAX_WIDGET_ITEMS : 6).map((e) => e.url ?? "") : []),
  ];
  return [...new Set(pages.filter(Boolean))];
}

const AWARD_HEADINGS: Record<AwardKind, string> = {
  knightOfMonth: "Knight of the Month",
  familyOfMonth: "Family of the Month",
  knightOfYear: "Knight of the Year",
  familyOfYear: "Family of the Year",
};

const AWARD_NOTES: Partial<Record<AwardKind, string>> = {
  knightOfMonth: "A Mass will be offered on behalf of our Brother Knight.",
  familyOfMonth: "A Mass will be offered on behalf of this family.",
};

const CLERGY = /^(?:father|fr\.?|deacon|dcn\.?|bishop|msgr\.?|monsignor|rev\.?|reverend|most\s+rev|brother|sir)\b/i;

/** "Knight Robert Schmidt", the way the slides have always put it, except for clergy and titled Knights. */
export function awardDisplayName(kind: AwardKind, name: string | null): string | null {
  if (!name) return null;
  return kind.startsWith("knight") && !CLERGY.test(name) ? `Knight ${name}` : name;
}

/** Strips markdown links (from htmlToText) and cuts a description to a few readable sentences. */
function shortText(text: string, limit = 240): string {
  const plain = text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= limit) return plain;
  const cut = plain.slice(0, limit);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (stop > limit * 0.5) return cut.slice(0, stop + 1);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > 0 ? space : limit).trimEnd()}…`;
}

const WEEK_ORDER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The period an award still belongs on the screen: a month award for two months after its month, a year award through the next year. */
function stillCurrent(a: Award, today: Date, timeZone: string): boolean {
  const parts = Object.fromEntries(zoneFormatter(timeZone, { year: "numeric", month: "2-digit" }).formatToParts(today).map((p) => [p.type, p.value]));
  const year = Number(parts.year);
  const month = Number(parts.month);
  if (a.kind.endsWith("Year")) return Number(a.period) >= year - 1;
  const [ay, am] = a.period.split("-").map(Number);
  return ay * 12 + am >= year * 12 + month - 2;
}

/**
 * Builds the loop. `events` are the council's upcoming occurrences (with `repeat`), `awards` the latest winner of
 * each kind, and `pictures` maps website pages to their main picture.
 */
export function buildSlides(events: CalendarEvent[], awards: Award[], pictures: Map<string, string | null>, opts: DisplayOptions): Slide[] {
  const today = opts.now ?? new Date();
  const tz = opts.timeZone;
  const date = (iso: string) => zoneFormatter(tz, { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date(iso));
  const time = (e: CalendarEvent) => (e.allDay ? "All day" : zoneFormatter(tz, { hour: "numeric", minute: "2-digit" }).format(new Date(e.start)));
  const weekday = (iso: string) => zoneFormatter(tz, { weekday: "long" }).format(new Date(iso));
  const upcoming = events.filter((e) => new Date(e.end) > today && e.source === "council");
  const slides: Slide[] = [];
  const on = (kind: SlideKind) => opts.show?.[kind] !== false;

  const picture = (e: CalendarEvent) => (e.url && pictures.get(e.url)) || null;
  const nextMeeting = upcoming.find(isCouncilMeeting);
  // The Knights' meeting logo, on the meeting slide and the join slide: uploaded on the Slides tab, or the meeting's picture on the website.
  const meetingLogo = opts.meetingLogoUrl ?? (nextMeeting ? picture(nextMeeting) : null);
  const meeting = on("meeting") && nextMeeting;
  if (meeting) {
    slides.push({
      type: "meeting", id: `meeting-${meeting.id}`, heading: "Next Council Meeting", date: date(meeting.start), time: time(meeting),
      location: meeting.location, start: meeting.start, imageUrl: meetingLogo,
    });
  }

  const order: AwardKind[] = ["knightOfMonth", "familyOfMonth", "knightOfYear", "familyOfYear"];
  for (const kind of order) {
    const a = awards.find((x) => x.kind === kind);
    if (!a || !on(kind) || !stillCurrent(a, today, tz)) continue;
    const imageUrl = a.textImageUrl ?? pictures.get(a.link) ?? a.featuredImageUrl;
    slides.push({
      type: "award",
      id: `award-${kind}-${a.period}`,
      kind,
      heading: kind.endsWith("Year") ? `${a.label} ${AWARD_HEADINGS[kind]}` : AWARD_HEADINGS[kind],
      period: kind.endsWith("Year") ? "" : a.label,
      name: a.name,
      displayName: awardDisplayName(kind, a.name),
      imageUrl,
      text: a.text,
      note: AWARD_NOTES[kind] ?? null,
      link: a.link,
    });
  }

  // Weekly groups: each weekly event's next time this week, grouped by weekday from Monday.
  const weekEnd = new Date(today.getTime() + 7 * DAY * 1000);
  const weekly = new Map<string, CalendarEvent>();
  for (const e of upcoming) {
    if (e.repeat?.frequency !== "weekly" || e.category === "meeting" || new Date(e.start) >= weekEnd) continue;
    if (!weekly.has(e.uid)) weekly.set(e.uid, e);
  }
  if (weekly.size && on("weeklyGroups")) {
    const days = new Map<string, { title: string; time: string; location: string; start: string; imageUrl: string | null }[]>();
    for (const e of weekly.values()) {
      const d = weekday(e.start);
      const list = days.get(d) ?? [];
      list.push({ title: e.title, time: time(e), location: e.location, start: e.start, imageUrl: picture(e) });
      days.set(d, list);
    }
    const wallMinutes = (iso: string) => {
      const p = Object.fromEntries(zoneFormatter(tz, { hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
      return Number(p.hour) * 60 + Number(p.minute);
    };
    slides.push({
      type: "weeklyGroups",
      id: "weekly-groups",
      heading: "Weekly Cathedral Men's Groups",
      subheading: "All men are invited!",
      days: WEEK_ORDER.filter((d) => days.has(d)).map((d) => ({
        weekday: d,
        items: days.get(d)!.sort((a, b) => wallMinutes(a.start) - wallMinutes(b.start)).map(({ title, time, location, imageUrl }) => ({ title, time, location, imageUrl })),
      })),
    });
  }

  // Monthly gatherings (Men's Movie Night, the 1st Wednesday Mass): the next time of each.
  const monthly = new Map<string, CalendarEvent>();
  for (const e of upcoming) {
    if (e.repeat?.frequency !== "monthly" || e.category === "meeting") continue;
    if (!monthly.has(e.uid)) monthly.set(e.uid, e);
  }
  if (monthly.size && on("monthlyGroups")) {
    slides.push({
      type: "monthlyGroups",
      id: "monthly-groups",
      heading: "Monthly at the Cathedral",
      subheading: "All men are invited!",
      items: [...monthly.values()]
        .sort((a, b) => a.start.localeCompare(b.start))
        .slice(0, 6)
        .map((e) => ({ title: e.title, when: e.repeat!.label, time: time(e), next: date(e.start), location: e.location, imageUrl: picture(e) })),
    });
  }

  // One-time events coming up, each on its own slide with its picture from the website.
  const oneTime = on("event") ? upcoming.filter((e) => !e.recurring && e.category !== "meeting").slice(0, 6) : [];
  for (const e of oneTime) {
    slides.push({
      type: "event",
      id: `event-${e.id}`,
      title: e.title,
      date: date(e.start),
      time: e.allDay ? "" : time(e),
      location: e.location,
      summary: shortText(e.description),
      imageUrl: picture(e),
      start: e.start,
    });
  }

  if (opts.joinUrl && on("join")) {
    slides.push({
      type: "join",
      id: "join",
      heading: "Calling all Cathedral Men!",
      body: `Become a member or transfer into Council ${opts.councilNumber} today.`,
      url: opts.joinUrl,
      qrImageUrl: opts.joinQrImageUrl ?? null,
      logoUrl: meetingLogo,
    });
  }
  return opts.customSlides?.length ? placeCustomSlides(slides, opts.customSlides) : slides;
}

// ---- Widgets: lists that fill themselves from the website, placed on any slide ----

/** What a widget lists: the weekly groups, the monthly gatherings, the one-time events coming up, or the news. */
export const WIDGET_SOURCES = ["weekly", "monthly", "events", "news"] as const;
export type WidgetSource = (typeof WIDGET_SOURCES)[number];
export const MAX_WIDGET_ITEMS = 12;

/** One thing a widget can list, with what its settings choose by. */
export interface WidgetItem {
  title: string;
  /** The day it happens, 0 for Sunday to 6 for Saturday, in the council's time zone; null for news. */
  weekday: number | null;
  /** When, in words: "Every Tuesday · 6:30 AM", "4th Sunday of the month · 7:30 PM", "Sunday, December 20 · 6:00 AM". */
  when: string;
  /** Just the time, for a widget that shows one day. */
  time: string;
  place: string;
  imageUrl: string | null;
}
export type WidgetData = Record<WidgetSource, WidgetItem[]>;
export const emptyWidgetData = (): WidgetData => ({ weekly: [], monthly: [], events: [], news: [] });

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Everything the widgets can list right now, in the order they list it. */
export function widgetData(events: CalendarEvent[], news: NewsItem[], pictures: Map<string, string | null>, opts: { timeZone: string; now?: Date }): WidgetData {
  const today = opts.now ?? new Date();
  const tz = opts.timeZone;
  const fmt = (o: Intl.DateTimeFormatOptions) => zoneFormatter(tz, o);
  const timeOf = (e: CalendarEvent) => (e.allDay ? "All day" : fmt({ hour: "numeric", minute: "2-digit" }).format(new Date(e.start)));
  const weekday = (iso: string) => WEEKDAY_INDEX[fmt({ weekday: "short" }).format(new Date(iso))] ?? null;
  const minutes = (iso: string) => {
    const p = Object.fromEntries(fmt({ hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return Number(p.hour) * 60 + Number(p.minute);
  };
  const picture = (e: CalendarEvent) => (e.url && pictures.get(e.url)) || null;
  const upcoming = events.filter((e) => new Date(e.end) > today && e.source === "council" && e.category !== "meeting");
  const firstOf = (keep: (e: CalendarEvent) => boolean, until?: Date) => {
    const seen = new Map<string, CalendarEvent>();
    for (const e of upcoming) if (keep(e) && (!until || new Date(e.start) < until) && !seen.has(e.uid)) seen.set(e.uid, e);
    return [...seen.values()];
  };
  const item = (e: CalendarEvent, when: string): WidgetItem => {
    const time = timeOf(e);
    return { title: e.title, weekday: weekday(e.start), when: e.allDay ? when : `${when} · ${time}`, time, place: e.location, imageUrl: picture(e) };
  };
  const dayName = (iso: string) => fmt({ weekday: "long" }).format(new Date(iso));
  // This week's groups from Monday, each at its next time, by time of day.
  const weekly = firstOf((e) => e.repeat?.frequency === "weekly", new Date(today.getTime() + 7 * DAY * 1000))
    .map((e) => ({ e, day: ((weekday(e.start) ?? 0) + 6) % 7, at: minutes(e.start) }))
    .sort((a, b) => a.day - b.day || a.at - b.at)
    .map(({ e }) => item(e, `Every ${dayName(e.start)}`));
  const monthly = firstOf((e) => e.repeat?.frequency === "monthly").map((e) => item(e, e.repeat!.label));
  const oneTime = upcoming
    .filter((e) => !e.recurring)
    .slice(0, MAX_WIDGET_ITEMS * 3)
    .map((e) => item(e, fmt({ weekday: "long", month: "long", day: "numeric" }).format(new Date(e.start))));
  const posts = news.slice(0, MAX_WIDGET_ITEMS).map((n): WidgetItem => {
    const when = fmt({ month: "long", day: "numeric", year: "numeric" }).format(new Date(n.published));
    return { title: n.title, weekday: null, when, time: when, place: "", imageUrl: n.imageUrl };
  });
  return { weekly, monthly, events: oneTime, news: posts };
}
