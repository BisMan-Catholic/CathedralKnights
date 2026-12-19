import type { DB } from "./db.js";
import { now } from "./db.js";
import type { PicturePlacement, PictureSlide } from "./feeds/display.js";
import { SLIDE_KINDS } from "./settings.js";

/**
 * Pictures officers upload on the dashboard's Slides tab for the Apple TV display: the join slide's QR code and the
 * Next Council Meeting slide's logo. Kept in the database (as base64) so they live with the rest of the display's
 * settings, and served at /api/display/uploads/<kind>.
 */
export const UPLOAD_KINDS = ["joinQr", "meetingLogo"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];
export const MAX_UPLOAD_BYTES = 1_000_000;
/** PNG and JPEG only: an SVG can carry script. */
export const UPLOAD_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg" };

export const isUploadKind = (k: string): k is UploadKind => (UPLOAD_KINDS as readonly string[]).includes(k);

/** What a file's first bytes say it is, so a renamed file can't pass as a picture. */
export function sniffImage(bytes: Uint8Array): string | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

export async function saveUpload(db: DB, kind: UploadKind, contentType: string, bytes: Uint8Array): Promise<void> {
  await db.run(
    `INSERT INTO display_uploads (kind, content_type, data, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (kind) DO UPDATE SET content_type = excluded.content_type, data = excluded.data, updated_at = excluded.updated_at`,
    kind, contentType, Buffer.from(bytes).toString("base64"), now(),
  );
}

export async function deleteUpload(db: DB, kind: UploadKind): Promise<void> {
  await db.run("DELETE FROM display_uploads WHERE kind = ?", kind);
}

export async function getUpload(db: DB, kind: UploadKind): Promise<{ contentType: string; bytes: Uint8Array; updatedAt: number } | undefined> {
  const row = await db.get<{ content_type: string; data: string; updated_at: number }>("SELECT content_type, data, updated_at FROM display_uploads WHERE kind = ?", kind);
  return row ? { contentType: row.content_type, bytes: new Uint8Array(Buffer.from(row.data, "base64")), updatedAt: Number(row.updated_at) } : undefined;
}

/** Each uploaded picture's address, with its save time so the TV and browsers load a new one. */
export async function uploadUrls(db: DB, publicUrl: string): Promise<Partial<Record<UploadKind, string>>> {
  const rows = await db.all<{ kind: string; updated_at: number }>("SELECT kind, updated_at FROM display_uploads");
  return Object.fromEntries(rows.filter((r) => isUploadKind(r.kind)).map((r) => [r.kind, `${publicUrl}/api/display/uploads/${r.kind}?v=${r.updated_at}`]));
}

/**
 * Picture slides: whole slides officers make elsewhere (a flyer, a slide from another app) and upload on the Slides
 * tab. Kept in the database like the other uploads; the database holds up to 2 MB a row, so a picture can be up to
 * 1.4 MB (about 1.9 MB as base64).
 */
export const MAX_PICTURE_SLIDES = 20;
export const MAX_PICTURE_SLIDE_BYTES = 1_400_000;
export const PICTURE_PLACEMENTS = ["start", ...SLIDE_KINDS, "end"] as const;
export const isPicturePlacement = (p: string): p is PicturePlacement => (PICTURE_PLACEMENTS as readonly string[]).includes(p);

export interface PictureSlideRow {
  id: number;
  title: string;
  shown: boolean;
  after: PicturePlacement;
  updatedAt: number;
}

export async function listPictureSlides(db: DB): Promise<PictureSlideRow[]> {
  const rows = await db.all<{ id: number; title: string; shown: number; after: string; updated_at: number }>(
    "SELECT id, title, shown, after, updated_at FROM display_picture_slides ORDER BY id",
  );
  return rows.map((r) => ({ id: Number(r.id), title: r.title, shown: !!Number(r.shown), after: isPicturePlacement(r.after) ? r.after : "end", updatedAt: Number(r.updated_at) }));
}

export async function addPictureSlide(db: DB, title: string, contentType: string, bytes: Uint8Array, after: PicturePlacement): Promise<void> {
  const at = now();
  await db.run(
    "INSERT INTO display_picture_slides (title, content_type, data, shown, after, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)",
    title, contentType, Buffer.from(bytes).toString("base64"), after, at, at,
  );
}

export async function updatePictureSlide(db: DB, id: number, change: { shown: boolean; after: PicturePlacement }): Promise<boolean> {
  const row = await db.get<{ id: number }>("SELECT id FROM display_picture_slides WHERE id = ?", id);
  if (!row) return false;
  await db.run("UPDATE display_picture_slides SET shown = ?, after = ? WHERE id = ?", change.shown ? 1 : 0, change.after, id);
  return true;
}

export async function deletePictureSlide(db: DB, id: number): Promise<void> {
  await db.run("DELETE FROM display_picture_slides WHERE id = ?", id);
}

export async function getPictureSlide(db: DB, id: number): Promise<{ contentType: string; bytes: Uint8Array } | undefined> {
  const row = await db.get<{ content_type: string; data: string }>("SELECT content_type, data FROM display_picture_slides WHERE id = ?", id);
  return row ? { contentType: row.content_type, bytes: new Uint8Array(Buffer.from(row.data, "base64")) } : undefined;
}

/** The picture slides that are turned on, for the loop, each with its address. */
export async function shownPictureSlides(db: DB, publicUrl: string): Promise<PictureSlide[]> {
  return (await listPictureSlides(db))
    .filter((p) => p.shown)
    .map((p) => ({ id: String(p.id), title: p.title, imageUrl: `${publicUrl}/api/display/pictures/${p.id}?v=${p.updatedAt}`, after: p.after }));
}
