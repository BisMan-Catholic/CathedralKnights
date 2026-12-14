import { config } from "../config.js";
import type { DB } from "../db.js";
import { b64url, pemToDer, type AppAlert } from "./apns.js";

/**
 * Android notifications through Firebase Cloud Messaging (HTTP v1 API).
 * Auth: a service-account JWT (RS256, WebCrypto) traded for an OAuth access token,
 * so it runs the same on Workers and Node. Set FCM_SERVICE_ACCOUNT to enable.
 */

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";

function serviceAccount(): ServiceAccount | undefined {
  const raw = config.fcm.serviceAccount;
  if (!raw) return undefined;
  try {
    const j = JSON.parse(raw) as Record<string, string>;
    if (!j.project_id || !j.client_email || !j.private_key) return undefined;
    return {
      projectId: j.project_id,
      clientEmail: j.client_email,
      privateKey: j.private_key.replace(/\\n/g, "\n"),
      tokenUri: j.token_uri || DEFAULT_TOKEN_URI,
    };
  } catch {
    return undefined;
  }
}

export function androidPushConfigured(): boolean {
  return serviceAccount() !== undefined;
}

let cachedToken: { value: string; expires: number; email: string } | undefined;

/** Clears the cached access token (tests). */
export function resetFcmToken() {
  cachedToken = undefined;
}

async function accessToken(sa: ServiceAccount, fetchFn: FetchFn): Promise<string> {
  if (cachedToken && cachedToken.email === sa.clientEmail && Date.now() < cachedToken.expires) return cachedToken.value;
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({ iss: sa.clientEmail, scope: SCOPE, aud: sa.tokenUri, iat, exp: iat + 3600 }),
  )}`;
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(sa.privateKey), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const res = await fetchFn(sa.tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }).toString(),
  });
  if (!res.ok) throw new Error(`FCM sign-in failed: ${res.status} ${await res.text()}`);
  const j = (await res.json()) as { access_token: string; expires_in?: number };
  // Refresh five minutes before Google's expiry (normally an hour).
  cachedToken = { value: j.access_token, expires: Date.now() + ((j.expires_in ?? 3600) - 300) * 1000, email: sa.clientEmail };
  return j.access_token;
}

/** True when FCM says the token will never work again, so it should be forgotten. */
export function fcmTokenIsDead(status: number, text: string): boolean {
  if (status === 404) return true;
  try {
    const err = JSON.parse(text).error as { status?: string; message?: string; details?: { errorCode?: string }[] };
    const codes = (err.details ?? []).map((d) => d.errorCode);
    if (codes.includes("UNREGISTERED") || codes.includes("SENDER_ID_MISMATCH")) return true;
    return err.status === "INVALID_ARGUMENT" && /registration token/i.test(err.message ?? "");
  } catch {
    return false;
  }
}

/**
 * Sends an alert to every registered Android phone; removes tokens FCM reports as dead.
 * Data-only messages, so the app builds the notification and opens the message when tapped.
 */
export async function pushToAndroid(db: DB, alert: AppAlert, fetchFn: FetchFn = (input, init) => fetch(input, init)): Promise<{ sent: number; failed: number }> {
  const sa = serviceAccount();
  if (!sa) return { sent: 0, failed: 0 };
  const rows = await db.all<{ token: string }>("SELECT token FROM app_devices WHERE platform = 'android'");
  if (!rows.length) return { sent: 0, failed: 0 };
  const bearer = await accessToken(sa, fetchFn);
  const data: Record<string, string> = { title: alert.title, body: alert.body };
  for (const [k, v] of Object.entries(alert.data ?? {})) if (v !== undefined && v !== null) data[k] = String(v);
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/messages:send`;

  let sent = 0;
  let failed = 0;
  const tokens = rows.map((r) => r.token);
  // A few at a time keeps Workers well under its limit on open connections.
  for (let i = 0; i < tokens.length; i += 6) {
    await Promise.all(
      tokens.slice(i, i + 6).map(async (token) => {
        try {
          const res = await fetchFn(url, {
            method: "POST",
            headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
            body: JSON.stringify({ message: { token, data, android: { priority: "HIGH", ttl: "86400s" } } }),
          });
          if (res.ok) {
            sent++;
            return;
          }
          failed++;
          const text = await res.text();
          if (fcmTokenIsDead(res.status, text)) await db.run("DELETE FROM app_devices WHERE token = ?", token);
          else console.warn("fcm push", res.status, text.slice(0, 200));
        } catch (e) {
          failed++;
          console.warn("fcm push", e);
        }
      }),
    );
  }
  return { sent, failed };
}
