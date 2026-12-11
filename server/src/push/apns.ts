import http2 from "node:http2";
import { createPrivateKey, sign } from "node:crypto";
import { config } from "../config.js";
import type { DB } from "../db.js";

const HOST = (production: boolean) => (production ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com");

export interface PushResult {
  token: string;
  status: number;
  reason?: string;
}

function send(
  origin: string,
  tlsOptions: http2.SecureClientSessionOptions,
  tokens: string[],
  headers: Record<string, string>,
  body: string,
): Promise<PushResult[]> {
  if (tokens.length === 0) return Promise.resolve([]);
  return new Promise((resolve) => {
    const client = http2.connect(origin, tlsOptions);
    const results: PushResult[] = [];
    let pending = tokens.length;
    const done = () => {
      if (--pending === 0) {
        client.close();
        resolve(results);
      }
    };
    client.on("error", (err) => {
      for (const t of tokens.slice(results.length)) results.push({ token: t, status: 0, reason: String(err) });
      client.destroy();
      resolve(results);
    });
    for (const token of tokens) {
      const req = client.request({ ":method": "POST", ":path": `/3/device/${token}`, ...headers });
      let status = 0;
      let data = "";
      req.on("response", (h) => (status = Number(h[":status"])));
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        let reason: string | undefined;
        try {
          reason = data ? (JSON.parse(data).reason as string) : undefined;
        } catch {
          /* ignore */
        }
        results.push({ token, status, reason });
        done();
      });
      req.on("error", (e) => {
        results.push({ token, status: 0, reason: String(e) });
        done();
      });
      req.end(body);
    }
  });
}

// ---------- App notifications (token-based .p8 auth) ----------

let cachedJwt: { value: string; at: number } | undefined;

function providerToken(): string {
  const { keyId, key } = config.apns;
  const teamId = config.wallet.teamIdentifier;
  if (!keyId || !key || !teamId) throw new Error("APNs is not configured (APNS_KEY_ID, APNS_KEY, APPLE_TEAM_ID)");
  if (cachedJwt && Date.now() - cachedJwt.at < 50 * 60_000) return cachedJwt.value;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "ES256", kid: keyId })}.${b64({ iss: teamId, iat: Math.floor(Date.now() / 1000) })}`;
  const sig = sign("sha256", Buffer.from(unsigned), { key: createPrivateKey(key), dsaEncoding: "ieee-p1363" });
  cachedJwt = { value: `${unsigned}.${sig.toString("base64url")}`, at: Date.now() };
  return cachedJwt.value;
}

export function appPushConfigured(): boolean {
  return Boolean(config.apns.keyId && config.apns.key && config.wallet.teamIdentifier && config.apns.bundleId);
}

export interface AppAlert {
  title: string;
  body: string;
  /** Extra keys delivered to the app (e.g. messageId, url). */
  data?: Record<string, unknown>;
}

/** Sends an alert to every registered app device; removes tokens Apple reports as dead. */
export async function pushToApp(db: DB, alert: AppAlert): Promise<{ sent: number; failed: number }> {
  if (!appPushConfigured()) return { sent: 0, failed: 0 };
  const rows = db.prepare("SELECT token, environment FROM app_devices").all() as { token: string; environment: string }[];
  const body = JSON.stringify({
    aps: { alert: { title: alert.title, body: alert.body }, sound: "default", "thread-id": "council-messages" },
    ...alert.data,
  });
  const headers = {
    authorization: `bearer ${providerToken()}`,
    "apns-topic": config.apns.bundleId!,
    "apns-push-type": "alert",
    "apns-priority": "10",
  };
  let sent = 0;
  let failed = 0;
  for (const env of ["production", "sandbox"] as const) {
    const tokens = rows.filter((r) => r.environment === env).map((r) => r.token);
    const results = await send(HOST(env === "production"), {}, tokens, headers, body);
    for (const r of results) {
      if (r.status === 200) sent++;
      else {
        failed++;
        if (r.status === 410 || r.reason === "BadDeviceToken" || r.reason === "Unregistered") {
          db.prepare("DELETE FROM app_devices WHERE token = ?").run(r.token);
        }
      }
    }
  }
  return { sent, failed };
}

// ---------- Wallet pass updates (certificate auth with the Pass Type ID cert) ----------

/**
 * Tells Wallet on every device holding these passes to fetch the latest version.
 * Wallet push always goes to production APNs with an empty payload.
 */
export async function pushPassUpdates(db: DB, serials: string[]): Promise<number> {
  const w = config.wallet;
  if (!serials.length || !w.signerCert || !w.signerKey || !w.passTypeIdentifier) return 0;
  const placeholders = serials.map(() => "?").join(",");
  const tokens = [
    ...new Set(
      (db.prepare(`SELECT DISTINCT push_token FROM pass_registrations WHERE serial IN (${placeholders})`).all(...serials) as {
        push_token: string;
      }[]).map((r) => r.push_token),
    ),
  ];
  const results = await send(
    HOST(true),
    { cert: w.signerCert, key: w.signerKey, passphrase: w.signerKeyPassphrase },
    tokens,
    { "apns-topic": w.passTypeIdentifier, "apns-push-type": "background", "apns-priority": "5" },
    "{}",
  );
  return results.filter((r) => r.status === 200).length;
}
