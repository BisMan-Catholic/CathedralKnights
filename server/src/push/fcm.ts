import { config } from "../config.js";
import type { DB } from "../db.js";
import { type AppAlert, type DeviceAudience, NOT_A_GUEST } from "./apns.js";
import { defaultFetch, googleAccessToken, parseServiceAccount, resetGoogleTokens, type FetchFn, type ServiceAccount } from "../util/google-auth.js";

/**
 * Android notifications through Firebase Cloud Messaging (HTTP v1 API).
 * Signs in as a Firebase service account (util/google-auth.ts). Set FCM_SERVICE_ACCOUNT to enable.
 */

export type { FetchFn } from "../util/google-auth.js";

const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

function serviceAccount(): ServiceAccount | undefined {
  const sa = parseServiceAccount(config.fcm.serviceAccount);
  return sa?.projectId ? sa : undefined;
}

export function androidPushConfigured(): boolean {
  return serviceAccount() !== undefined;
}

/** Clears the cached access token (tests). */
export function resetFcmToken() {
  resetGoogleTokens();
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
 * Sends an alert to every registered Android phone, guests' aside; removes tokens FCM reports as dead.
 * Data-only messages, so the app builds the notification and opens the message when tapped.
 */
export async function pushToAndroid(db: DB, alert: AppAlert, fetchFn: FetchFn = defaultFetch, audience?: DeviceAudience): Promise<{ sent: number; failed: number }> {
  const sa = serviceAccount();
  if (!sa) return { sent: 0, failed: 0 };
  const rows = await db.all<{ token: string }>(
    `SELECT token FROM app_devices WHERE platform = 'android' AND ${NOT_A_GUEST}${audience ? ` AND ${audience.sql}` : ""}`, ...(audience?.args ?? []));
  if (!rows.length) return { sent: 0, failed: 0 };
  const bearer = await googleAccessToken(sa, SCOPE, fetchFn);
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
