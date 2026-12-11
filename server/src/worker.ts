// Cloudflare Workers entry. (Node / Docker entry: src/index.ts)
import { createApp } from "./app.js";
import { initConfig } from "./config.js";
import { d1, type D1Like } from "./platform/d1.js";
import { apnsHost, apnsReason, type ApnsTransport, type PushResult } from "./push/apns.js";

interface Fetcher {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

export interface Env {
  DB: D1Like;
  /** mTLS certificate binding holding the Pass Type ID certificate + key (for Wallet update pushes). */
  WALLET_MTLS?: Fetcher;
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

export default {
  fetch(request: Request, env: Env, ctx: unknown) {
    if (!app) {
      initConfig(env);
      app = createApp(d1(env.DB), { apns: workerApns(env) });
    }
    return app.fetch(request, env, ctx as never);
  },
};
