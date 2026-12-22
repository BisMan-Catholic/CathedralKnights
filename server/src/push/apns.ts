import { config } from "../config.js";
import type { DB, SqlArg } from "../db.js";

export interface PushResult {
  token: string;
  status: number;
  reason?: string;
}

/**
 * How requests reach APNs. Two implementations:
 *  - Workers: fetch(), and an mTLS certificate binding for Wallet pushes (src/worker.ts)
 *  - Node:    node:http2 (src/platform/node-apns.ts)
 * `mtls: true` means authenticate with the Pass Type ID certificate instead of a JWT.
 */
export interface ApnsTransport {
  sendMany(opts: {
    production: boolean;
    mtls: boolean;
    tokens: string[];
    headers: Record<string, string>;
    body: string;
  }): Promise<PushResult[]>;
}

export const apnsHost = (production: boolean) =>
  production ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com";

/** Parses an APNs response body ({"reason": "..."}). */
export function apnsReason(text: string): string | undefined {
  try {
    return text ? (JSON.parse(text).reason as string) : undefined;
  } catch {
    return undefined;
  }
}

// ---------- App notifications (token-based .p8 auth, ES256 JWT via WebCrypto) ----------

let cachedJwt: { value: string; at: number } | undefined;

export function pemToDer(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export const b64url = (data: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export async function providerToken(): Promise<string> {
  const { keyId, key } = config.apns;
  const teamId = config.wallet.teamIdentifier;
  if (!keyId || !key || !teamId) throw new Error("APNs is not configured (APNS_KEY_ID, APNS_KEY, APPLE_TEAM_ID)");
  if (cachedJwt && Date.now() - cachedJwt.at < 50 * 60_000) return cachedJwt.value;
  const unsigned = `${b64url(JSON.stringify({ alg: "ES256", kid: keyId }))}.${b64url(JSON.stringify({ iss: teamId, iat: Math.floor(Date.now() / 1000) }))}`;
  const cryptoKey = await crypto.subtle.importKey("pkcs8", pemToDer(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, cryptoKey, new TextEncoder().encode(unsigned));
  cachedJwt = { value: `${unsigned}.${b64url(sig)}`, at: Date.now() };
  return cachedJwt.value;
}

export function appPushConfigured(): boolean {
  return Boolean(config.apns.keyId && config.apns.key && config.wallet.teamIdentifier && config.apns.bundleId);
}

export interface AppAlert {
  title: string;
  body: string;
  /** Extra keys delivered to the app (e.g. messageId). */
  data?: Record<string, unknown>;
}

/**
 * Narrows a council message's notification to some members (its audience): a condition on app_devices.member_number.
 * Devices nobody is signed in on then get none, since nobody can tell whose they are.
 */
export interface DeviceAudience {
  sql: string;
  args: SqlArg[];
}

/** Guests (Knights of other councils) get no council message notifications. Devices nobody signed in on still do. */
export const NOT_A_GUEST = "(member_number IS NULL OR member_number NOT IN (SELECT member_number FROM members WHERE guest = 1))";

/** Sends an alert to every registered iPhone and iPad, guests' aside; removes tokens Apple reports as dead. Android: push/fcm.ts. */
export async function pushToApp(db: DB, transport: ApnsTransport, alert: AppAlert, audience?: DeviceAudience): Promise<{ sent: number; failed: number }> {
  if (!appPushConfigured()) return { sent: 0, failed: 0 };
  const rows = await db.all<{ token: string; environment: string }>(
    `SELECT token, environment FROM app_devices WHERE platform = 'ios' AND ${NOT_A_GUEST}${audience ? ` AND ${audience.sql}` : ""}`, ...(audience?.args ?? []));
  const body = JSON.stringify({
    aps: { alert: { title: alert.title, body: alert.body }, sound: "default", "thread-id": "council-messages" },
    ...alert.data,
  });
  const headers = {
    authorization: `bearer ${await providerToken()}`,
    "apns-topic": config.apns.bundleId!,
    "apns-push-type": "alert",
    "apns-priority": "10",
    "content-type": "application/json",
  };
  let sent = 0;
  let failed = 0;
  for (const env of ["production", "sandbox"] as const) {
    const tokens = rows.filter((r) => r.environment === env).map((r) => r.token);
    if (!tokens.length) continue;
    const results = await transport.sendMany({ production: env === "production", mtls: false, tokens, headers, body });
    for (const r of results) {
      if (r.status === 200) sent++;
      else {
        failed++;
        if (r.status === 410 || r.reason === "BadDeviceToken" || r.reason === "Unregistered") {
          await db.run("DELETE FROM app_devices WHERE token = ?", r.token);
        }
      }
    }
  }
  return { sent, failed };
}

// ---------- Wallet pass updates (certificate auth with the Pass Type ID cert) ----------

/**
 * Tells Wallet on every device holding these passes to fetch the latest version.
 * Wallet push always goes to production APNs, with an empty payload, signed by the pass certificate.
 */
export async function pushPassUpdates(db: DB, transport: ApnsTransport, serials: string[]): Promise<number> {
  const w = config.wallet;
  if (!serials.length || !w.passTypeIdentifier) return 0;
  const placeholders = serials.map(() => "?").join(",");
  const rows = await db.all<{ push_token: string }>(
    `SELECT DISTINCT push_token FROM pass_registrations WHERE serial IN (${placeholders})`, ...serials);
  const tokens = [...new Set(rows.map((r) => r.push_token))];
  if (!tokens.length) return 0;
  const results = await transport.sendMany({
    production: true,
    mtls: true,
    tokens,
    headers: { "apns-topic": w.passTypeIdentifier, "apns-push-type": "background", "apns-priority": "5" },
    body: "{}",
  });
  for (const r of results) if (r.status !== 200) console.warn("wallet push", r.status, r.reason);
  return results.filter((r) => r.status === 200).length;
}

/** No-op transport for tests and unconfigured setups. */
export const noPush: ApnsTransport = { sendMany: async ({ tokens }) => tokens.map((token) => ({ token, status: 0, reason: "disabled" })) };
