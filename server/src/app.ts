import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { config } from "./config.js";
import type { BackupStore } from "./backup.js";
import type { DB } from "./db.js";
import { noPush, type ApnsTransport } from "./push/apns.js";
import { applySettings } from "./settings.js";
import type { FetchFn } from "./push/fcm.js";
import { adminRoutes } from "./routes/admin.js";
import { apiRoutes } from "./routes/api.js";
import { iconRoutes } from "./routes/icons.js";
import { walletRoutes } from "./routes/wallet.js";
import { webRoutes } from "./routes/web.js";
import { cachedFetch } from "./util/cache.js";

export interface AppOptions {
  apns?: ApnsTransport;
  fetchText?: (url: string) => Promise<string>;
  /** How the server reaches Google: Firebase for Android notifications, Google Wallet for cards (tests pass a fake). */
  googleFetch?: FetchFn;
  /** Where nightly roster backups go (an R2 bucket on Cloudflare, a folder in Docker). Without it there are no backups. */
  backups?: BackupStore;
  log?: boolean;
}

/** Builds the HTTP app. Call initConfig() first. Runtime-specific pieces (DB, APNs, FCM fetch) are passed in. */
export function createApp(db: DB, opts: AppOptions = {}) {
  const apns = opts.apns ?? noPush;
  const fetchText = opts.fetchText ?? cachedFetch(config.feeds.cacheSeconds);
  const app = new Hono();
  if (opts.log) app.use(logger());
  app.use(secureHeaders({ crossOriginResourcePolicy: false }));
  app.get("/healthz", (c) => c.json({ ok: true }));
  // Settings from the dashboard (the dues grace period) apply to every card, sign-in and page.
  app.use(async (_c, next) => {
    await applySettings(db);
    await next();
  });
  app.route("/", iconRoutes());
  app.route("/api", apiRoutes({ db, apns, fetchText, googleFetch: opts.googleFetch }));
  app.route("/wallet", walletRoutes(db));
  app.route("/admin", adminRoutes(db, apns, opts.googleFetch, opts.backups, fetchText));
  app.route("/", webRoutes(db, opts.googleFetch));
  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    console.error(err);
    return c.json({ error: "server_error" }, 500);
  });
  return app;
}
