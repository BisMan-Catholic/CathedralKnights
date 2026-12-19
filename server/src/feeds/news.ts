import { XMLParser } from "fast-xml-parser";
import { decodeEntities, htmlToText, unescapeHtml } from "../util/html.js";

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
