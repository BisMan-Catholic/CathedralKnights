/**
 * Officer sign-in for the dashboard: the sign-in page, two-step verification, Sign out, each officer's Account page
 * (own password, authenticator app, passkeys) and the Officers page (add, reset, remove, permissions, the shared login). A second step is
 * required: an officer without an authenticator app or a passkey can only reach the Account page until one is set up.
 * An officer with a passkey can also sign in with it alone (Sign in with a passkey): it proves both who they are and
 * that it's them, so it counts as both steps.
 */
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import {
  addOfficer, checkPassword, confirmTwoFactor, findOfficer, listOfficers, MIN_PASSWORD_LENGTH, normalizeUsername, type Officer,
  otpauthUrl, remainingBackupCodes, removeOfficer, replaceBackupCodes, resetOfficerPassword, setOwnPassword, sha256,
  startTwoFactor, resetTwoFactor, twoFactorFor, twoFactorOn, validUsername, verifyPassword, verifySecondStep, mainUsername,
  addPasskey, findPasskey, hasSecondStep, passkeyUsed, passkeysFor, removeAuthenticator, removePasskey, secondSteps, setMainMethod, setPermissions,
  adminCount, MIN_ADMINS, readyAdminCount, setSharedLogin, sharedLoginOn, canOpenTab, isLimitedTab, LIMITED_TABS, type LimitedTab, parseHiddenTabs,
  setupOpen,
} from "../officers.js";
import { androidOrigin, newChallenge, PASSKEY_SCRIPT, userHandle, verifyAssertion, verifyRegistration } from "../passkeys.js";
import { sharedFailures, sharedGate } from "../rate-limits.js";
import { type ActivityEvent, logActivity } from "../activity.js";
import { esc, page } from "../util/html.js";
import { clientIp } from "./api.js";
import { zoneFormatter } from "../util/time.js";
import { assetUrl } from "./icons.js";

export type AdminEnv = { Variables: { officer: Officer; sessionHash: string } };

const SESSION_COOKIE = "ck_officer";
/** Holds a Sign in with a passkey request until the browser answers it. */
const PASSKEY_COOKIE = "ck_passkey";
/** The longest an officer stays signed in, however busy, before signing in again. */
export const SESSION_SECONDS = 12 * 60 * 60;
/** An officer is signed out after this long with no page loads or clicks on the dashboard. */
export const IDLE_SECONDS = 30 * 60;
/** last_seen_at is written at most this often, so every click isn't a database write. */
const SEEN_EVERY_SECONDS = 60;
/** The pages an officer can reach before two-step verification is set up. */
const SETUP_PATHS = [
  "/admin/account", "/admin/account/password", "/admin/account/two-factor/start", "/admin/account/two-factor/confirm",
  "/admin/account/passkeys/options", "/admin/account/passkeys",
];
/** Why an officer whose time to set up two-step verification has passed can't sign in. */
const SETUP_EXPIRED =
  "Your time to set up two-step verification ran out. Ask an admin for a new temporary password or a two-step reset, then set it up right after you sign in.";
/** How long a sign-in waits for the authenticator or backup code. */
const PENDING_SECONDS = 10 * 60;
/** How long a Sign in with a passkey request waits for the browser's answer. */
const PASSKEY_REQUEST_SECONDS = 5 * 60;
/** Shown when the browser had no passkey to offer or one isn't set up here; passkeys added before Dec 26, 2026 may not show up. */
const NO_PASSKEY =
  "No passkey for the dashboard showed up? Sign in with your user name and password, then add your passkey again on the Account tab.";

const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";
/**
 * The website a passkey belongs to: this server's host name, and the origin the browser reports. The Android app's
 * Officers tab reports its signing key instead; assetlinks.json is what lets it use this website's passkeys.
 */
function relyingParty(c: Context) {
  const u = new URL(c.req.url);
  return {
    rpId: u.hostname,
    origin: `${isHttps(c) ? "https:" : u.protocol}//${u.host}`,
    appOrigins: config.android.certFingerprints.map(androidOrigin).filter((o): o is string => o !== null),
  };
}
const passkeyName = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || "Passkey";
const shortDate = (s: number) => zoneFormatter(config.council.timeZone, { dateStyle: "medium" }).format(new Date(s * 1000));
/** Dashboard pages stay out of search, and can be saved to the Home Screen or installed as the Officers web app. */
const NOINDEX =
  '<meta name="robots" content="noindex"><link rel="manifest" href="/manifest.webmanifest">' +
  '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Officers">';
const displayName = (o: Officer) => o.name || o.username;
const ok = (s: string) => (s ? `<div class="card ok">${esc(s)}</div>` : "");
const bad = (s: string) => (s ? `<p class="bad" role="alert">${esc(s)}</p>` : "");

/** The council shield beside the title in the header. */
const LOGO = `<img class="logo" src="${assetUrl("logo.svg")}" alt="" width="41" height="48">`;

/** Page for a signed-out visitor (sign-in, the code step). */
const outsidePage = (title: string, body: string) =>
  page(`Officer ${title.toLowerCase()}`, `<header><div class="brand">${LOGO}<div><small>Council ${esc(config.council.number)} · Officers</small><h1>${esc(title)}</h1></div></div></header><main>${body}</main>`, NOINDEX);

/** What the Officers tab calls each tab its permissions can take away. */
const TAB_LABELS: Record<LimitedTab, string> = { overview: "Overview", roster: "Roster", messages: "Messages", slides: "Slides", settings: "Settings" };

/** Which tab that permissions can take away a dashboard address belongs to. */
export function tabOfPath(path: string): LimitedTab | null {
  const p = path.replace(/^\/admin/, "") || "/";
  if (p === "/") return "overview";
  if (p.startsWith("/roster") || p === "/pending.csv") return "roster";
  if (p.startsWith("/messages")) return "messages";
  if (p.startsWith("/slides")) return "slides";
  if (p.startsWith("/settings")) return "settings";
  return null;
}

/** The first tab an officer can open, where the dashboard opens for them. */
export function firstTab(o: Officer): { href: string; label: string } {
  const order: [LimitedTab, string, string][] = [["overview", "/admin", "Overview"], ["roster", "/admin/roster", "Roster"], ["messages", "/admin/messages", "Messages"], ["slides", "/admin/slides", "Slides"], ["settings", "/admin/settings", "Settings"]];
  const open = order.find(([t]) => canOpenTab(o, t));
  if (open) return { href: open[1], label: open[2] };
  return o.canManageOfficers ? { href: "/admin/officers", label: "Officers" } : { href: "/admin/account", label: "Account" };
}

/** Page shell for a signed-in officer: header with Sign out, then tabs. */
export type Tab = "overview" | "roster" | "messages" | "slides" | "officers" | "activity" | "settings" | "account";

export function officerPage(o: Officer, tab: Tab, title: string, body: string): string {
  const tabs = [
    ["overview", "/admin", "Overview"],
    ["roster", "/admin/roster", "Roster"],
    ["messages", "/admin/messages", "Messages"],
    ["slides", "/admin/slides", "Slides"],
    ...(o.canManageOfficers ? [["officers", "/admin/officers", "Officers"]] : []),
    ...(o.admin ? [["activity", "/admin/activity", "Activity"]] : []),
    ["settings", "/admin/settings", "Settings"],
    ["account", "/admin/account", "Account"],
  ]
    .filter(([key]) => !isLimitedTab(key) || canOpenTab(o, key))
    .map(([key, href, label]) => `<a href="${href}"${key === tab ? ' aria-current="page"' : ""}>${label}</a>`)
    .join("");
  // Every tab uses the whole width of the screen. The roster and member pages need it for their columns; the other tabs
  // set their cards side by side in a grid when the screen is wide enough and stack them when it isn't.
  const width = tab === "roster" ? "wide full" : "wide full grid";
  return page(
    title,
    `<div class="top"><header class="bar"><div class="brand">${LOGO}<div><small>Council ${esc(config.council.number)} · Officers</small><h1>${esc(title)}</h1></div></div>
    <div class="who"><span>${esc(displayName(o))}</span><form method="post" action="/admin/sign-out"><button type="submit" class="signout">Sign out</button></form></div></header>
    <nav class="tabs ${width}">${tabs}</nav></div><main class="${width}">${o.readOnly && tab !== "account" ? READ_ONLY_NOTE + viewOnly(body) : body}</main>${tab === "roster" ? "" : MASONRY_SCRIPT}`,
    NOINDEX,
  );
}

/**
 * Packs the cards of a grid tab like bricks, so a short card doesn't leave a gap under it: each card spans as many
 * 1px rows as it is tall. Without JavaScript the tab keeps the plain grid. Runs in the browser, not the Worker.
 * window.ckPack() fits every card again, after Arrange moves one or changes its width.
 */
const MASONRY_SCRIPT = `<script>(() => {
  const main = document.querySelector("main.grid");
  if (!main || !window.ResizeObserver) return;
  const gap = parseFloat(getComputedStyle(main).columnGap) || 16;
  main.classList.add("masonry");
  // A card with data-width (the Overview's Arrange) spans that many columns, or every column there is if fewer.
  const cols = () => getComputedStyle(main).gridTemplateColumns.split(" ").filter(Boolean).length || 1;
  const fit = (el) => {
    const w = Number(el.dataset.width) || 1;
    if (el.dataset.width) el.style.gridColumn = w > 1 ? "span " + Math.min(w, cols()) : "";
    el.style.gridRowEnd = "span " + Math.ceil(el.getBoundingClientRect().height + gap);
  };
  const watch = new ResizeObserver((entries) => entries.forEach((e) => fit(e.target)));
  for (const el of main.children) { fit(el); watch.observe(el); }
  window.ckPack = () => { for (const el of main.children) fit(el); };
  let shown = cols();
  new ResizeObserver(() => { if (cols() !== shown) { shown = cols(); window.ckPack(); } }).observe(main);
})();</script>`;

const READ_ONLY_NOTE = `<div class="card read-only-note"><p>Your account is read only: you can see everything, but you can't make changes. Ask an admin if you need to.</p></div>`;

/** For a read-only officer: every form that would change something shows its fields greyed out and loses its buttons. */
export function viewOnly(body: string): string {
  return body.replace(/<form method="post"([^>]*)>([\s\S]*?)<\/form>/g, '<form method="post"$1><fieldset disabled class="view-only">$2</fieldset></form>');
}

const copyButton = (text: string) =>
  `<button type="button" class="btn secondary" style="margin:8px 0 0" onclick="navigator.clipboard.writeText(${esc(JSON.stringify(text))}).then(()=>{this.textContent='Copied'})">Copy</button>`;

/** onclick that asks before a form is sent. */
const askFirst = (question: string) => `onclick="return confirm(${esc(JSON.stringify(question))})"`;

const codeField = (label = "Code from your authenticator app") =>
  `<label for="code">${label}</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" autocapitalize="none" required>`;

export function mountOfficerAuth(admin: Hono<AdminEnv>, db: DB) {
  // Shared by every running copy of the server, so the limits hold however the tries are spread out.
  const signInGate = sharedGate(db, "officer-sign-in", 10, 15 * 60);
  // Wrong passwords for one user name from any address, so guesses spread over many addresses still stop. Only failures
  // count, and it allows twice the per-address limit, so one address with a stuck password manager runs into its own
  // limit first. Counted for any user name typed, so the limit doesn't tell which ones are officers'.
  const accountFailures = sharedFailures(db, "officer-account", 20, 15 * 60);
  const codeGate = sharedGate(db, "officer-code", 10, 15 * 60);
  // Sign in with a passkey requests started per address. Each visit to the sign-in page can start one (its user name
  // box offers passkeys), so it allows more than a password; finishing one counts against signInGate like a password.
  const passkeyStartGate = sharedGate(db, "officer-passkey-start", 30, 15 * 60);

  /** Adds an entry to the activity log about an officer (or by one), with where the request came from. */
  const log = (c: Context, o: { username: string; name: string } | undefined, kind: ActivityEvent["kind"], detail = "") =>
    logActivity(db, c, { kind, username: o?.username ?? "", name: o ? o.name || o.username : "", detail });

  /** Tries at a code or passkey, per officer. The first try refused in a window goes in the activity log. */
  async function codeLimit(c: Context, o: Officer) {
    const gate = await codeGate(o.username);
    if (gate === "blocked") await log(c, o, "sign-in-blocked", "Too many code or passkey tries; blocked for up to 15 minutes");
    return gate === "ok";
  }

  /** Who a failed sign-in tried to sign in as: a user name is kept only when it's an officer's, never what was typed. */
  async function triedAs(user: unknown): Promise<{ officer?: { username: string; name: string }; detail: string }> {
    const username = normalizeUsername(user);
    if (username && username === mainUsername()) {
      return { officer: { username, name: "" }, detail: (await sharedLoginOn(db)) ? "Wrong password" : "The shared login is off" };
    }
    const row = username ? await db.get<{ name: string }>("SELECT name FROM officers WHERE username = ?", username) : undefined;
    return row ? { officer: { username, name: row.name }, detail: "Wrong password" } : { detail: "No officer has that user name" };
  }

  /** How an officer finished signing in, for the activity log. */
  const signedInWith = (o: Officer, how: string) => `${how}${o.mustChangePassword ? ", with a temporary password" : ""}`;

  async function session(c: Context) {
    return (await lookUpSession(c)).session;
  }

  /** The signed-in officer's session, or why there isn't one (idle means it just ran out for lack of activity). */
  async function lookUpSession(c: Context) {
    const s = await findSession(c);
    return s === "idle" ? { idle: true as const } : { session: s, idle: false as const };
  }

  async function findSession(c: Context) {
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return undefined;
    const hash = sha256(token);
    const row = await db.get<{ username: string; pending_two_factor: number; created_at: number; last_seen_at: number; challenge: string }>(
      "SELECT username, pending_two_factor, created_at, last_seen_at, challenge FROM admin_sessions WHERE token_hash = ? AND created_at > ?", hash, now() - SESSION_SECONDS);
    if (!row) return undefined;
    if (row.pending_two_factor && row.created_at <= now() - PENDING_SECONDS) return undefined;
    const seen = Math.max(row.created_at, row.last_seen_at);
    if (seen <= now() - IDLE_SECONDS) {
      await db.run("DELETE FROM admin_sessions WHERE token_hash = ?", hash);
      return "idle" as const;
    }
    if (seen <= now() - SEEN_EVERY_SECONDS) await db.run("UPDATE admin_sessions SET last_seen_at = ? WHERE token_hash = ?", now(), hash);
    const officer = row.username ? await findOfficer(db, row.username) : undefined;
    return officer && { officer, hash, pending: !!row.pending_two_factor, challenge: row.challenge };
  }

  /** Remembers a passkey challenge on the session; takeChallenge uses it up. */
  async function giveChallenge(hash: string) {
    const challenge = newChallenge();
    await db.run("UPDATE admin_sessions SET challenge = ? WHERE token_hash = ?", challenge, hash);
    return challenge;
  }
  async function takeChallenge(hash: string, challenge: string) {
    if (!challenge) return "";
    const r = await db.run("UPDATE admin_sessions SET challenge = '' WHERE token_hash = ? AND challenge = ?", hash, challenge);
    return r.changes ? challenge : "";
  }

  async function startSession(c: Context, username: string, pending: boolean) {
    const token = randomBytes(32).toString("base64url");
    await db.batch([
      ["DELETE FROM admin_sessions WHERE created_at <= ? OR max(created_at, last_seen_at) <= ?", [now() - SESSION_SECONDS, now() - IDLE_SECONDS]],
      ["INSERT INTO admin_sessions (token_hash, created_at, last_seen_at, username, pending_two_factor) VALUES (?, ?, ?, ?, ?)", [sha256(token), now(), now(), username, pending ? 1 : 0]],
    ]);
    setCookie(c, SESSION_COOKIE, token, { path: "/admin", httpOnly: true, secure: isHttps(c), sameSite: "Lax", maxAge: SESSION_SECONDS });
  }

  // Sign in with a passkey needs no user name or password. The user name box offers passkeys too, as the officer taps it.
  const signInForm = (message = "", error = "") =>
    outsidePage(
      "Sign in",
      `${ok(message)}<div class="card">${bad(error)}
      <button type="button" data-passkey="get" data-options="/admin/passkey/options" data-finish="/admin/passkey" data-cancelled="${esc(NO_PASSKEY)}">Sign in with a passkey</button>
      <p id="passkey-status" class="bad" role="alert"></p>
      <p class="muted">Or sign in with your user name and password.</p>
      <form method="post" action="/admin/sign-in">
        <label for="u">User name</label><input id="u" name="user" autocomplete="username webauthn" autocapitalize="none" autocorrect="off" spellcheck="false" required
          data-passkey-autofill data-options="/admin/passkey/options" data-finish="/admin/passkey">
        <label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
        <button type="submit">Sign in</button>
      </form></div>${PASSKEY_SCRIPT}`,
    );

  const passkeyButton = (label: string, cls = "") =>
    `<button type="button"${cls ? ` class="${cls}"` : ""} data-passkey="get" data-options="/admin/two-factor/passkey/options" data-finish="/admin/two-factor/passkey">${label}</button>
    <p id="passkey-status" class="bad" role="alert"></p>`;

  async function secondStepPage(username: string, error = "") {
    const s = await secondSteps(db, username);
    const codeBlock = s.code
      ? `<p>${s.main === "passkey" ? "Or enter" : "Enter"} the 6-digit code from your authenticator app. If you don't have your phone, enter one of your backup codes.</p>
        <form method="post" action="/admin/two-factor">${codeField("Code")}<button type="submit"${s.main === "passkey" ? ' class="btn secondary"' : ""}>Continue</button></form>`
      : "";
    const passkeyBlock = s.passkeys.length
      ? s.main === "passkey"
        ? `<p>Use your passkey to finish signing in.</p>${passkeyButton("Use passkey")}`
        : passkeyButton("Use a passkey instead", "btn secondary")
      : "";
    const body = s.main === "passkey" ? passkeyBlock + codeBlock : codeBlock + passkeyBlock;
    return outsidePage(
      "Two-step verification",
      `<div class="card">${bad(error)}${body}
      <form method="post" action="/admin/sign-out"><button type="submit" class="btn secondary">Cancel</button></form></div>${s.passkeys.length ? PASSKEY_SCRIPT : ""}`,
    );
  }

  admin.use("/*", async (c, next) => {
    // With the shared login's secret removed, the dashboard keeps working for officers with their own accounts.
    if (!config.admin.password && !(await adminCount(db))) return c.text("Set ADMIN_PASSWORD to enable the officer dashboard.", 503);
    c.header("cache-control", "no-store");
    return next();
  });

  admin.get("/sign-in", async (c) => {
    const s = await session(c);
    if (s) return c.redirect(s.pending ? "/admin/two-factor" : "/admin");
    const note = c.req.query("signed-out") ? "You've signed out." : c.req.query("expired") ? "You were signed out after a while without activity. Please sign in again." : "";
    return c.html(signInForm(note, c.req.query("setup-expired") ? SETUP_EXPIRED : ""));
  });

  admin.post("/sign-in", async (c) => {
    const gate = await signInGate(clientIp((n) => c.req.header(n)));
    if (gate !== "ok") {
      if (gate === "blocked") await log(c, undefined, "sign-in-blocked", "Too many password tries from this address; blocked for up to 15 minutes");
      return c.html(signInForm("", "Too many tries. Please wait 15 minutes."), 429);
    }
    const f = await c.req.parseBody();
    const account = normalizeUsername(f.user);
    if (account && (await accountFailures.full(account))) return c.html(signInForm("", "Too many tries. Please wait 15 minutes."), 429);
    const officer = await checkPassword(db, f.user, f.password);
    if (!officer) {
      const tried = await triedAs(f.user);
      await log(c, tried.officer, "sign-in-failed", tried.detail);
      if (account && (await accountFailures.failed(account)) === "blocked") {
        await log(c, tried.officer, "sign-in-blocked", "Too many wrong passwords for this user name, from any address; blocked for up to 15 minutes");
      }
      return c.html(signInForm("", "That user name and password don't match."), 401);
    }
    const pending = await hasSecondStep(db, officer.username);
    // No second step and the time to set one up has passed: a password alone can't add one.
    if (!pending && !setupOpen(officer)) {
      await log(c, officer, "sign-in-failed", "Password right, but the time to set up two-step verification has passed");
      return c.html(signInForm("", SETUP_EXPIRED), 403);
    }
    await startSession(c, officer.username, pending);
    // With a second step, the sign-in is logged once it's finished (or fails). Without one, the officer can only set it up.
    if (!pending) await log(c, officer, "sign-in", signedInWith(officer, "Password only; two-step verification not set up yet"));
    return c.redirect(pending ? "/admin/two-factor" : "/admin", 303);
  });

  // ---------- Sign in with a passkey: no user name or password ----------

  // The request waits in admin_sessions as a row with no officer yet, found by its own cookie (never the sign-in
  // cookie), so a challenge works once and only in the browser that asked for it.
  admin.post("/passkey/options", async (c) => {
    if ((await passkeyStartGate(clientIp((n) => c.req.header(n)))) !== "ok") return c.json({ error: "Too many tries. Please wait 15 minutes." }, 429);
    const token = randomBytes(32).toString("base64url");
    const challenge = newChallenge();
    await db.batch([
      ["DELETE FROM admin_sessions WHERE username = '' AND created_at <= ?", [now() - PASSKEY_REQUEST_SECONDS]],
      ["INSERT INTO admin_sessions (token_hash, created_at, last_seen_at, username, pending_two_factor, challenge) VALUES (?, ?, ?, '', 1, ?)", [sha256(token), now(), now(), challenge]],
    ]);
    setCookie(c, PASSKEY_COOKIE, token, { path: "/admin", httpOnly: true, secure: isHttps(c), sameSite: "Strict", maxAge: PASSKEY_REQUEST_SECONDS });
    // No allowCredentials: the browser offers whichever of the officer's passkeys for this website it has.
    return c.json({ challenge, rpId: relyingParty(c).rpId, userVerification: "required", timeout: 120_000 });
  });

  /** Uses up a Sign in with a passkey request: its challenge, or "" if there's none or it ran out. */
  async function takePasskeyRequest(c: Context): Promise<string> {
    const token = getCookie(c, PASSKEY_COOKIE);
    deleteCookie(c, PASSKEY_COOKIE, { path: "/admin", secure: isHttps(c) });
    if (!token) return "";
    const row = await db.get<{ challenge: string; created_at: number }>(
      "SELECT challenge, created_at FROM admin_sessions WHERE token_hash = ? AND username = ''", sha256(token));
    if (!row) return "";
    const r = await db.run("DELETE FROM admin_sessions WHERE token_hash = ? AND username = ''", sha256(token));
    return r.changes && row.created_at > now() - PASSKEY_REQUEST_SECONDS ? row.challenge : "";
  }

  admin.post("/passkey", async (c) => {
    const gate = await signInGate(clientIp((n) => c.req.header(n)));
    if (gate !== "ok") {
      if (gate === "blocked") await log(c, undefined, "sign-in-blocked", "Too many sign-in tries from this address; blocked for up to 15 minutes");
      return c.json({ error: "Too many tries. Please wait 15 minutes." }, 429);
    }
    const challenge = await takePasskeyRequest(c);
    if (!challenge) return c.json({ error: "The request expired. Try again." }, 400);
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    const id = String(body.id ?? "");
    const owner = id ? await db.get<{ username: string }>("SELECT username FROM officer_passkeys WHERE id = ?", id) : undefined;
    // findOfficer leaves out the shared login while it's off; findPasskey drops the shared login's passkeys from an
    // earlier ADMIN_PASSWORD. The passkey's user handle, when the browser sends it, has to be its officer's too.
    const officer = owner ? await findOfficer(db, owner.username) : undefined;
    const key = officer ? await findPasskey(db, officer.username, id) : undefined;
    if (!officer || !key || (body.userHandle && body.userHandle !== userHandle(officer.username))) {
      await log(c, officer, "sign-in-failed", "Passkey only; that passkey isn't set up for an officer");
      return c.json({ error: NO_PASSKEY }, 401);
    }
    if (!(await codeLimit(c, officer))) return c.json({ error: "Too many tries. Please wait 15 minutes." }, 429);
    try {
      const count = await verifyAssertion(body, { challenge, ...relyingParty(c), userVerified: true }, key);
      await passkeyUsed(db, key.id, count);
    } catch (e) {
      await log(c, officer, "sign-in-failed", `Passkey only; the passkey ${key.name} didn't work`);
      return c.json({ error: `That passkey didn't work: ${(e as Error).message}.` }, 401);
    }
    await startSession(c, officer.username, false);
    await log(c, officer, "sign-in", signedInWith(officer, `With the passkey ${key.name}, no password`));
    return c.json({ redirect: "/admin" });
  });

  admin.get("/two-factor", async (c) => {
    const s = await session(c);
    if (!s) return c.redirect("/admin/sign-in", 303);
    if (!s.pending) return c.redirect("/admin");
    return c.html(await secondStepPage(s.officer.username));
  });

  admin.post("/two-factor", async (c) => {
    const s = await session(c);
    if (!s) return c.redirect("/admin/sign-in", 303);
    if (!s.pending) return c.redirect("/admin", 303);
    if (!(await codeLimit(c, s.officer))) return c.html(await secondStepPage(s.officer.username, "Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    const used = await verifySecondStep(db, s.officer.username, String(f.code ?? ""));
    if (!used) {
      await log(c, s.officer, "sign-in-failed", "Password right, code wrong");
      return c.html(await secondStepPage(s.officer.username, "That code didn't work. Codes change every 30 seconds, and each one works once."), 401);
    }
    await db.run("UPDATE admin_sessions SET pending_two_factor = 0 WHERE token_hash = ?", s.hash);
    await log(c, s.officer, "sign-in", signedInWith(s.officer, used === "backup" ? "With a backup code" : "With an authenticator code"));
    const left = used === "backup" ? await remainingBackupCodes(db, s.officer.username) : -1;
    return c.redirect(left >= 0 ? `/admin/account?ok=${encodeURIComponent(`You used a backup code. ${left} left.`)}` : "/admin", 303);
  });

  admin.post("/two-factor/passkey/options", async (c) => {
    const s = await session(c);
    if (!s?.pending) return c.json({ error: "Sign in again." }, 401);
    const passkeys = await passkeysFor(db, s.officer.username);
    if (!passkeys.length) return c.json({ error: "You don't have a passkey set up." }, 400);
    return c.json({
      challenge: await giveChallenge(s.hash),
      rpId: relyingParty(c).rpId,
      allowCredentials: passkeys.map((p) => ({ type: "public-key", id: p.id })),
      userVerification: "preferred",
      timeout: 120_000,
    });
  });

  admin.post("/two-factor/passkey", async (c) => {
    const s = await session(c);
    if (!s?.pending) return c.json({ error: "Sign in again." }, 401);
    if (!(await codeLimit(c, s.officer))) return c.json({ error: "Too many tries. Please wait 15 minutes." }, 429);
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    const challenge = await takeChallenge(s.hash, s.challenge);
    const key = await findPasskey(db, s.officer.username, String(body.id ?? ""));
    if (!key) {
      await log(c, s.officer, "sign-in-failed", "Password right, passkey not set up for this account");
      return c.json({ error: "That passkey isn't set up for this account." }, 401);
    }
    try {
      const count = await verifyAssertion(body, { challenge, ...relyingParty(c) }, key);
      await passkeyUsed(db, key.id, count);
    } catch (e) {
      await log(c, s.officer, "sign-in-failed", "Password right, passkey didn't work");
      return c.json({ error: `That passkey didn't work: ${(e as Error).message}.` }, 401);
    }
    await db.run("UPDATE admin_sessions SET pending_two_factor = 0 WHERE token_hash = ?", s.hash);
    await log(c, s.officer, "sign-in", signedInWith(s.officer, `With the passkey ${key.name}`));
    return c.json({ redirect: "/admin" });
  });

  admin.post("/sign-out", async (c) => {
    const s = await session(c);
    if (s && !s.pending) await log(c, s.officer, "sign-out");
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await db.run("DELETE FROM admin_sessions WHERE token_hash = ?", sha256(token));
    deleteCookie(c, SESSION_COOKIE, { path: "/admin", secure: isHttps(c) });
    return c.redirect("/admin/sign-in?signed-out=1", 303);
  });

  // Everything below needs a full sign-in. An officer with a temporary password sets their own first.
  admin.use("/*", async (c, next) => {
    const { session: s, idle } = await lookUpSession(c);
    if (idle) {
      deleteCookie(c, SESSION_COOKIE, { path: "/admin", secure: isHttps(c) });
      return c.redirect("/admin/sign-in?expired=1", 303);
    }
    if (!s) return c.redirect("/admin/sign-in", 303);
    if (s.pending) return c.redirect("/admin/two-factor", 303);
    if (s.officer.mustChangePassword && !["/admin/account", "/admin/account/password"].includes(c.req.path)) return c.redirect("/admin/account", 303);
    if (!(await hasSecondStep(db, s.officer.username))) {
      // Signed in before the time to set up two-step verification ran out: the session ends with it.
      if (!setupOpen(s.officer)) {
        await db.run("DELETE FROM admin_sessions WHERE token_hash = ?", s.hash);
        deleteCookie(c, SESSION_COOKIE, { path: "/admin", secure: isHttps(c) });
        return c.redirect("/admin/sign-in?setup-expired=1", 303);
      }
      if (!SETUP_PATHS.includes(c.req.path)) return c.redirect("/admin/account", 303);
    }
    c.set("officer", s.officer);
    c.set("sessionHash", s.hash);
    // A read-only officer can look at everything but change nothing, except their own password and sign-in steps.
    if (s.officer.readOnly && !["GET", "HEAD"].includes(c.req.method) && !c.req.path.startsWith("/admin/account/")) {
      return c.html(officerPage(s.officer, "overview", "Read only", `<div class="card"><p>Ask an admin if you need a change made.</p><p><a href="/admin">Back to the dashboard</a></p></div>`), 403);
    }
    // Tabs taken away on the Officers tab: their pages and buttons refuse, and the dashboard opens on a tab they have.
    const tab = tabOfPath(c.req.path);
    if (tab && !canOpenTab(s.officer, tab)) {
      const home = firstTab(s.officer);
      if (c.req.path === "/admin" || c.req.path === "/admin/") return c.redirect(home.href, 303);
      return c.html(officerPage(s.officer, "account", "Not available", `<div class="card"><p>Your officer account can't open this tab. Ask an admin if you need it.</p><p><a href="${home.href}">Go to ${home.label}</a></p></div>`), 403);
    }
    return next();
  });

  // ---------- Account: own password and two-step verification ----------

  async function accountPage(o: Officer, message = "", error = "") {
    const passwordCard = o.main
      ? `<div class="card"><h2>Password</h2><p class="muted">This is the shared officer login. Its password is the <code>ADMIN_PASSWORD</code> secret;
        change it in GitHub and run <strong>Deploy server</strong>.</p></div>`
      : `<div class="card"><h2>${o.mustChangePassword ? "Choose your password" : "Change your password"}</h2>
        ${o.mustChangePassword ? "<p>You signed in with a temporary password. Choose your own to continue.</p>" : ""}
        <form method="post" action="/admin/account/password">
          ${o.mustChangePassword ? "" : '<label for="cur">Current password</label><input id="cur" name="current" type="password" autocomplete="current-password" required>'}
          <label for="new">New password</label><input id="new" name="password" type="password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" required>
          <label for="again">New password again</label><input id="again" name="again" type="password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" required>
          <p class="muted">At least ${MIN_PASSWORD_LENGTH} characters.</p>
          <button type="submit">Save password</button>
        </form></div>`;
    if (o.mustChangePassword) return officerPage(o, "account", "Account", ok(message) + bad(error) + passwordCard);
    const steps = await secondSteps(db, o.username);
    const recovery = o.main
      ? "set a new <code>ADMIN_PASSWORD</code> and run <strong>Deploy server</strong> to set it up again"
      : "ask an admin to reset your two-step verification";
    const addPasskeyForm = (label: string, cls = "") => `<label for="passkey-name">Passkey name</label>
      <input id="passkey-name" maxlength="40" placeholder="iPhone, YubiKey, …">
      <button type="button"${cls ? ` class="${cls}"` : ""} data-passkey="create" data-options="/admin/account/passkeys/options" data-finish="/admin/account/passkeys">${label}</button>
      <p id="passkey-status" class="bad" role="alert"></p>`;
    if (!steps.main) {
      const choose = `<div class="card"><h2>Set up two-step verification</h2>
        <p>Every officer confirms it's them with a second step after their password. Choose how you'll do it. You can add the other later as a backup.</p>
        <h3>Passkey</h3><p class="muted">Use Face ID, Touch ID, Windows Hello or a security key. Nothing to type.</p>${addPasskeyForm("Set up a passkey")}
        <h3>Authenticator app</h3><p class="muted">Enter a 6-digit code from an app such as the Passwords app, Google Authenticator or 1Password. Comes with backup codes.</p>
        <form method="post" action="/admin/account/two-factor/start"><button type="submit" class="btn secondary">Set up an authenticator app</button></form></div>`;
      return officerPage(o, "account", "Account", ok(message) + bad(error) + passwordCard + choose + PASSKEY_SCRIPT);
    }
    const label = (m: "code" | "passkey") => (m === "code" ? "authenticator app" : "passkey");
    const both = steps.code && steps.passkeys.length > 0;
    const other = steps.main === "code" ? "passkey" : "code";
    const summary = `<div class="card"><h2>Two-step verification</h2>
      <p class="ok">On. Your main method is your ${label(steps.main)}${both ? `, with your ${label(other)} as a backup` : ""}.</p>
      ${both ? `<form method="post" action="/admin/account/main-method"><input type="hidden" name="method" value="${other}"><button type="submit" class="btn secondary">Make the ${label(other)} my main method</button></form>` : ""}
      <p class="muted">If you lose ${both ? "both" : `your ${label(steps.main)}`}, ${steps.code ? "sign in with a backup code or " : ""}${recovery}.</p></div>`;
    const lastOne = (kind: "code" | "passkey") => (kind === "code" ? !steps.passkeys.length : !steps.code && steps.passkeys.length === 1);
    const passkeyRows = steps.passkeys
      .map((p) => `<tr><td><strong>${esc(p.name)}</strong><br><span class="muted">Added ${esc(shortDate(p.created_at))}${p.last_used_at ? ` · last used ${esc(shortDate(p.last_used_at))}` : ""}</span></td>
        <td class="actions">${lastOne("passkey") ? "" : `<form method="post" action="/admin/account/passkeys/${encodeURIComponent(p.id)}/delete"><button class="btn secondary danger" ${askFirst(`Remove the passkey ${p.name}?`)}>Remove</button></form>`}</td></tr>`)
      .join("");
    const passkeyCard = `<div class="card"><h2>Passkeys</h2>
      ${steps.passkeys.length ? `<table>${passkeyRows}</table>` : `<p class="muted">Add a passkey${steps.code ? " as a backup" : ""} to sign in with Face ID, Touch ID, Windows Hello or a security key.</p>`}
      <p class="muted">With a passkey you can press <strong>Sign in with a passkey</strong> on the sign-in page, with no user name or password. If yours doesn't show up there, add it again here.</p>
      ${addPasskeyForm("Add a passkey", "btn secondary")}</div>`;
    const appCard = steps.code
      ? `<div class="card"><h2>Authenticator app</h2><p class="ok">On.</p>
        <p class="muted">${await remainingBackupCodes(db, o.username)} backup codes left. Each one signs you in once if you don't have your phone.</p>
        <form method="post" action="/admin/account/two-factor/backup-codes">${codeField()}<button type="submit" class="btn secondary">Get new backup codes</button></form>
        ${lastOne("code") ? "" : `<form method="post" action="/admin/account/two-factor/remove"><button type="submit" class="btn secondary danger" ${askFirst("Remove your authenticator app and its backup codes?")}>Remove authenticator app</button></form>`}</div>`
      : `<div class="card"><h2>Authenticator app</h2><p class="muted">Add an authenticator app as a backup. It comes with backup codes too.</p>
        <form method="post" action="/admin/account/two-factor/start"><button type="submit" class="btn secondary">Set up an authenticator app</button></form></div>`;
    const ordered = steps.main === "passkey" ? passkeyCard + appCard : appCard + passkeyCard;
    return officerPage(o, "account", "Account", ok(message) + bad(error) + passwordCard + summary + ordered + PASSKEY_SCRIPT);
  }

  admin.get("/account", async (c) => c.html(await accountPage(c.get("officer"), c.req.query("ok") ?? "")));

  admin.post("/account/password", async (c) => {
    const o = c.get("officer");
    if (o.main) return c.redirect("/admin/account", 303);
    const f = await c.req.parseBody();
    const pw = String(f.password ?? "");
    const again = String(f.again ?? "");
    if (!o.mustChangePassword) {
      const row = await db.get<{ password_hash: string }>("SELECT password_hash FROM officers WHERE username = ?", o.username);
      if (!row || !(await verifyPassword(String(f.current ?? ""), row.password_hash))) return c.html(await accountPage(o, "", "Your current password isn't right."), 400);
    }
    if (pw.length < MIN_PASSWORD_LENGTH) return c.html(await accountPage(o, "", `Use at least ${MIN_PASSWORD_LENGTH} characters.`), 400);
    if (pw !== again) return c.html(await accountPage(o, "", "The two new passwords don't match."), 400);
    if (await verifyPasswordIsTemp(o.username, pw)) return c.html(await accountPage(o, "", "Choose a password that's different from the temporary one."), 400);
    await setOwnPassword(db, o.username, pw, c.get("sessionHash"));
    await log(c, o, "password-changed", o.mustChangePassword ? "Chose their own password in place of the temporary one" : "");
    return c.redirect(`/admin/account?ok=${encodeURIComponent("Password saved.")}`, 303);
  });

  async function verifyPasswordIsTemp(username: string, pw: string) {
    const row = await db.get<{ password_hash: string; must_change_password: number }>("SELECT password_hash, must_change_password FROM officers WHERE username = ?", username);
    return !!row?.must_change_password && (await verifyPassword(pw, row.password_hash));
  }

  const setupPage = (o: Officer, secret: string, error = "") => {
    const url = otpauthUrl(o.username, secret);
    const grouped = secret.match(/.{1,4}/g)!.join(" ");
    return officerPage(o, "account", "Account", `<div class="card"><h2>Set up two-step verification</h2>${bad(error)}
      <p>On your phone, <a href="${esc(url)}">tap here to add Council ${esc(config.council.number)} to your authenticator app</a>.
      On a computer, add a new code in your authenticator app and enter this setup key:</p>
      <p><code style="font-size:18px;letter-spacing:.05em">${esc(grouped)}</code><br>${copyButton(secret)}</p>
      <form method="post" action="/admin/account/two-factor/confirm">${codeField("Then enter the 6-digit code it shows")}
      <button type="submit">Turn on</button></form></div>`);
  };

  const backupPage = (o: Officer, codes: string[], heading: string) =>
    officerPage(o, "account", "Account", `<div class="card"><h2>${esc(heading)}</h2>
      <p>Keep these backup codes somewhere safe, like your password manager. Each one signs you in once if you don't have your phone. They won't be shown again.</p>
      <pre style="font-size:17px">${codes.map(esc).join("\n")}</pre>${copyButton(codes.join("\n"))}
      <p><a class="btn" href="/admin/account">Done</a></p></div>`);

  admin.post("/account/two-factor/start", async (c) => {
    const o = c.get("officer");
    if (await twoFactorOn(db, o.username)) return c.redirect("/admin/account", 303);
    return c.html(setupPage(o, await startTwoFactor(db, o.username)));
  });

  admin.post("/account/two-factor/confirm", async (c) => {
    const o = c.get("officer");
    if (!(await codeLimit(c, o))) return c.html(await accountPage(o, "", "Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    const codes = await confirmTwoFactor(db, o.username, String(f.code ?? ""));
    if (!codes) {
      const t = await twoFactorFor(db, o.username);
      if (!t || t.confirmed) return c.redirect("/admin/account", 303);
      return c.html(setupPage(o, t.secret, "That code didn't match. Check the time on your phone and try the newest code."), 400);
    }
    await log(c, o, "two-factor-added");
    return c.html(backupPage(o, codes, "Your authenticator app is set up"));
  });

  admin.post("/account/two-factor/backup-codes", async (c) => {
    const o = c.get("officer");
    if (!(await codeLimit(c, o))) return c.html(await accountPage(o, "", "Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    if ((await verifySecondStep(db, o.username, String(f.code ?? ""))) !== "code") return c.html(await accountPage(o, "", "That code didn't work."), 400);
    const codes = await replaceBackupCodes(db, o.username);
    await log(c, o, "backup-codes-new");
    return c.html(backupPage(o, codes, "New backup codes"));
  });

  admin.post("/account/two-factor/remove", async (c) => {
    const o = c.get("officer");
    if (!(await removeAuthenticator(db, o.username))) return c.html(await accountPage(o, "", "Add a passkey before removing your authenticator app."), 400);
    await setMainMethod(db, o.username, "passkey");
    await log(c, o, "two-factor-removed");
    return c.redirect(`/admin/account?ok=${encodeURIComponent("Your authenticator app and backup codes are removed.")}`, 303);
  });

  admin.post("/account/main-method", async (c) => {
    const o = c.get("officer");
    const method = String((await c.req.parseBody()).method ?? "");
    const s = await secondSteps(db, o.username);
    if ((method !== "code" && method !== "passkey") || !s.code || !s.passkeys.length) return c.redirect("/admin/account", 303);
    await setMainMethod(db, o.username, method);
    await log(c, o, "main-method", method === "code" ? "Authenticator app" : "Passkey");
    return c.redirect(`/admin/account?ok=${encodeURIComponent(`Your ${method === "code" ? "authenticator app" : "passkey"} is now your main method.`)}`, 303);
  });

  admin.post("/account/passkeys/options", async (c) => {
    const o = c.get("officer");
    const existing = await passkeysFor(db, o.username);
    if (existing.length >= 10) return c.json({ error: "You can have up to 10 passkeys. Remove one first." }, 400);
    return c.json({
      challenge: await giveChallenge(c.get("sessionHash")),
      rp: { id: relyingParty(c).rpId, name: `Council ${config.council.number} Officers` },
      user: { id: userHandle(o.username), name: o.username, displayName: displayName(o) },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      excludeCredentials: existing.map((p) => ({ type: "public-key", id: p.id })),
      // Discoverable (a resident key), so it works for Sign in with a passkey without a user name.
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "preferred" },
      attestation: "none",
      timeout: 120_000,
    });
  });

  admin.post("/account/passkeys", async (c) => {
    const o = c.get("officer");
    const hash = c.get("sessionHash");
    const row = await db.get<{ challenge: string }>("SELECT challenge FROM admin_sessions WHERE token_hash = ?", hash);
    const challenge = await takeChallenge(hash, row?.challenge ?? "");
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    let key;
    try {
      key = await verifyRegistration(body, { challenge, ...relyingParty(c) });
    } catch (e) {
      return c.json({ error: `The passkey couldn't be added: ${(e as Error).message}.` }, 400);
    }
    if (await db.get("SELECT 1 FROM officer_passkeys WHERE id = ?", key.id)) return c.json({ error: "That passkey is already set up." }, 409);
    await addPasskey(db, o.username, { ...key, name: passkeyName(body.name) });
    await log(c, o, "passkey-added", passkeyName(body.name));
    return c.json({ redirect: `/admin/account?ok=${encodeURIComponent("Passkey added.")}` });
  });

  admin.post("/account/passkeys/:id/delete", async (c) => {
    const o = c.get("officer");
    const removed = (await passkeysFor(db, o.username)).find((p) => p.id === c.req.param("id"));
    if (!(await removePasskey(db, o.username, c.req.param("id")))) return c.html(await accountPage(o, "", "Set up another method before removing your only passkey."), 400);
    await log(c, o, "passkey-removed", removed?.name ?? "");
    return c.redirect(`/admin/account?ok=${encodeURIComponent("Passkey removed.")}`, 303);
  });

  // ---------- Officers (admins, and officers given Manage officers) ----------

  const managersOnly = async (c: Context<AdminEnv>, next: () => Promise<void>) =>
    c.get("officer").canManageOfficers ? next() : c.text("Ask an admin for permission to manage officers.", 403);
  admin.use("/officers/*", managersOnly);
  admin.use("/officers", managersOnly);

  /**
   * The officer a button acts on: never the shared login and never yourself (your own account is on the Account tab).
   * Only an admin can change an admin, so Manage officers can't be used to take over an admin's account.
   */
  async function targetOf(c: Context<AdminEnv>) {
    const o = c.get("officer");
    const target = await findOfficer(db, normalizeUsername(c.req.param("username")));
    if (!target || target.main || target.username === o.username) return undefined;
    return target.admin && !o.admin ? undefined : target;
  }

  /** Why removing or demoting an admin isn't allowed right now, if it isn't: the shared login is off and it would leave too few. */
  async function tooFewAdminsLeft(target: Officer): Promise<string> {
    if (!target.admin || (await sharedLoginOn(db))) return "";
    return (await adminCount(db)) - 1 < MIN_ADMINS
      ? `The shared officer login is off, so at least ${MIN_ADMINS} officers must stay admins. Make another officer an admin first.`
      : "";
  }

  async function officersPage(o: Officer, message = "", error = "") {
    const d = shortDate;
    const box = (name: string, on: number, label: string) =>
      `<label style="font-weight:400;margin:4px 0"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""} style="width:auto"> ${label}</label>`;
    const rows = (await listOfficers(db))
      .map((r) => {
        const who = `<td><strong>${esc(r.name)}</strong>${r.is_admin ? ' <span class="ok">Admin</span>' : ""}<br><span class="muted">${esc(r.username)} · added ${esc(d(r.created_at))}</span><br>
          ${r.must_change_password ? '<span class="muted">Temporary password</span>' : "Password set"} · ${r.two_factor ? '<span class="ok">Two-step on</span>' : '<span class="bad">Two-step not set up</span>'}
          ${!r.two_factor && !r.must_change_password && r.setup_until <= now() ? '<br><span class="muted">Their time to set it up ran out: give them a new password so they can.</span>' : ""}</td>`;
        if (r.username === o.username) {
          const mine = r.is_admin ? "Admin" : r.read_only ? "Read only" : [r.can_import && "Import roster", r.can_backups && "Backups", r.can_manage_officers && "Manage officers"].filter(Boolean).join(", ");
          return `<tr>${who}<td colspan="2"><span class="muted">This is you${mine ? `: ${esc(mine)}` : ""}. Change your password on the Account tab.</span></td></tr>`;
        }
        if (r.is_admin && !o.admin) return `<tr>${who}<td colspan="2"><span class="muted">Only an admin can change an admin.</span></td></tr>`;
        const u = encodeURIComponent(r.username);
        return `<tr>${who}
        <td><form method="post" action="/admin/officers/${u}/permissions">
          ${o.admin ? box("admin", r.is_admin, "Admin (every permission)") : ""}
          ${box("readonly", r.read_only, "Read only")}${box("import", r.can_import, "Import roster")}${box("backups", r.can_backups, "Backups")}${box("manage", r.can_manage_officers, "Manage officers")}
          ${r.is_admin ? "" : `<fieldset style="border:0;padding:0;margin:8px 0 0"><legend class="muted" style="padding:0">Tabs they can open</legend>${LIMITED_TABS.map((t) => `<label style="font-weight:400;margin:4px 0"><input type="checkbox" name="tab" value="${t}"${parseHiddenTabs(r.hidden_tabs).includes(t) ? "" : " checked"} style="width:auto"> ${TAB_LABELS[t]}</label>`).join("")}<input type="hidden" name="tabs_shown" value="1"></fieldset>`}
          <button class="btn secondary" style="margin:4px 0 0;padding:6px 10px;font-size:14px">Save</button></form></td>
        <td class="actions">
          <form method="post" action="/admin/officers/${u}/reset"><button class="btn secondary" ${askFirst(`Give ${r.name} a new temporary password? They'll be signed out.`)}>New password</button></form>
          ${r.two_factor ? `<form method="post" action="/admin/officers/${u}/two-factor-off"><button class="btn secondary" ${askFirst(`Reset two-step verification for ${r.name}? Their passkeys and authenticator app are removed, they're signed out, and they set it up again when they sign in.`)}>Reset two-step</button></form>` : ""}
          <form method="post" action="/admin/officers/${u}/delete"><button class="btn secondary danger" ${askFirst(`Remove ${r.name}? They'll be signed out and can't sign in again.`)}>Remove</button></form>
        </td></tr>`;
      })
      .join("");
    return officerPage(o, "officers", "Officers", `${ok(message)}${bad(error) && `<div class="card">${bad(error)}</div>`}
      <div class="card"><h2>Add an officer</h2>
      <form method="post" action="/admin/officers">
        <label for="n">Name</label><input id="n" name="name" required maxlength="80" placeholder="Grand Knight">
        <label for="u">User name</label><input id="u" name="username" required maxlength="32" autocapitalize="none" autocorrect="off" spellcheck="false" pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{1,31}">
        <p class="muted">Letters, numbers, dots, dashes or underscores. You'll get a temporary password to pass along. At their first sign-in they choose their own password and set up two-step verification.</p>
        <button type="submit">Add officer</button>
      </form></div>
      ${await sharedLoginCard(o)}
      <div class="card span"><h2>Officers</h2><table class="officers">${rows || "<tr><td>No other officers yet.</td></tr>"}</table>
      <p class="muted"><strong>Admin</strong> gives every permission, including marking members inactive, the waiting list and making other admins. Only an admin can change an admin.
      <strong>Import roster</strong> lets an officer import a roster file on the Roster tab. <strong>Backups</strong> lets them see the nightly backups there, back up now, download a backup and restore one.
      <strong>Manage officers</strong> lets them use this tab for officers who aren't admins: add officers, give new temporary passwords, reset two-step, remove officers and set these permissions.
      <strong>Read only</strong> lets them see everything but change nothing: no edits, dues, messages or other permissions. It takes the place of the others.
      <strong>Tabs they can open</strong> picks which of Overview, Roster, Messages, Slides and Settings an officer has; the others leave their menu. Account is always there, Officers comes with Manage officers, and admins open every tab.
      Every other officer can see the roster and dues, edit members and post messages.</p></div>`);
  }

  /** The shared officer login (ADMIN_PASSWORD): admins can turn it off once enough admins can sign in on their own. */
  async function sharedLoginCard(o: Officer): Promise<string> {
    const user = `<code>${esc(mainUsername())}</code>`;
    const on = await sharedLoginOn(db);
    if (!o.admin) return `<div class="card"><h2>Shared officer login</h2><p class="muted">The shared login (${user}) is ${on ? "on" : "off"}. Only an admin can change it.</p></div>`;
    if (!on && !config.admin.password) {
      return `<div class="card"><h2>Shared officer login</h2><p>The shared login (${user}) is off, and the <code>ADMIN_PASSWORD</code> secret is removed.
        If every admin is ever locked out, add <code>ADMIN_PASSWORD</code> again with a new password and run <strong>Deploy server</strong> to turn it back on.</p></div>`;
    }
    if (!on) {
      return `<div class="card"><h2>Shared officer login</h2><p>The shared login (${user}) is off, so only officers with their own accounts can sign in.
        You can now remove the <code>ADMIN_PASSWORD</code> secret in GitHub. If every admin is ever locked out, add it again with a new password and run <strong>Deploy server</strong> to turn it back on.</p>
        <form method="post" action="/admin/officers/shared-login/on"><button class="btn secondary">Turn the shared login back on</button></form></div>`;
    }
    const ready = await readyAdminCount(db);
    const button = ready >= MIN_ADMINS
      ? `<form method="post" action="/admin/officers/shared-login/off"><button class="btn secondary danger" ${askFirst(`Turn off the shared ${mainUsername()} login? Anyone signed in with it is signed out, and from then on only officers with their own accounts can sign in.`)}>Turn off the shared login</button></form>`
      : `<p class="muted">To turn it off, make at least ${MIN_ADMINS} officers admins. Each needs to have chosen their own password and set up two-step verification. ${ready} ${ready === 1 ? "is" : "are"} ready now.</p>`;
    return `<div class="card"><h2>Shared officer login</h2><p>The shared login (${user}, with the <code>ADMIN_PASSWORD</code> secret) is on.
      ${o.main ? "You're signed in with it. " : ""}It has every permission and can't be removed, only turned off. Once it's off, at least ${MIN_ADMINS} officers must stay admins.</p>${button}</div>`;
  }

  const tempPage = (o: Officer, name: string, username: string, temp: string, heading: string) =>
    officerPage(o, "officers", "Officers", `<div class="card"><h2>${esc(heading)}</h2>
      <p>Pass these along to ${esc(name)}. When they sign in they'll choose their own password and set up two-step verification with a passkey or an authenticator app. This temporary password won't be shown again.</p>
      <p>Sign in at <strong>${esc(config.publicUrl)}/admin</strong><br>User name: <code>${esc(username)}</code><br>Temporary password: <code style="font-size:18px">${esc(temp)}</code></p>
      ${copyButton(`Sign in at ${config.publicUrl}/admin\nUser name: ${username}\nTemporary password: ${temp}`)}
      <p><a class="btn" href="/admin/officers">Done</a></p></div>`);

  admin.get("/officers", async (c) => c.html(await officersPage(c.get("officer"), c.req.query("ok") ?? "")));

  admin.post("/officers", async (c) => {
    const o = c.get("officer");
    const f = await c.req.parseBody();
    const name = String(f.name ?? "").trim().slice(0, 80);
    const username = normalizeUsername(f.username);
    if (!name) return c.html(await officersPage(o, "", "Enter the officer's name."), 400);
    if (!validUsername(username)) return c.html(await officersPage(o, "", "Use 2 to 32 letters, numbers, dots, dashes or underscores for the user name."), 400);
    if (username === mainUsername() || (await db.get("SELECT 1 AS yes FROM officers WHERE username = ?", username))) {
      return c.html(await officersPage(o, "", `The user name ${username} is already taken.`), 409);
    }
    const temp = await addOfficer(db, username, name);
    await log(c, o, "officer-added", `${name} (${username})`);
    return c.html(tempPage(o, name, username, temp, `${name} is added`));
  });

  admin.post("/officers/shared-login/:state{on|off}", async (c) => {
    const o = c.get("officer");
    if (!o.admin) return c.text("Only an admin can change the shared officer login.", 403);
    if (c.req.param("state") === "on") {
      if (!config.admin.password) return c.redirect("/admin/officers", 303);
      await setSharedLogin(db, true);
      await log(c, o, "shared-login", "Turned it back on");
      return c.redirect(`/admin/officers?ok=${encodeURIComponent(`The shared ${mainUsername()} login is back on.`)}`, 303);
    }
    if ((await readyAdminCount(db)) < MIN_ADMINS) {
      return c.html(await officersPage(o, "", `Make at least ${MIN_ADMINS} officers admins, each with their own password and two-step verification, before turning off the shared login.`), 400);
    }
    await setSharedLogin(db, false);
    await log(c, o, "shared-login", "Turned it off");
    if (o.main) {
      deleteCookie(c, SESSION_COOKIE, { path: "/admin", secure: isHttps(c) });
      return c.redirect("/admin/sign-in?signed-out=1", 303);
    }
    return c.redirect(`/admin/officers?ok=${encodeURIComponent(`The shared ${mainUsername()} login is off. You can now remove the ADMIN_PASSWORD secret in GitHub.`)}`, 303);
  });

  admin.post("/officers/:username/permissions", async (c) => {
    const o = c.get("officer");
    const target = await targetOf(c);
    if (!target) return c.redirect("/admin/officers", 303);
    const f = await c.req.parseBody({ all: true });
    // Only an admin can make or unmake an admin.
    const makeAdmin = o.admin ? f.admin === "1" : false;
    if (target.admin && !makeAdmin) {
      const why = await tooFewAdminsLeft(target);
      if (why) return c.html(await officersPage(o, "", why), 409);
    }
    const canImport = f.import === "1";
    const canBackups = f.backups === "1";
    const canManageOfficers = f.manage === "1";
    const readOnly = !makeAdmin && f.readonly === "1";
    const ticked = new Set((Array.isArray(f.tab) ? f.tab : f.tab === undefined ? [] : [f.tab]).map(String));
    // The tab boxes are on the form only for officers who aren't admins; without them, keep the tabs as they were.
    const hiddenTabs = f.tabs_shown === "1" ? LIMITED_TABS.filter((t) => !ticked.has(t)) : undefined;
    await setPermissions(db, target.username, { admin: makeAdmin, canImport, canManageOfficers, canBackups, readOnly, hiddenTabs });
    const list = [canImport && "import the roster", canBackups && "use backups", canManageOfficers && "manage officers"].filter(Boolean);
    const said = makeAdmin
      ? `${target.name} is an admin now, with every permission.`
      : readOnly ? `${target.name} is read only now: they can see everything but can't make changes.`
      : list.length ? `${target.name} can now ${list.join(" and ")}.` : `${target.name} has no extra permissions now.`;
    const tabsNote = !makeAdmin && hiddenTabs?.length ? ` They can't open ${hiddenTabs.map((t) => TAB_LABELS[t]).join(", ")}.` : "";
    await log(c, o, "officer-permissions", said + tabsNote);
    return c.redirect(`/admin/officers?ok=${encodeURIComponent(said + tabsNote)}`, 303);
  });

  admin.post("/officers/:username/reset", async (c) => {
    const target = await targetOf(c);
    if (!target) return c.redirect("/admin/officers", 303);
    const temp = await resetOfficerPassword(db, target.username);
    await log(c, c.get("officer"), "officer-password-reset", `${target.name} (${target.username})`);
    return c.html(tempPage(c.get("officer"), target.name, target.username, temp, `New temporary password for ${target.name}`));
  });

  admin.post("/officers/:username/two-factor-off", async (c) => {
    const target = await targetOf(c);
    if (!target) return c.redirect("/admin/officers", 303);
    await resetTwoFactor(db, target.username);
    await log(c, c.get("officer"), "officer-two-factor-reset", `${target.name} (${target.username})`);
    return c.redirect(`/admin/officers?ok=${encodeURIComponent(`${target.name} is signed out and will set up two-step verification again at their next sign-in.`)}`, 303);
  });

  admin.post("/officers/:username/delete", async (c) => {
    const target = await targetOf(c);
    if (!target) return c.redirect("/admin/officers", 303);
    const why = await tooFewAdminsLeft(target);
    if (why) return c.html(await officersPage(c.get("officer"), "", why), 409);
    await removeOfficer(db, target.username);
    await log(c, c.get("officer"), "officer-removed", `${target.name} (${target.username})`);
    return c.redirect(`/admin/officers?ok=${encodeURIComponent(`${target.name} is removed and signed out.`)}`, 303);
  });
}
