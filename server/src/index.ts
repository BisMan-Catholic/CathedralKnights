import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { config, walletConfigured } from "./config.js";
import { openDb } from "./db.js";
import { appPushConfigured } from "./push/apns.js";

const db = openDb(config.databasePath);
const app = createApp(db);

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Cathedral Knights server on :${info.port} (public ${config.publicUrl})`);
  console.log(`  Wallet passes: ${walletConfigured() ? "ready" : "not configured"} · App push: ${appPushConfigured() ? "ready" : "not configured"}`);
});
