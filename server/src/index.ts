// Node / Docker entry. (Cloudflare Workers entry: src/worker.ts)
import { serve } from "@hono/node-server";
import { existsSync, readFileSync } from "node:fs";
import { createApp } from "./app.js";
import { initConfig, walletConfigured } from "./config.js";
import { nodeApns } from "./platform/node-apns.js";
import { openSqlite } from "./platform/node-sqlite.js";
import { folderBackups } from "./platform/node-backups.js";
import { councilDate, rosterKey, runBackup } from "./backup.js";
import { keepCardsPaidAhead } from "./cards.js";
import { sendDueNotifications, sendDueReminders } from "./messages.js";
import { refreshNewsIfDue } from "./feeds/news.js";
import { cachedFetch } from "./util/cache.js";
import { dirname, join } from "node:path";
import { appPushConfigured } from "./push/apns.js";
import { googleWalletConfigured } from "./passes/google.js";
import { androidPushConfigured } from "./push/fcm.js";
import { clearOldActivity } from "./activity.js";

// VAR_FILE=/path → VAR=<file contents>, for certificates and keys mounted as files.
const env: Record<string, string | undefined> = { ...process.env };
for (const [k, v] of Object.entries(process.env)) {
  if (k.endsWith("_FILE") && v && existsSync(v) && !env[k.slice(0, -5)]) env[k.slice(0, -5)] = readFileSync(v, "utf8");
}
const config = initConfig(env);

const db = openSqlite(config.databasePath);
const backups = folderBackups(env.BACKUP_DIR || join(dirname(config.databasePath), "backups"));
const app = createApp(db, { apns: nodeApns, backups, log: true });

// Nightly roster backup: once a day, the first hour after midnight council time (or at start-up if today's is missing).
async function backupIfDue() {
  if (await backups.get(rosterKey(councilDate()))) return;
  const r = await runBackup(db, backups);
  console.log(`roster backup ${r.date}: ${r.members} members, ${r.pending} waiting`);
}
// Hourly dues check: keeps Honorary Life members paid through next year (see applyDuesRules).
async function duesCheck() {
  const r = await keepCardsPaidAhead(db, nodeApns);
  if (r.updated) console.log(`dues check: ${r.updated} members moved to next year, ${r.walletPushes} Wallet pushes, ${r.googleWalletUpdates} Google updates`);
}
if (config.databasePath !== ":memory:") {
  const hourly = () => {
    backupIfDue().catch((e) => console.error("roster backup failed", e));
    duesCheck().catch((e) => console.error("dues check failed", e));
    clearOldActivity(db).catch((e) => console.error("activity log cleanup failed", e));
  };
  hourly();
  setInterval(hourly, 60 * 60 * 1000).unref();
  const newsFetch = cachedFetch(0);
  // Every minute: the notifications of scheduled council messages that have started showing.
  setInterval(() => {
    sendDueNotifications(db, nodeApns)
      .then(async (r) => {
        if (r.messages) console.log(`scheduled messages: ${r.messages} sent to ${r.sent} phone(s)`);
        // Reminders before the events messages are about.
        const reminders = await sendDueReminders(db, nodeApns, undefined, config.council.timeZone);
        if (reminders.messages) console.log(`message reminders: ${reminders.messages} sent to ${reminders.sent} phone(s)`);
      })
      .catch((e) => console.error("scheduled messages failed", e));
    // The website's news for the News tab, at most hourly (src/feeds/news.ts).
    refreshNewsIfDue(db, newsFetch, { feedUrl: config.feeds.news, website: config.council.website, timeZone: config.council.timeZone })
      .catch((e) => console.error("news refresh failed", e));
  }, 60 * 1000).unref();
}

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Cathedral Knights server on :${info.port} (public ${config.publicUrl})`);
  console.log(`  Apple Wallet: ${walletConfigured() ? "ready" : "not configured"} · Google Wallet: ${googleWalletConfigured() ? "ready" : "not configured"} · iPhone push: ${appPushConfigured() ? "ready" : "not configured"} · Android push: ${androidPushConfigured() ? "ready" : "not configured"}`);
});
