// Cloudflare Workers entry. (Node / Docker entry: src/index.ts)
import { createApp } from "./app.js";
import { initConfig } from "./config.js";
import { d1, type D1Like } from "./platform/d1.js";
import { r2Backups, runBackup, type R2Like } from "./backup.js";
import { apnsHost, apnsReason, type ApnsTransport, type PushResult } from "./push/apns.js";
import { keepCardsPaidAhead } from "./cards.js";
import { sendDueNotifications, sendDueReminders } from "./messages.js";
import { refreshNewsIfDue } from "./feeds/news.js";
import { config } from "./config.js";
import { cachedFetch } from "./util/cache.js";
import { clearOldActivity } from "./activity.js";

interface Fetcher {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

export interface Env {
  DB: D1Like;
  /** mTLS certificate binding holding the Pass Type ID certificate + key (for Wallet update pushes). */
  WALLET_MTLS?: Fetcher;
  /** Private R2 bucket for the nightly roster backups (added by Deploy server when ROSTER_BACKUP_BUCKET is set). */
  ROSTER_BACKUPS?: R2Like;
  [key: string]: unknown;
}

function workerApns(env: Env): ApnsTransport {
  return {
    async sendMany({ production, mtls, tokens, headers, body }) {
      const sender: Fetcher = mtls ? env.WALLET_MTLS ?? { fetch: () => Promise.reject(new Error("WALLET_MTLS binding missing")) } : { fetch: (u, i) => fetch(u, i) };
      return Promise.all(
        tokens.map(async (token): Promise<PushResult> => {
          try {
            const res = await sender.fetch(`${apnsHost(production)}/3/device/${token}`, { method: "POST", headers, body });
            return { token, status: res.status, reason: apnsReason(await res.text()) };
          } catch (e) {
            return { token, status: 0, reason: String(e) };
          }
        }),
      );
    },
  };
}

let app: ReturnType<typeof createApp> | undefined;

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export default {
  fetch(request: Request, env: Env, ctx: unknown) {
    if (!app) {
      initConfig(env);
      app = createApp(d1(env.DB), { apns: workerApns(env), backups: env.ROSTER_BACKUPS && r2Backups(env.ROSTER_BACKUPS) });
    }
    return app.fetch(request, env, ctx as never);
  },

  /**
   * The crons (wrangler.toml [triggers]). Every five minutes: sends the notifications of scheduled council messages
   * that have started showing. Nightly: keeps Honorary Life members paid through next year (refreshing their cards
   * when the year turns), saves a copy of the roster and the waiting list, and clears activity log entries older than 90 days.
   */
  scheduled(event: { cron?: string }, env: Env, ctx: ExecutionContext) {
    initConfig(env);
    const db = d1(env.DB);
    if (event.cron === "*/5 * * * *") {
      ctx.waitUntil(
        sendDueNotifications(db, workerApns(env))
          .then(async (r) => {
            if (r.messages) console.log(`scheduled messages: ${r.messages} sent to ${r.sent} phone(s)`);
            // Reminders before the events messages are about.
            const reminders = await sendDueReminders(db, workerApns(env), undefined, config.council.timeZone);
            if (reminders.messages) console.log(`message reminders: ${reminders.messages} sent to ${reminders.sent} phone(s)`);
          })
          .catch((e) => console.error("scheduled messages failed", e)),
      );
      // The website's news for the News tab, at most hourly (src/feeds/news.ts).
      ctx.waitUntil(
        refreshNewsIfDue(db, cachedFetch(0), { feedUrl: config.feeds.news, website: config.council.website, timeZone: config.council.timeZone })
          .catch((e) => console.error("news refresh failed", e)),
      );
      return;
    }
    ctx.waitUntil(
      keepCardsPaidAhead(db, workerApns(env)).then(
        (r) => r.updated && console.log(`dues check: ${r.updated} members moved to next year, ${r.walletPushes} Wallet pushes, ${r.googleWalletUpdates} Google updates`),
        (e) => console.error("dues check failed", e),
      ),
    );
    // The activity log keeps 90 days (src/activity.ts).
    ctx.waitUntil(
      clearOldActivity(db).then(
        (n) => n && console.log(`activity log: ${n} entries older than 90 days cleared`),
        (e) => console.error("activity log cleanup failed", e),
      ),
    );
    if (!env.ROSTER_BACKUPS) {
      console.log("roster backup skipped: no ROSTER_BACKUPS bucket");
      return;
    }
    ctx.waitUntil(
      runBackup(db, r2Backups(env.ROSTER_BACKUPS)).then(
        (r) => console.log(`roster backup ${r.date}: ${r.members} members, ${r.pending} waiting, ${r.deleted} old copies deleted`),
        (e) => console.error("roster backup failed", e),
      ),
    );
  },
};
