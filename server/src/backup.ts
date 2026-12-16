/**
 * Nightly copies of the roster and the waiting list, kept 90 days. On Cloudflare they go to a private R2 bucket
 * (binding ROSTER_BACKUPS); in Docker, to a folder (BACKUP_DIR). Only signed-in officers can list or restore them.
 */
import { config } from "./config.js";
import type { DB } from "./db.js";
import { listPending, pendingCsv } from "./pending.js";
import { listMembers, rosterCsv } from "./roster.js";

export interface BackupObject {
  key: string;
  size: number;
}

export interface BackupStore {
  put(key: string, body: string): Promise<void>;
  get(key: string): Promise<string | undefined>;
  list(prefix: string): Promise<BackupObject[]>;
  delete(keys: string[]): Promise<void>;
}

export const KEEP_DAYS = 90;

/** Today's date in the council's time zone, as YYYY-MM-DD. */
export function councilDate(at = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: config.council.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export const rosterKey = (date: string) => `roster/${date}.csv`;
export const pendingKey = (date: string) => `pending/${date}.csv`;

/** A backup's date from its key, or undefined for a key that isn't one of ours. */
export const keyDate = (key: string) => key.match(/^(?:roster|pending)\/(\d{4}-\d{2}-\d{2})\.csv$/)?.[1];

/** Saves today's copy (replacing an earlier one from today) and deletes copies older than 90 days. */
export async function runBackup(db: DB, store: BackupStore, at = new Date()): Promise<{ date: string; members: number; pending: number; deleted: number }> {
  const date = councilDate(at);
  const [members, pending] = await Promise.all([listMembers(db), listPending(db)]);
  await store.put(rosterKey(date), rosterCsv(members));
  await store.put(pendingKey(date), pendingCsv(pending));
  const oldest = councilDate(new Date(at.getTime() - KEEP_DAYS * 86_400_000));
  const old = [...(await store.list("roster/")), ...(await store.list("pending/"))]
    .map((o) => o.key)
    .filter((k) => (keyDate(k) ?? "9999") < oldest);
  if (old.length) await store.delete(old);
  return { date, members: members.length, pending: pending.length, deleted: old.length };
}

/** Minimal shape of Cloudflare's R2Bucket binding (avoids a types dependency). */
export interface R2Like {
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  list(options: { prefix?: string; cursor?: string }): Promise<{ objects: { key: string; size: number }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string | string[]): Promise<void>;
}

export function r2Backups(bucket: R2Like): BackupStore {
  return {
    async put(key, body) {
      await bucket.put(key, body, { httpMetadata: { contentType: "text/csv; charset=utf-8" } });
    },
    async get(key) {
      return (await bucket.get(key))?.text();
    },
    async list(prefix) {
      const out: BackupObject[] = [];
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix, cursor });
        out.push(...page.objects.map((o) => ({ key: o.key, size: o.size })));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return out;
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
    },
  };
}
