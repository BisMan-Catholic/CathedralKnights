import { type DB, now } from "./db.js";
import { sha256 } from "./officers.js";

/**
 * A limit on tries that every running copy of the server shares, kept in the database: on Cloudflare each copy has its
 * own memory, so a limit kept in memory (rateLimiter in util/cache.ts) lets someone try again on another copy. Counts
 * tries per key (an IP address or a user name) in fixed windows; the key is stored only as a hash, and a window's row
 * is deleted once it ends.
 */
export function sharedLimiter(db: DB, name: string, limit: number, windowSeconds: number) {
  return async (key: string): Promise<boolean> => {
    const t = now();
    const windowEnd = (Math.floor(t / windowSeconds) + 1) * windowSeconds;
    const row = await db.get<{ count: number }>(
      `INSERT INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count`,
      sha256(`${name}:${key}:${windowEnd}`), windowEnd,
    );
    const count = Number(row?.count ?? 1);
    // A new window started for this key: clear out windows that have ended (for every key), so the table stays small.
    if (count === 1) await db.run("DELETE FROM rate_limits WHERE expires_at <= ?", t);
    return count <= limit;
  };
}
