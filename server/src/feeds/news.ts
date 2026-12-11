import { XMLParser } from "fast-xml-parser";
import { htmlToText } from "./calendar.js";

export interface NewsItem {
  id: string;
  title: string;
  link: string;
  published: string; // ISO
  imageUrl: string | null;
  summary: string;
}

/** Parses the eCatholic news RSS (images live only inside the escaped description HTML). */
export function parseNews(xml: string, website: string): NewsItem[] {
  const parser = new XMLParser({ ignoreAttributes: false, processEntities: true, htmlEntities: true });
  const doc = parser.parse(xml);
  const raw = doc?.rss?.channel?.item ?? [];
  const items = Array.isArray(raw) ? raw : [raw];
  const base = website.replace(/\/$/, "");
  return items.map((it: Record<string, unknown>) => {
    const html = String(it.description ?? "");
    const img = /<img[^>]+src=["']([^"']+)["']/i.exec(html)?.[1];
    const guid = typeof it.guid === "object" && it.guid ? String((it.guid as Record<string, unknown>)["#text"]) : String(it.guid ?? it.link);
    const date = new Date(String(it["dc:date"] ?? it.pubDate ?? ""));
    return {
      id: guid,
      title: String(it.title ?? "").trim(),
      link: String(it.link ?? ""),
      published: Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString(),
      imageUrl: img ? (img.startsWith("http") ? img : `${base}${img.startsWith("/") ? "" : "/"}${img}`) : null,
      summary: htmlToText(html).slice(0, 400),
    };
  });
}
