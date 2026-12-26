/**
 * Passkeys (WebAuthn) for officer sign-in: the second step after the password, or the whole sign-in from the sign-in
 * page's Sign in with a passkey (a discoverable passkey that checked the officer with Face ID, a fingerprint or a PIN
 * counts as both steps). Written with WebCrypto and a small
 * CBOR reader instead of a library, so the server keeps its short dependency list. Registration asks for "none"
 * attestation: the officer is already signed in when adding one, so the key is trusted as theirs and no attestation
 * statement is checked. Supported keys: ES256 (P-256, what Apple, Google and most security keys use) and RS256.
 */
import { createHash, randomBytes } from "node:crypto";

// ---------- CBOR (RFC 8949): only what WebAuthn uses ----------

export type Cbor = number | string | boolean | null | Uint8Array | Cbor[] | Map<number | string, Cbor>;

export function decodeCbor(buf: Uint8Array, start = 0): [value: Cbor, next: number] {
  let i = start;
  const need = (n: number) => {
    if (i + n > buf.length) throw new Error("CBOR ends early");
  };
  const byte = () => (need(1), buf[i++]);
  const head = byte();
  const major = head >> 5;
  const info = head & 31;
  let n: number;
  if (info < 24) n = info;
  else if (info === 24) n = byte();
  else if (info === 25) n = (byte() << 8) | byte();
  else if (info === 26) n = ((byte() << 24) >>> 0) + (byte() << 16) + (byte() << 8) + byte();
  else if (info === 27) {
    need(8);
    n = Number(new DataView(buf.buffer, buf.byteOffset + i, 8).getBigUint64(0));
    i += 8;
  } else throw new Error("Unsupported CBOR length");
  switch (major) {
    case 0:
      return [n, i];
    case 1:
      return [-1 - n, i];
    case 2:
      need(n);
      return [buf.slice(i, i + n), i + n];
    case 3:
      need(n);
      return [new TextDecoder().decode(buf.subarray(i, i + n)), i + n];
    case 4: {
      const out: Cbor[] = [];
      for (let k = 0; k < n; k++) {
        const [v, next] = decodeCbor(buf, i);
        out.push(v);
        i = next;
      }
      return [out, i];
    }
    case 5: {
      const out = new Map<number | string, Cbor>();
      for (let k = 0; k < n; k++) {
        const [key, afterKey] = decodeCbor(buf, i);
        const [v, next] = decodeCbor(buf, afterKey);
        if (typeof key !== "number" && typeof key !== "string") throw new Error("Unsupported CBOR map key");
        out.set(key, v);
        i = next;
      }
      return [out, i];
    }
    case 7:
      if (info === 20) return [false, i];
      if (info === 21) return [true, i];
      if (info === 22) return [null, i];
      throw new Error("Unsupported CBOR value");
    default:
      throw new Error("Unsupported CBOR type");
  }
}

// ---------- Helpers ----------

export const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64url = (s: unknown) => new Uint8Array(Buffer.from(String(s ?? ""), "base64url"));
const sha256 = (b: Uint8Array | string) => new Uint8Array(createHash("sha256").update(b).digest());
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, k) => v === b[k]);

export const newChallenge = () => randomBytes(32).toString("base64url");

/** A stable, opaque WebAuthn user handle for a user name (no personal details in it). */
export const userHandle = (username: string) => b64url(sha256(`officer:${username}`).slice(0, 16));

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_ATTESTED = 0x40;

interface AuthData {
  rpIdHash: Uint8Array;
  flags: number;
  signCount: number;
  credentialId?: Uint8Array;
  publicKey?: Map<number | string, Cbor>;
}

function parseAuthData(a: Uint8Array): AuthData {
  if (a.length < 37) throw new Error("Authenticator data is too short");
  const flags = a[32];
  const signCount = new DataView(a.buffer, a.byteOffset + 33, 4).getUint32(0);
  const out: AuthData = { rpIdHash: a.slice(0, 32), flags, signCount };
  if (flags & FLAG_ATTESTED) {
    if (a.length < 55) throw new Error("Authenticator data is too short");
    const idLen = (a[53] << 8) | a[54];
    out.credentialId = a.slice(55, 55 + idLen);
    const [key] = decodeCbor(a, 55 + idLen);
    if (!(key instanceof Map)) throw new Error("No public key");
    out.publicKey = key;
  }
  return out;
}

/** COSE key → JWK for WebCrypto. */
function coseToJwk(k: Map<number | string, Cbor>): { alg: number; jwk: JsonWebKey } {
  const kty = k.get(1);
  const alg = k.get(3);
  const bytes = (label: number) => {
    const v = k.get(label);
    if (!(v instanceof Uint8Array)) throw new Error("Bad public key");
    return b64url(v);
  };
  if (kty === 2 && alg === -7 && k.get(-1) === 1) return { alg, jwk: { kty: "EC", crv: "P-256", x: bytes(-2), y: bytes(-3) } };
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: "RSA", n: bytes(-1), e: bytes(-2) } };
  throw new Error("This kind of passkey isn't supported");
}

/** ECDSA signatures arrive DER-encoded; WebCrypto wants r and s as two 32-byte numbers. */
export function derToRaw(der: Uint8Array): Uint8Array {
  let i = 0;
  if (der[i++] !== 0x30) throw new Error("Bad signature");
  if (der[i] & 0x80) i += (der[i] & 0x7f) + 1;
  else i++;
  const part = () => {
    if (der[i++] !== 0x02) throw new Error("Bad signature");
    const len = der[i++];
    let v = der.slice(i, i + len);
    i += len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) throw new Error("Bad signature");
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = part();
  const s = part();
  const raw = new Uint8Array(64);
  raw.set(r);
  raw.set(s, 32);
  return raw;
}

async function verifySignature(alg: number, jwk: JsonWebKey, signature: Uint8Array, data: Uint8Array): Promise<boolean> {
  if (alg === -7) {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, new Uint8Array(derToRaw(signature)), new Uint8Array(data));
  }
  if (alg === -257) {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, new Uint8Array(signature), new Uint8Array(data));
  }
  return false;
}

/**
 * The origin Android reports when a passkey is used inside the Android app (its Officers tab) rather than in a
 * browser: the app's signing key, from its SHA-256 fingerprint ("AB:CD:..."). Null for anything that isn't one.
 */
export function androidOrigin(fingerprint: string): string | null {
  const hex = fingerprint.replace(/:/g, "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  return `android:apk-key-hash:${b64url(Buffer.from(hex, "hex"))}`;
}

function checkClientData(raw: Uint8Array, type: string, challenge: string, e: Expected) {
  const c = JSON.parse(new TextDecoder().decode(raw)) as { type?: string; challenge?: string; origin?: string };
  if (c.type !== type) throw new Error("Wrong kind of response");
  if (!challenge || c.challenge !== challenge) throw new Error("The request has expired");
  if (c.origin !== e.origin && !(c.origin && e.appOrigins?.includes(c.origin))) throw new Error("Wrong website");
}

export interface Expected {
  challenge: string;
  /** e.g. "https://cathedralknights.app" */
  origin: string;
  /** The council's own apps, which may also use the passkey (the Android app's androidOrigin). */
  appOrigins?: string[];
  /** e.g. "cathedralknights.app" */
  rpId: string;
  /**
   * The passkey must have checked it's the officer (Face ID, a fingerprint, a PIN), not just that someone touched it.
   * Required when the passkey is the whole sign-in, with no password before it.
   */
  userVerified?: boolean;
}

export interface NewPasskey {
  id: string;
  publicKey: string;
  alg: number;
  signCount: number;
}

/** Checks navigator.credentials.create()'s response (fields base64url) and returns the key to store. */
export async function verifyRegistration(body: { clientDataJSON?: unknown; attestationObject?: unknown }, e: Expected): Promise<NewPasskey> {
  checkClientData(fromB64url(body.clientDataJSON), "webauthn.create", e.challenge, e);
  const [att] = decodeCbor(fromB64url(body.attestationObject));
  const authData = att instanceof Map ? att.get("authData") : undefined;
  if (!(authData instanceof Uint8Array)) throw new Error("Bad response");
  const a = parseAuthData(authData);
  if (!sameBytes(a.rpIdHash, sha256(e.rpId))) throw new Error("Wrong website");
  if (!(a.flags & FLAG_USER_PRESENT)) throw new Error("The passkey wasn't confirmed");
  if (!a.credentialId?.length || !a.publicKey) throw new Error("Bad response");
  const { alg, jwk } = coseToJwk(a.publicKey);
  return { id: b64url(a.credentialId), publicKey: JSON.stringify(jwk), alg, signCount: a.signCount };
}

/** Checks navigator.credentials.get()'s response against a stored key; returns the new signature counter. */
export async function verifyAssertion(
  body: { clientDataJSON?: unknown; authenticatorData?: unknown; signature?: unknown },
  e: Expected,
  stored: { public_key: string; alg: number; sign_count: number },
): Promise<number> {
  const clientData = fromB64url(body.clientDataJSON);
  checkClientData(clientData, "webauthn.get", e.challenge, e);
  const authData = fromB64url(body.authenticatorData);
  const a = parseAuthData(authData);
  if (!sameBytes(a.rpIdHash, sha256(e.rpId))) throw new Error("Wrong website");
  if (!(a.flags & FLAG_USER_PRESENT)) throw new Error("The passkey wasn't confirmed");
  if (e.userVerified && !(a.flags & FLAG_USER_VERIFIED)) throw new Error("The passkey didn't check it's you with Face ID, a fingerprint or a PIN");
  const signed = new Uint8Array(authData.length + 32);
  signed.set(authData);
  signed.set(sha256(clientData), authData.length);
  if (!(await verifySignature(stored.alg, JSON.parse(stored.public_key), fromB64url(body.signature), signed))) throw new Error("Bad signature");
  // A counter that doesn't go up means the key may have been copied. Synced passkeys always send 0.
  if ((a.signCount || stored.sign_count) && a.signCount <= stored.sign_count) throw new Error("This passkey's counter went backwards");
  return a.signCount;
}

/** Browser script that runs a passkey ceremony: posts for options, asks the browser, posts the result back. */
export const PASSKEY_SCRIPT = `<script>
(() => {
  const b = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const u = (a) => btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  const post = (url, body) => fetch(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  const answer = (cred) => ({
    id: cred.id, clientDataJSON: u(cred.response.clientDataJSON), authenticatorData: u(cred.response.authenticatorData),
    signature: u(cred.response.signature), userHandle: cred.response.userHandle ? u(cred.response.userHandle) : "",
  });
  // The sign-in page's user name box also offers the officer's passkeys as they tap it (data-passkey-autofill), on
  // browsers that can. Pressing a passkey button stops that request first, since a browser runs one at a time.
  let autofill = null;
  const field = document.querySelector("[data-passkey-autofill]");
  if (field && window.PublicKeyCredential && PublicKeyCredential.isConditionalMediationAvailable) {
    PublicKeyCredential.isConditionalMediationAvailable().then(async (can) => {
      if (!can) return;
      autofill = new AbortController();
      const signal = autofill.signal;
      const opts = await (await post(field.dataset.options)).json();
      if (opts.error || signal.aborted) return;
      opts.challenge = b(opts.challenge);
      const cred = await navigator.credentials.get({ publicKey: opts, mediation: "conditional", signal });
      const done = await (await post(field.dataset.finish, answer(cred))).json();
      if (done.error) throw new Error(done.error);
      location.href = done.redirect;
    }).catch((err) => {
      const status = document.getElementById("passkey-status");
      if (status && err && err.name !== "AbortError" && err.name !== "NotAllowedError" && err.message) status.textContent = err.message;
    });
  }
  document.querySelectorAll("[data-passkey]").forEach((btn) => btn.addEventListener("click", async () => {
    const status = document.getElementById(btn.dataset.status || "passkey-status");
    const say = (t) => { if (status) status.textContent = t; };
    if (!window.PublicKeyCredential) return say("This browser can't use passkeys.");
    if (autofill) autofill.abort();
    btn.disabled = true;
    say("");
    try {
      const opts = await (await post(btn.dataset.options)).json();
      if (opts.error) throw new Error(opts.error);
      let body;
      if (btn.dataset.passkey === "create") {
        opts.challenge = b(opts.challenge);
        opts.user.id = b(opts.user.id);
        opts.excludeCredentials = (opts.excludeCredentials || []).map((c) => ({ ...c, id: b(c.id) }));
        const cred = await navigator.credentials.create({ publicKey: opts });
        const name = document.getElementById("passkey-name");
        body = { clientDataJSON: u(cred.response.clientDataJSON), attestationObject: u(cred.response.attestationObject), name: name ? name.value : "" };
      } else {
        opts.challenge = b(opts.challenge);
        opts.allowCredentials = (opts.allowCredentials || []).map((c) => ({ ...c, id: b(c.id) }));
        body = answer(await navigator.credentials.get({ publicKey: opts }));
      }
      const done = await (await post(btn.dataset.finish, body)).json();
      if (done.error) throw new Error(done.error);
      location.href = done.redirect;
    } catch (err) {
      say(err && err.name === "NotAllowedError" ? btn.dataset.cancelled || "The passkey request was cancelled or timed out. Try again." : (err && err.message) || "That didn't work. Try again.");
      btn.disabled = false;
    }
  }));
})();
</script>`;
