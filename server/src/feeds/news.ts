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

/** Parses the eCatholic news RSS (images live only inside the escaped description HTML). */
export function parseNews(xml: string, website: string): NewsItem[] {
  const parser = new XMLParser({ ignoreAttributes: false, processEntities: true, htmlEntities: true });
  const doc = parser.parse(xml);
  const raw = doc?.rss?.channel?.item ?? [];
  const items = Array.isArray(raw) ? raw : [raw];
  return items.map((it: Record<string, unknown>) => {
    // eCatholic escapes the description twice, so it still reads `&lt;div&gt;` after XML parsing.
    const html = unescapeHtml(String(it.description ?? ""));
    const guid = typeof it.guid === "object" && it.guid ? String((it.guid as Record<string, unknown>)["#text"]) : String(it.guid ?? it.link);
    const date = new Date(String(it["dc:date"] ?? it.pubDate ?? ""));
    return {
      id: guid,
      title: decodeEntities(String(it.title ?? "")).trim(),
      link: String(it.link ?? ""),
      published: Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString(),
      imageUrl: firstImage(html, website),
      summary: preview(htmlToText(html)),
    };
  });
}
