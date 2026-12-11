import type { DB, SqlArg } from "../db.js";

/** Minimal shape of Cloudflare's D1Database binding (avoids a types dependency). */
export interface D1Like {
  prepare(sql: string): {
    bind(...args: unknown[]): {
      all<T>(): Promise<{ results: T[] }>;
      first<T>(): Promise<T | null>;
      run(): Promise<{ meta: { last_row_id: number; changes: number } }>;
    };
  };
  batch(statements: unknown[]): Promise<unknown>;
}

/** D1 implementation of DB (Cloudflare Workers). */
export function d1(db: D1Like): DB {
  return {
    async all<T>(sql: string, ...args: SqlArg[]) {
      return (await db.prepare(sql).bind(...args).all<T>()).results;
    },
    async get<T>(sql: string, ...args: SqlArg[]) {
      return (await db.prepare(sql).bind(...args).first<T>()) ?? undefined;
    },
    async run(sql: string, ...args: SqlArg[]) {
      const r = await db.prepare(sql).bind(...args).run();
      return { lastRowId: Number(r.meta.last_row_id), changes: Number(r.meta.changes) };
    },
    async batch(statements) {
      if (statements.length) await db.batch(statements.map(([sql, args]) => db.prepare(sql).bind(...args)));
    },
  };
}
