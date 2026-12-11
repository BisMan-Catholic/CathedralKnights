import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { config } from "./config.js";
import type { DB } from "./db.js";
import { adminRoutes } from "./routes/admin.js";
import { apiRoutes } from "./routes/api.js";
import { walletRoutes } from "./routes/wallet.js";
import { webRoutes } from "./routes/web.js";
import { cachedFetch } from "./util/cache.js";

export function createApp(db: DB, fetchText = cachedFetch(config.feeds.cacheSeconds)) {
  const app = new Hono();
  if (process.env.NODE_ENV !== "test") app.use(logger());
  app.use(secureHeaders({ crossOriginResourcePolicy: false }));
  app.get("/healthz", (c) => c.json({ ok: true }));
  app.route("/api", apiRoutes({ db, fetchText }));
  app.route("/wallet", walletRoutes(db));
  app.route("/admin", adminRoutes(db));
  app.route("/", webRoutes(db));
  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    console.error(err);
    return c.json({ error: "server_error" }, 500);
  });
  return app;
}
