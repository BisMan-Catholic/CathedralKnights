import type { DB } from "./db.js";
import { now } from "./db.js";

/**
 * The Slides tab's picture library: pictures officers upload for the Apple TV display (a QR code, the meeting logo,
 * a flyer, a whole slide made somewhere else), which the slide editor then picks from. Kept in the database as base64;
 * the database holds up to 2 MB a row, so a picture can be up to 1.4 MB (about 1.9 MB as base64). Served at
 * /api/display/pictures/<id>.
 */
export const MAX_LIBRARY_PICTURES = 40;
export const MAX_PICTURE_BYTES = 1_400_000;
/** PNG and JPEG only: an SVG can carry script. */
export const UPLOAD_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg" };

/** What a file's first bytes say it is, so a renamed file can't pass as a picture. */
export function sniffImage(bytes: Uint8Array): string | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

export interface LibraryPicture {
  id: number;
  title: string;
  createdAt: number;
}

export async function listLibrary(db: DB): Promise<LibraryPicture[]> {
  const rows = await db.all<{ id: number; title: string; created_at: number }>("SELECT id, title, created_at FROM display_library ORDER BY id");
  return rows.map((r) => ({ id: Number(r.id), title: r.title, createdAt: Number(r.created_at) }));
}

export async function addLibraryPicture(db: DB, title: string, contentType: string, bytes: Uint8Array): Promise<number> {
  const r = await db.run(
    "INSERT INTO display_library (title, content_type, data, created_at) VALUES (?, ?, ?, ?)",
    title, contentType, Buffer.from(bytes).toString("base64"), now(),
  );
  return Number(r.lastRowId);
}

export async function deleteLibraryPicture(db: DB, id: number): Promise<void> {
  await db.run("DELETE FROM display_library WHERE id = ?", id);
}

export async function getLibraryPicture(db: DB, id: number): Promise<{ contentType: string; bytes: Uint8Array } | undefined> {
  const row = await db.get<{ content_type: string; data: string }>("SELECT content_type, data FROM display_library WHERE id = ?", id);
  return row ? { contentType: row.content_type, bytes: new Uint8Array(Buffer.from(row.data, "base64")) } : undefined;
}

/** A library picture's address, with its upload time so the TV and browsers load a picture that replaced one. */
export const libraryUrl = (publicUrl: string, p: LibraryPicture) => `${publicUrl}/api/display/pictures/${p.id}?v=${p.createdAt}`;

/** A picture's name for the library, from its file name. */
export const pictureTitle = (fileName: string) => fileName.replace(/\.[a-z0-9]{2,5}$/i, "").trim().slice(0, 80) || "Picture";
