import { b64url, pemToDer } from "../push/apns.js";

/**
 * Signs in to Google APIs as a service account: a JWT signed with the account's key (RS256,
 * WebCrypto, so it runs the same on Workers and Node) traded for an OAuth access token.
 * Used by Firebase Cloud Messaging (Android notifications) and Google Wallet (cards).
 */

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** The default fetch, wrapped so Workers doesn't complain about calling it detached. */
export const defaultFetch: FetchFn = (input, init) => fetch(input, init);

export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";

/** Parses a service account key file (the whole JSON). Undefined when it's missing or incomplete. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | undefined {
  if (!raw) return undefined;
  try {
    const j = JSON.parse(raw) as Record<string, string>;
    if (!j.client_email || !j.private_key) return undefined;
    return {
      projectId: j.project_id ?? "",
      clientEmail: j.client_email,
      privateKey: j.private_key.replace(/\\n/g, "\n"),
      tokenUri: j.token_uri || DEFAULT_TOKEN_URI,
    };
  } catch {
    return undefined;
  }
}

/** Signs a JWT with the service account's key (RS256). */
export async function signJwt(sa: ServiceAccount, claims: Record<string, unknown>): Promise<string> {
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`;
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(sa.privateKey), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(sig)}`;
}

const tokens = new Map<string, { value: string; expires: number }>();

/** Clears cached access tokens (tests). */
export function resetGoogleTokens() {
  tokens.clear();
}

/** An OAuth access token for the scope, cached until five minutes before Google's expiry (normally an hour). */
export async function googleAccessToken(sa: ServiceAccount, scope: string, fetchFn: FetchFn): Promise<string> {
  const cacheKey = `${sa.clientEmail} ${scope}`;
  const cached = tokens.get(cacheKey);
  if (cached && Date.now() < cached.expires) return cached.value;
  const iat = Math.floor(Date.now() / 1000);
  const assertion = await signJwt(sa, { iss: sa.clientEmail, scope, aud: sa.tokenUri, iat, exp: iat + 3600 });
  const res = await fetchFn(sa.tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
  });
  if (!res.ok) throw new Error(`Google sign-in failed: ${res.status} ${await res.text()}`);
  const j = (await res.json()) as { access_token: string; expires_in?: number };
  tokens.set(cacheKey, { value: j.access_token, expires: Date.now() + ((j.expires_in ?? 3600) - 300) * 1000 });
  return j.access_token;
}
