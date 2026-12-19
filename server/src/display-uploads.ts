import type { DB } from "./db.js";
import { now } from "./db.js";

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
