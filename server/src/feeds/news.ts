import { XMLParser } from "fast-xml-parser";
import { decodeEntities, htmlToText, unescapeHtml } from "../util/html.js";
import { zonedToUtc } from "../util/time.js";
import type { DB } from "../db.js";

export interface NewsItem {
  id: string;
  title: string;
  link: string;
  published: string; // ISO
  imageUrl: string | null;
  summary: string;
}

const SUMMARY_LIMIT = 400;

/** Plain-text preview: cut at a word boundary so the row never ends mid-word. */
function preview(text: string): string {
  if (text.length <= SUMMARY_LIMIT) return text;
  const cut = text.slice(0, SUMMARY_LIMIT);
  const space = cut.lastIndexOf(" ");
  return `${(space > SUMMARY_LIMIT * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The post's first picture as an absolute http(s) URL, resolving the site's relative /pictures/ paths. */
function firstImage(html: string, website: string): string | null {
  const src = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i.exec(html)?.[1];
  if (!src) return null;
  try {
    const url = new URL(decodeEntities(src).trim(), `${website.replace(/\/$/, "")}/`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** One post from the feed, with the full text and picture details the Apple TV display needs. */
export interface NewsEntry {
  item: NewsItem;
  /** The whole post as plain text (the item's summary is cut short). */
  text: string;
  /** The first picture inside the post's text: how older posts carry their photo. */
  textImageUrl: string | null;
  /** The post's featured image (media:content): how newer posts carry their photo. eCatholic serves a smaller copy here. */
  featuredImageUrl: string | null;
}

/** media:content's url, when it's an image with an absolute or site-relative http(s) address. */
function featuredImage(it: Record<string, unknown>, website: string): string | null {
  const raw = it["media:content"];
  const media = (Array.isArray(raw) ? raw : [raw]).find((m) => m && typeof m === "object") as Record<string, unknown> | undefined;
  const url = media?.["@_url"];
  if (typeof url !== "string" || !url.trim()) return null;
  const medium = String(media?.["@_medium"] ?? "image");
  const type = String(media?.["@_type"] ?? "image/");
  if (medium !== "image" && !type.startsWith("image/")) return null;
  try {
    const abs = new URL(decodeEntities(url).trim(), `${website.replace(/\/$/, "")}/`);
    return abs.protocol === "https:" || abs.protocol === "http:" ? abs.toString() : null;
  } catch {
    return null;
  }
}

/** Parses the eCatholic news RSS into posts with their full text and both kinds of picture. */
export function parseNewsEntries(xml: string, website: string): NewsEntry[] {
  const parser = new XMLParser({ ignoreAttributes: false, processEntities: true, htmlEntities: true });
  const doc = parser.parse(xml);
  const raw = doc?.rss?.channel?.item ?? [];
  const items = Array.isArray(raw) ? raw : [raw];
  return items.map((it: Record<string, unknown>) => {
    // eCatholic escapes the description twice, so it still reads `&lt;div&gt;` after XML parsing.
    const html = unescapeHtml(String(it.description ?? ""));
    const guid = typeof it.guid === "object" && it.guid ? String((it.guid as Record<string, unknown>)["#text"]) : String(it.guid ?? it.link);
    const date = new Date(String(it["dc:date"] ?? it.pubDate ?? ""));
    const text = htmlToText(html);
    const textImageUrl = firstImage(html, website);
    const featuredImageUrl = featuredImage(it, website);
    return {
      item: {
        id: guid,
        title: decodeEntities(String(it.title ?? "")).trim(),
        link: String(it.link ?? ""),
        published: Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString(),
        // Older posts put the photo in the text; newer ones (December 2026 on) only set it as the featured image.
        imageUrl: textImageUrl ?? featuredImageUrl,
        summary: preview(text),
      },
      text,
      textImageUrl,
      featuredImageUrl,
    };
  });
}

/** Parses the eCatholic news RSS (older posts keep the photo in the text, newer ones as the featured image). */
export function parseNews(xml: string, website: string): NewsItem[] {
  return parseNewsEntries(xml, website).map((e) => e.item);
}

/** How far back the app's News tab goes. */
export const NEWS_DAYS = 365;
/** The website's "See More" pages hold 20 posts each; this many are read at most, after the RSS feed's own 20. */
const MAX_STREAM_PAGES = 6;

/** The website's "See More" list of older posts, starting at the given post (0 is the newest). */
export function newsStreamUrl(website: string, startItem: number): string {
  return `${website.replace(/\/$/, "")}/aggregateStream/NEWS?startMonth=&startItem=${startItem}&numberItems=20&page=1`;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DATE_TEXT = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\b/i;

/**
 * Reads the posts in one of the website's "See More" pages (eCatholic's aggregateStream). Each post links to
 * /news/<slug> from its picture, its title and Read More, and shows its date as "February 19, 2026". The feed only
 * holds the newest 20 posts, so this is how the app gets the rest of the year. A link with no date after it (a menu,
 * say) isn't a post. Dates are midnight in the council's time zone, as in the feed.
 */
export function parseNewsStream(html: string, website: string, timeZone: string): NewsItem[] {
  const base = website.replace(/\/$/, "");
  const host = new URL(`${base}/`).host;
  const absolute = (href: string) => {
    try {
      const u = new URL(decodeEntities(href).trim(), `${base}/`);
      return u.host === host && /^\/news\/[^/?#]+\/?$/.test(u.pathname) ? `${u.origin}${u.pathname.replace(/\/$/, "")}` : null;
    } catch {
      return null;
    }
  };
  type Post = { link: string; title: string; imageUrl: string | null; from: number; to: number };
  const posts: Post[] = [];
  let open: Post | undefined;
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const link = absolute(m[1]);
    const at = m.index ?? 0;
    // A post's text runs from its first link to the first link that isn't its own (the next post, or a menu).
    if (open && open.link !== link) {
      open.to = at;
      open = undefined;
    }
    if (!link) continue;
    let post = open;
    if (!post) {
      post = { link, title: "", imageUrl: null, from: at, to: html.length };
      posts.push(post);
      open = post;
    }
    const inner = m[2];
    const img = inner.match(/<img\b[^>]*?\b(?:data-src|src)\s*=\s*["']([^"']+)["']/i);
    if (img && !post.imageUrl) {
      try {
        const u = new URL(decodeEntities(img[1]).trim(), `${base}/`);
        if (u.protocol === "https:" || u.protocol === "http:") post.imageUrl = u.toString();
      } catch {
        // Not a usable picture.
      }
    }
    const text = decodeEntities(inner.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    if (text && !post.title && !/^(read more|continue reading|more)\b/i.test(text)) post.title = text;
  }
  const out: NewsItem[] = [];
  const seen = new Set<string>();
  for (const p of posts) {
    if (!p.title || seen.has(p.link)) continue;
    const text = decodeEntities(html.slice(p.from, p.to).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
    const date = DATE_TEXT.exec(text);
    if (!date) continue;
    seen.add(p.link);
    const published = zonedToUtc(Number(date[3]), MONTHS.indexOf(date[1].toLowerCase()) + 1, Number(date[2]), 0, 0, 0, timeZone);
    const summary = text
      .slice(date.index + date[0].length)
      .replace(/\bSee More\b[\s\S]*$/i, "")
      .replace(/\bRead More\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    out.push({ id: p.link, title: p.title, link: p.link, published: published.toISOString(), imageUrl: p.imageUrl, summary: preview(summary) });
  }
  return out;
}

/**
 * The app's News tab: the RSS feed's posts, then older ones from the website's "See More" pages until a year back.
 * If the older pages can't be read, the feed's posts still come back; if the feed can't be read, the first page stands in.
 */
export async function newsForYear(
  fetchText: (url: string) => Promise<string>,
  opts: { feedUrl: string; website: string; timeZone: string; now?: Date },
): Promise<NewsItem[]> {
  let items: NewsItem[];
  try {
    items = parseNews(await fetchText(opts.feedUrl), opts.website);
  } catch (e) {
    // The feed can fail while the website's pages still load: its first "See More" page holds the same newest 20 posts.
    console.error("news feed failed, reading the website's news page instead", e);
    items = parseNewsStream(await fetchText(newsStreamUrl(opts.website, 0)), opts.website, opts.timeZone);
    if (!items.length) throw new Error(`news feed failed (${String(e)}) and the website's news page had no posts`);
  }
  const cutoff = (opts.now ?? new Date()).getTime() - NEWS_DAYS * 86400_000;
  const key = (link: string) => link.replace(/\/$/, "").toLowerCase();
  const seen = new Set(items.map((i) => key(i.link)));
  const oldest = () => Math.min(...items.map((i) => Date.parse(i.published)));
  for (let page = 0; page < MAX_STREAM_PAGES && items.length && oldest() > cutoff; page++) {
    let older: NewsItem[];
    try {
      older = parseNewsStream(await fetchText(newsStreamUrl(opts.website, 20 * (page + 1))), opts.website, opts.timeZone);
    } catch (e) {
      console.error("older news failed", e);
      break;
    }
    const fresh = older.filter((i) => !seen.has(key(i.link)) && Date.parse(i.published) >= cutoff);
    for (const i of fresh) seen.add(key(i.link));
    items.push(...fresh);
    if (!older.length || older.some((i) => Date.parse(i.published) < cutoff)) break;
  }
  return items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}

/** Where the last news list that loaded is kept (dashboard_settings), for when the website can't be read. */
const LAST_NEWS_KEY = "news_last_good";

export async function loadLastNews(db: DB): Promise<NewsItem[] | null> {
  const row = await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = ?", LAST_NEWS_KEY);
  if (!row) return null;
  const items = JSON.parse(row.value);
  return Array.isArray(items) ? (items as NewsItem[]) : null;
}

/** Keeps the list, writing only when it changed. */
export async function saveLastNews(db: DB, items: NewsItem[]): Promise<void> {
  if (!items.length) return;
  const value = JSON.stringify(items);
  const row = await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = ?", LAST_NEWS_KEY);
  if (row?.value === value) return;
  await db.run("INSERT INTO dashboard_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", LAST_NEWS_KEY, value);
}
