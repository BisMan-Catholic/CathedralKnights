import { z } from "zod";
import type { DB } from "./db.js";
import { now } from "./db.js";
import { addLibraryPicture, libraryUrl, type LibraryPicture } from "./display-uploads.js";
import { MAX_WIDGET_ITEMS, WIDGET_SOURCES, type Slide, type WidgetData } from "./feeds/display.js";
import { SLIDE_KINDS, type SlideKind } from "./settings.js";

/**
 * Slide layouts for the Apple TV display, kept on the Slides tab's Edit tab. Each kind of slide has one layout that the
 * website's content fills, and each custom slide has its own. A layout is a set of parts placed on the slide as
 * percentages of its width and height: text (lines whose {placeholders} the slide's content fills), a picture, a QR code,
 * the group boxes, or a widget (a list that fills itself from the website, like this week's Tuesday groups). The server fills each slide's layout in (`resolveLayout`), and the TV and the dashboard draw the
 * result the same way, shrinking a part's text until it fits its box.
 */

const id = z.string().regex(/^[a-z0-9-]{1,30}$/i);
const box = { x: z.number().min(-20).max(120), y: z.number().min(-20).max(120), w: z.number().min(1).max(120), h: z.number().min(1).max(120), hidden: z.boolean().optional() };
const color = z.enum(["white", "gold", "navy"]);
const Line = z.object({ text: z.string().max(800), size: z.number().min(0.5).max(15), color, italic: z.boolean().optional() });
const TextPart = z.object({ id, type: z.literal("text"), ...box, align: z.enum(["left", "center", "right"]), valign: z.enum(["top", "center", "bottom"]), lines: z.array(Line).min(1).max(12) });
const ImagePart = z.object({
  id, type: z.literal("image"), ...box,
  /** photo: the award winner's or event's picture; logo: the council meeting's picture on the website; library: a picture from the Pictures tab. */
  source: z.enum(["photo", "logo", "shield", "library"]),
  pictureId: z.number().int().positive().optional(),
  /** Without a picture, show the council's shield or nothing. */
  fallback: z.enum(["shield", "none"]).optional(),
});
const QrPart = z.object({
  id, type: z.literal("qr"), ...box,
  /** join: the Tap to Join page; link: any web address; library: a QR code picture from the Pictures tab. */
  source: z.enum(["join", "link", "library"]),
  url: z.string().max(500).optional(),
  pictureId: z.number().int().positive().optional(),
});
const GroupsPart = z.object({ id, type: z.literal("groups"), ...box });
const WidgetPart = z.object({
  id, type: z.literal("widget"), ...box,
  source: z.enum(WIDGET_SOURCES),
  /** Only what happens on this day, 0 for Sunday to 6 for Saturday. */
  weekday: z.number().int().min(0).max(6).optional(),
  /** Only titles with these words in them. */
  match: z.string().max(60).optional(),
  count: z.number().int().min(1).max(MAX_WIDGET_ITEMS),
  pictures: z.boolean(),
  /** cards: boxes in rows; list: one under another with the picture beside the words. */
  look: z.enum(["cards", "list"]),
  /** What it says when nothing matches; left empty, the widget shows nothing. */
  empty: z.string().max(120).optional(),
});
export type WidgetSpec = z.infer<typeof WidgetPart>;
export const LayoutSchema = z.object({
  background: z.object({ style: z.enum(["navy", "gradient", "picture"]), pictureId: z.number().int().positive().optional() }),
  parts: z.array(z.discriminatedUnion("type", [TextPart, ImagePart, QrPart, GroupsPart, WidgetPart])).max(30),
});
export type Layout = z.infer<typeof LayoutSchema>;
export type LayoutPart = Layout["parts"][number];
type LineSpec = z.infer<typeof Line>;

const t = (text: string, size: number, color: LineSpec["color"] = "white", italic?: boolean): LineSpec => ({ text, size, color, ...(italic ? { italic } : {}) });

const awardLayout = (): Layout => ({
  background: { style: "navy" },
  parts: [
    { id: "photo", type: "image", x: 6, y: 8, w: 36, h: 84, source: "photo", fallback: "shield" },
    { id: "words", type: "text", x: 46, y: 8, w: 48, h: 84, align: "left", valign: "center", lines: [t("{heading}", 4.2), t("{period}", 2.9), t("{words}", 2.4, "gold"), t("{note}", 1.7)] },
  ],
});
const groupsLayout = (): Layout => ({
  background: { style: "gradient" },
  parts: [
    { id: "title", type: "text", x: 6, y: 4, w: 88, h: 17, align: "center", valign: "center", lines: [t("{heading}", 4.4, "gold"), t("{subheading}", 2.5, "gold")] },
    { id: "groups", type: "groups", x: 6, y: 23, w: 88, h: 63 },
    { id: "footer", type: "text", x: 6, y: 88, w: 88, h: 8, align: "center", valign: "center", lines: [t("Sponsored by: Council {council}", 1.9, "gold")] },
  ],
});

/** Today's slides, as layouts: where the editor starts and what Reset brings back. */
export function defaultLayout(kind: SlideKind): Layout {
  switch (kind) {
    case "meeting":
      return {
        background: { style: "gradient" },
        parts: [
          { id: "words", type: "text", x: 6, y: 8, w: 56, h: 84, align: "left", valign: "center", lines: [t("{heading}", 5.2, "gold"), t("Day:  {date}", 3.2, "gold"), t("Meeting Time:  {time}", 3.2, "gold"), t("{location}", 2.5, "gold")] },
          { id: "logo", type: "image", x: 64, y: 14, w: 30, h: 72, source: "logo", fallback: "shield" },
        ],
      };
    case "knightOfMonth":
    case "familyOfMonth":
    case "knightOfYear":
    case "familyOfYear":
      return awardLayout();
    case "weeklyGroups":
    case "monthlyGroups":
      return groupsLayout();
    case "event":
      return {
        background: { style: "gradient" },
        parts: [
          { id: "flyer", type: "image", x: 6, y: 8, w: 40, h: 84, source: "photo", fallback: "none" },
          { id: "words", type: "text", x: 50, y: 8, w: 44, h: 84, align: "left", valign: "center", lines: [t("UPCOMING EVENT", 1.6, "gold"), t("{title}", 4.4, "gold"), t("{when}", 2.4), t("{location}", 2), t("{summary}", 1.8)] },
        ],
      };
    case "join":
      return {
        background: { style: "navy" },
        parts: [
          { id: "logo", type: "image", x: 6, y: 8, w: 46, h: 30, source: "logo", fallback: "shield" },
          { id: "words", type: "text", x: 6, y: 42, w: 48, h: 50, align: "left", valign: "top", lines: [t("Calling all Cathedral Men!", 4.4), t("Become a member or transfer into Council {council} today.", 2.8)] },
          { id: "qr", type: "qr", x: 60, y: 6, w: 34, h: 74, source: "join" },
          { id: "scan", type: "text", x: 56, y: 82, w: 42, h: 11, align: "center", valign: "center", lines: [t("Scan to join today!", 2.3, "gold")] },
        ],
      };
  }
}

/** A new custom slide: one line of text to start from. */
export const blankLayout = (): Layout => ({
  background: { style: "navy" },
  parts: [{ id: "text-1", type: "text", x: 10, y: 35, w: 80, h: 30, align: "center", valign: "center", lines: [t("New slide", 5)] }],
});

/** A custom slide that is just a picture, as large as fits. */
export const pictureLayout = (pictureId: number): Layout => ({
  background: { style: "navy" },
  parts: [{ id: "picture", type: "image", x: 3, y: 4, w: 94, h: 92, source: "library", pictureId, fallback: "none" }],
});

/** Which saved layout a built slide uses. */
export function layoutKey(s: Slide): SlideKind | null {
  switch (s.type) {
    case "award":
      return s.kind;
    case "custom":
      return null;
    default:
      return s.type;
  }
}

/** The words a slide's layout can show, by {placeholder}. */
export function slideValues(s: Slide, council: string): Record<string, string> {
  const base = { council };
  switch (s.type) {
    case "meeting":
      return { ...base, heading: s.heading, date: s.date, time: s.time, location: s.location };
    case "award":
      return { ...base, heading: s.heading, period: s.period, words: s.text || s.displayName || "", name: s.displayName ?? "", note: s.note ?? "" };
    case "weeklyGroups":
    case "monthlyGroups":
      return { ...base, heading: s.heading, subheading: s.subheading };
    case "event":
      return { ...base, title: s.title, date: s.date, time: s.time, when: s.time ? `${s.date} · ${s.time}` : s.date, location: s.location, summary: s.summary };
    case "join":
      return { ...base, url: s.url };
    case "custom":
      return base;
  }
}

/** Placeholders each kind of slide fills, for the editor's help text. */
export const PLACEHOLDERS: Record<SlideKind | "custom", string[]> = {
  meeting: ["heading", "date", "time", "location", "council"],
  knightOfMonth: ["heading", "period", "words", "name", "note", "council"],
  familyOfMonth: ["heading", "period", "words", "name", "note", "council"],
  knightOfYear: ["heading", "period", "words", "name", "note", "council"],
  familyOfYear: ["heading", "period", "words", "name", "note", "council"],
  weeklyGroups: ["heading", "subheading", "council"],
  monthlyGroups: ["heading", "subheading", "council"],
  event: ["title", "date", "time", "when", "location", "summary", "council"],
  join: ["council", "url"],
  custom: ["council"],
};

/** A line with its {placeholders} filled in, or null when it only had placeholders and they are all empty. */
export function fillLine(text: string, values: Record<string, string>): string | null {
  const names = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (!names.length) return text;
  if (names.every((n) => !values[n])) return null;
  return text.replace(/\{(\w+)\}/g, (_, n: string) => values[n] ?? "").trim();
}

export type ResolvedPart =
  | { id: string; type: "text"; x: number; y: number; w: number; h: number; align: "left" | "center" | "right"; valign: "top" | "center" | "bottom"; lines: { text: string; size: number; color: "white" | "gold" | "navy"; italic?: boolean }[] }
  | { id: string; type: "image"; x: number; y: number; w: number; h: number; imageUrl: string | null; shield: boolean }
  | { id: string; type: "qr"; x: number; y: number; w: number; h: number; imageUrl: string | null; url: string | null }
  | { id: string; type: "groups"; x: number; y: number; w: number; h: number }
  | { id: string; type: "widget"; x: number; y: number; w: number; h: number; look: "cards" | "list"; items: WidgetEntry[]; empty: string | null };
/** One line of a widget, as the TV shows it. */
export interface WidgetEntry {
  title: string;
  detail: string;
  place: string;
  imageUrl: string | null;
}

/** What a widget lists with its settings: the day, the words in the title, how many, with or without pictures. */
export function widgetEntries(spec: WidgetSpec, data: WidgetData): WidgetEntry[] {
  const words = spec.match?.trim().toLowerCase();
  return data[spec.source]
    .filter((i) => spec.weekday === undefined || i.weekday === spec.weekday)
    .filter((i) => !words || i.title.toLowerCase().includes(words))
    .slice(0, spec.count)
    .map((i) => ({ title: i.title, detail: spec.weekday === undefined ? i.when : i.time, place: i.place, imageUrl: spec.pictures ? i.imageUrl : null }));
}
export interface ResolvedLayout {
  background: { style: "navy" | "gradient" | "picture"; imageUrl: string | null };
  parts: ResolvedPart[];
}

export interface ResolveContext {
  council: string;
  /** A library picture's address, or null when it was deleted. */
  pictureUrl: (id: number | undefined) => string | null;
  /** The council meeting's picture on the website. */
  meetingLogoUrl: string | null;
  joinUrl: string | null;
  /** What the widgets can list; without it, they list nothing. */
  widgets?: WidgetData;
}

/** A layout with the slide's content filled in: what the TV and the preview draw. */
export function resolveLayout(layout: Layout, slide: Slide, ctx: ResolveContext): ResolvedLayout {
  const values = slideValues(slide, ctx.council);
  const photo = slide.type === "award" || slide.type === "event" ? slide.imageUrl : null;
  const parts: ResolvedPart[] = [];
  for (const p of layout.parts) {
    if (p.hidden) continue;
    const at = { id: p.id, x: p.x, y: p.y, w: p.w, h: p.h };
    switch (p.type) {
      case "text": {
        const lines = p.lines.flatMap((l) => {
          const text = fillLine(l.text, values);
          return text ? [{ text, size: l.size, color: l.color, ...(l.italic ? { italic: true } : {}) }] : [];
        });
        if (lines.length) parts.push({ ...at, type: "text", align: p.align, valign: p.valign, lines });
        break;
      }
      case "image": {
        const imageUrl = p.source === "photo" ? photo : p.source === "logo" ? ctx.meetingLogoUrl : p.source === "library" ? ctx.pictureUrl(p.pictureId) : null;
        // A deleted logo picture falls back to the meeting's picture on the website.
        const url = imageUrl ?? (p.source === "library" && (slide.type === "meeting" || slide.type === "join") ? ctx.meetingLogoUrl : null);
        const shield = !url && (p.source === "shield" || (p.fallback ?? (p.source === "logo" ? "shield" : "none")) === "shield");
        if (url || shield) parts.push({ ...at, type: "image", imageUrl: url, shield });
        break;
      }
      case "qr": {
        const imageUrl = p.source === "library" ? ctx.pictureUrl(p.pictureId) : null;
        const joinUrl = slide.type === "join" ? slide.url : ctx.joinUrl;
        const url = imageUrl ? null : p.source === "link" && p.url && /^https?:\/\//i.test(p.url) ? p.url : joinUrl;
        if (imageUrl || url) parts.push({ ...at, type: "qr", imageUrl, url });
        break;
      }
      case "groups":
        if (slide.type === "weeklyGroups" || slide.type === "monthlyGroups") parts.push({ ...at, type: "groups" });
        break;
      case "widget": {
        const items = ctx.widgets ? widgetEntries(p, ctx.widgets) : [];
        const empty = items.length ? null : p.empty?.trim() || null;
        if (items.length || empty) parts.push({ ...at, type: "widget", look: p.look, items, empty });
        break;
      }
    }
  }
  const bg = layout.background;
  const imageUrl = bg.style === "picture" ? ctx.pictureUrl(bg.pictureId) : null;
  return { background: { style: bg.style === "picture" && !imageUrl ? "navy" : bg.style, imageUrl }, parts };
}

// ---- Saved layouts and custom slides ----

const LAYOUTS_KEY = "display_layouts";

/** The layouts saved on the Edit tab, by kind of slide. Kinds not listed use their default. */
export async function savedLayouts(db: DB): Promise<Partial<Record<SlideKind, Layout>>> {
  const row = await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = ?", LAYOUTS_KEY);
  if (!row) return {};
  try {
    const raw = JSON.parse(row.value) as Record<string, unknown>;
    const out: Partial<Record<SlideKind, Layout>> = {};
    for (const k of SLIDE_KINDS) {
      const parsed = LayoutSchema.safeParse(raw[k]);
      if (parsed.success) out[k] = parsed.data;
    }
    return out;
  } catch {
    return {};
  }
}

async function writeLayouts(db: DB, layouts: Partial<Record<SlideKind, Layout>>): Promise<void> {
  await db.run("INSERT INTO dashboard_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", LAYOUTS_KEY, JSON.stringify(layouts));
}

export async function saveLayout(db: DB, kind: SlideKind, layout: Layout): Promise<void> {
  await writeLayouts(db, { ...(await savedLayouts(db)), [kind]: layout });
}

export async function resetLayout(db: DB, kind: SlideKind): Promise<void> {
  const layouts = await savedLayouts(db);
  delete layouts[kind];
  await writeLayouts(db, layouts);
}

/** Where a custom slide goes in the loop: first, last, or after the slides of one kind. */
export const PLACEMENTS = ["start", ...SLIDE_KINDS, "end"] as const;
export type Placement = (typeof PLACEMENTS)[number];
export const isPlacement = (p: string): p is Placement => (PLACEMENTS as readonly string[]).includes(p);
export const MAX_CUSTOM_SLIDES = 30;

export interface CustomSlideRow {
  id: number;
  title: string;
  shown: boolean;
  after: Placement;
  layout: Layout;
}

export async function listCustomSlides(db: DB): Promise<CustomSlideRow[]> {
  const rows = await db.all<{ id: number; title: string; shown: number; after: string; layout: string }>("SELECT id, title, shown, after, layout FROM display_custom_slides ORDER BY id");
  return rows.map((r) => {
    let layout = blankLayout();
    try {
      const parsed = LayoutSchema.safeParse(JSON.parse(r.layout));
      if (parsed.success) layout = parsed.data;
    } catch {
      // Keep the blank layout.
    }
    return { id: Number(r.id), title: r.title, shown: !!Number(r.shown), after: isPlacement(r.after) ? r.after : "end", layout };
  });
}

export async function addCustomSlide(db: DB, title: string, layout: Layout, after: Placement = "end", shown = true): Promise<number> {
  const at = now();
  const r = await db.run(
    "INSERT INTO display_custom_slides (title, shown, after, layout, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    title, shown ? 1 : 0, after, JSON.stringify(layout), at, at,
  );
  return Number(r.lastRowId);
}

export async function updateCustomSlide(db: DB, id: number, change: { title?: string; shown?: boolean; after?: Placement; layout?: Layout }): Promise<boolean> {
  const row = await db.get<{ id: number }>("SELECT id FROM display_custom_slides WHERE id = ?", id);
  if (!row) return false;
  const sets: string[] = [];
  const args: (string | number)[] = [];
  if (change.title !== undefined) sets.push("title = ?"), args.push(change.title);
  if (change.shown !== undefined) sets.push("shown = ?"), args.push(change.shown ? 1 : 0);
  if (change.after !== undefined) sets.push("after = ?"), args.push(change.after);
  if (change.layout !== undefined) sets.push("layout = ?"), args.push(JSON.stringify(change.layout));
  sets.push("updated_at = ?");
  args.push(now());
  await db.run(`UPDATE display_custom_slides SET ${sets.join(", ")} WHERE id = ?`, ...args, id);
  return true;
}

export async function deleteCustomSlide(db: DB, id: number): Promise<void> {
  await db.run("DELETE FROM display_custom_slides WHERE id = ?", id);
}

/** The pictures each layout uses, so the Pictures tab can say where a picture is shown before it's deleted. */
export function picturesUsed(layout: Layout): number[] {
  const ids = layout.parts.flatMap((p) => ((p.type === "image" || p.type === "qr") && p.source === "library" && p.pictureId ? [p.pictureId] : []));
  if (layout.background.style === "picture" && layout.background.pictureId) ids.push(layout.background.pictureId);
  return ids;
}

/** Library pictures' addresses by id. */
export const pictureUrls = (pictures: LibraryPicture[], publicUrl: string) => {
  const urls = new Map(pictures.map((p) => [p.id, libraryUrl(publicUrl, p)]));
  return (id: number | undefined) => (id ? (urls.get(id) ?? null) : null);
};

const MIGRATED_KEY = "display_library_v1";

/**
 * Moves pictures from before the library into it, once: the join slide's QR code and the meeting logo (into the join
 * and meeting slides' layouts) and picture slides (into custom slides showing that picture).
 */
export async function moveOldUploads(db: DB): Promise<void> {
  const done = await db.get("SELECT key FROM dashboard_settings WHERE key = ?", MIGRATED_KEY);
  if (done) return;
  const claimed = await db.run("INSERT OR IGNORE INTO dashboard_settings (key, value) VALUES (?, ?)", MIGRATED_KEY, String(now()));
  if (!claimed.changes) return;
  const uploads = await db.all<{ kind: string; content_type: string; data: string }>("SELECT kind, content_type, data FROM display_uploads");
  const layouts = await savedLayouts(db);
  for (const u of uploads) {
    const bytes = new Uint8Array(Buffer.from(u.data, "base64"));
    if (u.kind === "joinQr") {
      const pid = await addLibraryPicture(db, "Join slide QR code", u.content_type, bytes);
      const join = layouts.join ?? defaultLayout("join");
      layouts.join = { ...join, parts: join.parts.map((p) => (p.type === "qr" ? { ...p, source: "library" as const, pictureId: pid } : p)) };
    } else if (u.kind === "meetingLogo") {
      const pid = await addLibraryPicture(db, "Council meeting logo", u.content_type, bytes);
      for (const k of ["meeting", "join"] as const) {
        const l = layouts[k] ?? defaultLayout(k);
        layouts[k] = { ...l, parts: l.parts.map((p) => (p.type === "image" && p.source === "logo" ? { ...p, source: "library" as const, pictureId: pid } : p)) };
      }
    }
  }
  if (uploads.length) await writeLayouts(db, layouts);
  const pictures = await db.all<{ id: number; title: string; content_type: string; data: string; shown: number; after: string }>(
    "SELECT id, title, content_type, data, shown, after FROM display_picture_slides ORDER BY id",
  );
  for (const p of pictures) {
    const pid = await addLibraryPicture(db, p.title, p.content_type, new Uint8Array(Buffer.from(p.data, "base64")));
    await addCustomSlide(db, p.title, pictureLayout(pid), isPlacement(p.after) ? p.after : "end", !!Number(p.shown));
  }
  await db.batch([["DELETE FROM display_uploads", []], ["DELETE FROM display_picture_slides", []]]);
}

/** The lists the shown slides' widgets use, so their pictures are looked up even with those slides turned off. */
export function widgetSources(layouts: Layout[]): Set<keyof WidgetData> {
  const out = new Set<keyof WidgetData>();
  for (const l of layouts) for (const p of l.parts) if (p.type === "widget" && !p.hidden && p.pictures) out.add(p.source);
  return out;
}
