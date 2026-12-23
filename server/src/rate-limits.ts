import { type DB, now } from "./db.js";
import { sha256 } from "./officers.js";

/**
 * A limit on tries that every running copy of the server shares, kept in the database: on Cloudflare each copy has its
 * own memory, so a limit kept in memory lets someone try again on another copy. Counts
 * tries per key (an IP address or a user name) in fixed windows; the key is stored only as a hash, and a window's row
 * is deleted once it ends.
 */
export function sharedLimiter(db: DB, name: string, limit: number, windowSeconds: number) {
  const gate = sharedGate(db, name, limit, windowSeconds);
  return async (key: string): Promise<boolean> => (await gate(key)) === "ok";
}

/**
 * sharedLimiter that also says when a try is the first one refused in its window ("blocked"), so the activity log
 * records a lockout once rather than every refused try. Later refused tries in the same window are "refused".
 */
export function sharedGate(db: DB, name: string, limit: number, windowSeconds: number) {
  return async (key: string): Promise<"ok" | "blocked" | "refused"> => {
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
    return count <= limit ? "ok" : count === limit + 1 ? "blocked" : "refused";
  };
}
