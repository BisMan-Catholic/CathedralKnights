import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BackupStore } from "../backup.js";

/** Backups in a folder, for Docker and local runs: <dir>/roster/2026-12-15.csv and <dir>/pending/2026-12-15.csv. */
export function folderBackups(dir: string): BackupStore {
  const path = (key: string) => {
    if (!/^(roster|pending)\/\d{4}-\d{2}-\d{2}\.csv$/.test(key)) throw new Error(`not a backup key: ${key}`);
    return join(dir, key);
  };
  return {
    async put(key, body) {
      mkdirSync(dirname(path(key)), { recursive: true });
      writeFileSync(path(key), body, { mode: 0o600 });
    },
    async get(key) {
      try {
        return readFileSync(path(key), "utf8");
      } catch {
        return undefined;
      }
    },
    async list(prefix) {
      const folder = join(dir, prefix);
      let names: string[] = [];
      try {
        names = readdirSync(folder);
      } catch {
        return [];
      }
      return names.filter((n) => n.endsWith(".csv")).map((n) => ({ key: `${prefix}${n}`, size: statSync(join(folder, n)).size }));
    },
    async delete(keys) {
      for (const k of keys) rmSync(path(k), { force: true });
    },
  };
}
