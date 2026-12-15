/**
 * Officer sign-in for the dashboard: the sign-in page, two-step verification, Sign out, each officer's Account page
 * (own password, authenticator app) and the main admin's Officers page (add, reset, remove).
 */
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import {
  addOfficer, checkPassword, confirmTwoFactor, findOfficer, listOfficers, MIN_PASSWORD_LENGTH, normalizeUsername, type Officer,
  otpauthUrl, remainingBackupCodes, removeOfficer, replaceBackupCodes, resetOfficerPassword, setOwnPassword, sha256,
  startTwoFactor, turnOffTwoFactor, twoFactorFor, twoFactorOn, validUsername, verifyPassword, verifySecondStep, mainUsername,
} from "../officers.js";
import { rateLimiter } from "../util/cache.js";
import { esc, page } from "../util/html.js";
import { clientIp } from "./api.js";

export type AdminEnv = { Variables: { officer: Officer; sessionHash: string } };

const SESSION_COOKIE = "ck_officer";
/** How long an officer stays signed in without signing out. */
export const SESSION_SECONDS = 12 * 60 * 60;
/** How long a sign-in waits for the authenticator or backup code. */
const PENDING_SECONDS = 10 * 60;

const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";
const NOINDEX = '<meta name="robots" content="noindex">';
const displayName = (o: Officer) => o.name || o.username;
const ok = (s: string) => (s ? `<div class="card ok">${esc(s)}</div>` : "");
const bad = (s: string) => (s ? `<p class="bad" role="alert">${esc(s)}</p>` : "");

/** Page for a signed-out visitor (sign-in, the code step). */
const outsidePage = (title: string, body: string) =>
  page(`Officer ${title.toLowerCase()}`, `<header><small>Council ${esc(config.council.number)} · Officers</small><h1>${esc(title)}</h1></header><main>${body}</main>`, NOINDEX);

/** Page shell for a signed-in officer: header with Sign out, then tabs. */
export function officerPage(o: Officer, tab: "dashboard" | "officers" | "account", title: string, body: string): string {
  const tabs = [
    ["dashboard", "/admin", "Dashboard"],
    ...(o.main ? [["officers", "/admin/officers", "Officers"]] : []),
    ["account", "/admin/account", "Account"],
  ]
    .map(([key, href, label]) => `<a href="${href}"${key === tab ? ' aria-current="page"' : ""}>${label}</a>`)
    .join("");
  return page(
    title,
    `<header class="bar"><div><small>Council ${esc(config.council.number)} · Officers</small><h1>${esc(title)}</h1></div>
    <div class="who"><span>${esc(displayName(o))}</span><form method="post" action="/admin/sign-out"><button type="submit" class="signout">Sign out</button></form></div></header>
    <nav class="tabs">${tabs}</nav><main>${body}</main>`,
    NOINDEX,
  );
}

const copyButton = (text: string) =>
  `<button type="button" class="btn secondary" style="margin:8px 0 0" onclick="navigator.clipboard.writeText(${esc(JSON.stringify(text))}).then(()=>{this.textContent='Copied'})">Copy</button>`;

/** onclick that asks before a form is sent. */
const askFirst = (question: string) => `onclick="return confirm(${esc(JSON.stringify(question))})"`;

const codeField = (label = "Code from your authenticator app") =>
  `<label for="code">${label}</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" autocapitalize="none" required>`;

export function mountOfficerAuth(admin: Hono<AdminEnv>, db: DB) {
  const signInLimit = rateLimiter(10, 15 * 60);
  const codeLimit = rateLimiter(10, 15 * 60);

  async function session(c: Context) {
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return undefined;
    const hash = sha256(token);
    const row = await db.get<{ username: string; pending_two_factor: number; created_at: number }>(
      "SELECT username, pending_two_factor, created_at FROM admin_sessions WHERE token_hash = ? AND created_at > ?", hash, now() - SESSION_SECONDS);
    if (!row) return undefined;
    if (row.pending_two_factor && row.created_at <= now() - PENDING_SECONDS) return undefined;
    const officer = row.username ? await findOfficer(db, row.username) : undefined;
    return officer && { officer, hash, pending: !!row.pending_two_factor };
  }

  async function startSession(c: Context, username: string, pending: boolean) {
    const token = randomBytes(32).toString("base64url");
    await db.batch([
      ["DELETE FROM admin_sessions WHERE created_at <= ?", [now() - SESSION_SECONDS]],
      ["INSERT INTO admin_sessions (token_hash, created_at, username, pending_two_factor) VALUES (?, ?, ?, ?)", [sha256(token), now(), username, pending ? 1 : 0]],
    ]);
    setCookie(c, SESSION_COOKIE, token, { path: "/admin", httpOnly: true, secure: isHttps(c), sameSite: "Lax", maxAge: SESSION_SECONDS });
  }

  const signInForm = (message = "", error = "") =>
    outsidePage(
      "Sign in",
      `${ok(message)}<div class="card">${bad(error)}
      <form method="post" action="/admin/sign-in">
        <label for="u">User name</label><input id="u" name="user" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required>
        <label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
        <button type="submit">Sign in</button>
      </form></div>`,
    );

  const codeForm = (error = "") =>
    outsidePage(
      "Two-step verification",
      `<div class="card">${bad(error)}
      <p>Enter the 6-digit code from your authenticator app. If you don't have your phone, enter one of your backup codes.</p>
      <form method="post" action="/admin/two-factor">${codeField("Code")}<button type="submit">Continue</button></form>
      <form method="post" action="/admin/sign-out"><button type="submit" class="btn secondary">Cancel</button></form></div>`,
    );

  admin.use("/*", async (c, next) => {
    if (!config.admin.password) return c.text("Set ADMIN_PASSWORD to enable the officer dashboard.", 503);
    c.header("cache-control", "no-store");
    return next();
  });

  admin.get("/sign-in", async (c) => {
    const s = await session(c);
    if (s) return c.redirect(s.pending ? "/admin/two-factor" : "/admin");
    return c.html(signInForm(c.req.query("signed-out") ? "You've signed out." : ""));
  });

  admin.post("/sign-in", async (c) => {
    if (!signInLimit(clientIp((n) => c.req.header(n)))) return c.html(signInForm("", "Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    const officer = await checkPassword(db, f.user, f.password);
    if (!officer) return c.html(signInForm("", "That user name and password don't match."), 401);
    const pending = await twoFactorOn(db, officer.username);
    await startSession(c, officer.username, pending);
    return c.redirect(pending ? "/admin/two-factor" : "/admin", 303);
  });

  admin.get("/two-factor", async (c) => {
    const s = await session(c);
    if (!s) return c.redirect("/admin/sign-in", 303);
    if (!s.pending) return c.redirect("/admin");
    return c.html(codeForm());
  });

  admin.post("/two-factor", async (c) => {
    const s = await session(c);
    if (!s) return c.redirect("/admin/sign-in", 303);
    if (!s.pending) return c.redirect("/admin", 303);
    if (!codeLimit(s.officer.username)) return c.html(codeForm("Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    const used = await verifySecondStep(db, s.officer.username, String(f.code ?? ""));
    if (!used) return c.html(codeForm("That code didn't work. Codes change every 30 seconds, and each one works once."), 401);
    await db.run("UPDATE admin_sessions SET pending_two_factor = 0 WHERE token_hash = ?", s.hash);
    const left = used === "backup" ? await remainingBackupCodes(db, s.officer.username) : -1;
    return c.redirect(left >= 0 ? `/admin/account?ok=${encodeURIComponent(`You used a backup code. ${left} left.`)}` : "/admin", 303);
  });

  admin.post("/sign-out", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await db.run("DELETE FROM admin_sessions WHERE token_hash = ?", sha256(token));
    deleteCookie(c, SESSION_COOKIE, { path: "/admin", secure: isHttps(c) });
    return c.redirect("/admin/sign-in?signed-out=1", 303);
  });

  // Everything below needs a full sign-in. An officer with a temporary password sets their own first.
  admin.use("/*", async (c, next) => {
    const s = await session(c);
    if (!s) return c.redirect("/admin/sign-in", 303);
    if (s.pending) return c.redirect("/admin/two-factor", 303);
    if (s.officer.mustChangePassword && !["/admin/account", "/admin/account/password"].includes(c.req.path)) return c.redirect("/admin/account", 303);
    c.set("officer", s.officer);
    c.set("sessionHash", s.hash);
    return next();
  });

  // ---------- Account: own password and two-step verification ----------

  async function accountPage(o: Officer, message = "", error = "") {
    const passwordCard = o.main
      ? `<div class="card"><h2>Password</h2><p class="muted">This is the main admin account. Its password is the <code>ADMIN_PASSWORD</code> secret;
        change it in GitHub and run <strong>Deploy server</strong>.</p></div>`
      : `<div class="card"><h2>${o.mustChangePassword ? "Choose your password" : "Change your password"}</h2>
        ${o.mustChangePassword ? "<p>You signed in with a temporary password. Choose your own to continue.</p>" : ""}${bad(error)}
        <form method="post" action="/admin/account/password">
          ${o.mustChangePassword ? "" : '<label for="cur">Current password</label><input id="cur" name="current" type="password" autocomplete="current-password" required>'}
          <label for="new">New password</label><input id="new" name="password" type="password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" required>
          <label for="again">New password again</label><input id="again" name="again" type="password" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" required>
          <p class="muted">At least ${MIN_PASSWORD_LENGTH} characters.</p>
          <button type="submit">Save password</button>
        </form></div>`;
    if (o.mustChangePassword) return officerPage(o, "account", "Account", ok(message) + passwordCard);
    const t = await twoFactorFor(db, o.username);
    const twoStep = t?.confirmed
      ? `<div class="card"><h2>Two-step verification</h2><p class="ok">On. You enter a code from your authenticator app when you sign in.</p>
        <p class="muted">${await remainingBackupCodes(db, o.username)} backup codes left.</p>
        <form method="post" action="/admin/account/two-factor/backup-codes">${codeField()}<button type="submit" class="btn secondary">Get new backup codes</button></form>
        <form method="post" action="/admin/account/two-factor/off">${codeField()}<button type="submit" class="btn secondary">Turn off two-step verification</button></form></div>`
      : `<div class="card"><h2>Two-step verification</h2>
        <p>Add a second step to signing in: a 6-digit code from an authenticator app on your phone, such as the Passwords app, Google Authenticator or 1Password.</p>
        <form method="post" action="/admin/account/two-factor/start"><button type="submit">Set up two-step verification</button></form></div>`;
    return officerPage(o, "account", "Account", ok(message) + passwordCard + twoStep);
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
    if (!codeLimit(o.username)) return c.html(await accountPage(o, "", "Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    const codes = await confirmTwoFactor(db, o.username, String(f.code ?? ""));
    if (!codes) {
      const t = await twoFactorFor(db, o.username);
      if (!t || t.confirmed) return c.redirect("/admin/account", 303);
      return c.html(setupPage(o, t.secret, "That code didn't match. Check the time on your phone and try the newest code."), 400);
    }
    return c.html(backupPage(o, codes, "Two-step verification is on"));
  });

  admin.post("/account/two-factor/backup-codes", async (c) => {
    const o = c.get("officer");
    if (!codeLimit(o.username)) return c.html(await accountPage(o, "", "Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    if ((await verifySecondStep(db, o.username, String(f.code ?? ""))) !== "code") return c.html(await accountPage(o, "", "That code didn't work."), 400);
    return c.html(backupPage(o, await replaceBackupCodes(db, o.username), "New backup codes"));
  });

  admin.post("/account/two-factor/off", async (c) => {
    const o = c.get("officer");
    if (!codeLimit(o.username)) return c.html(await accountPage(o, "", "Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    if (!(await verifySecondStep(db, o.username, String(f.code ?? "")))) return c.html(await accountPage(o, "", "That code didn't work."), 400);
    await turnOffTwoFactor(db, o.username);
    return c.redirect(`/admin/account?ok=${encodeURIComponent("Two-step verification is off.")}`, 303);
  });

  // ---------- Officers (main admin only) ----------

  admin.use("/officers/*", async (c, next) => (c.get("officer").main ? next() : c.text("Only the main admin can manage officers.", 403)));
  admin.use("/officers", async (c, next) => (c.get("officer").main ? next() : c.text("Only the main admin can manage officers.", 403)));

  async function officersPage(o: Officer, message = "", error = "") {
    const d = (s: number) => new Date(s * 1000).toLocaleDateString("en-US", { timeZone: config.council.timeZone, dateStyle: "medium" });
    const rows = (await listOfficers(db))
      .map((r) => `<tr><td><strong>${esc(r.name)}</strong><br><span class="muted">${esc(r.username)} · added ${esc(d(r.created_at))}</span></td>
        <td>${r.must_change_password ? '<span class="muted">Temporary password</span>' : "Password set"}<br>${r.two_factor ? '<span class="ok">Two-step on</span>' : '<span class="muted">Two-step off</span>'}</td>
        <td class="actions">
          <form method="post" action="/admin/officers/${encodeURIComponent(r.username)}/reset"><button class="btn secondary" ${askFirst(`Give ${r.name} a new temporary password? They'll be signed out.`)}>New password</button></form>
          ${r.two_factor ? `<form method="post" action="/admin/officers/${encodeURIComponent(r.username)}/two-factor-off"><button class="btn secondary" ${askFirst(`Turn off two-step verification for ${r.name}?`)}>Reset two-step</button></form>` : ""}
          <form method="post" action="/admin/officers/${encodeURIComponent(r.username)}/delete"><button class="btn secondary danger" ${askFirst(`Remove ${r.name}? They'll be signed out and can't sign in again.`)}>Remove</button></form>
        </td></tr>`)
      .join("");
    return officerPage(o, "officers", "Officers", `${ok(message)}
      <div class="card"><h2>Add an officer</h2>${bad(error)}
      <form method="post" action="/admin/officers">
        <label for="n">Name</label><input id="n" name="name" required maxlength="80" placeholder="Grand Knight">
        <label for="u">User name</label><input id="u" name="username" required maxlength="32" autocapitalize="none" autocorrect="off" spellcheck="false" pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{1,31}">
        <p class="muted">Letters, numbers, dots, dashes or underscores. You'll get a temporary password to pass along; they choose their own when they first sign in.</p>
        <button type="submit">Add officer</button>
      </form></div>
      <div class="card"><h2>Officers</h2><table>${rows || "<tr><td>No other officers yet.</td></tr>"}</table>
      <p class="muted">You're signed in as the main admin (<code>${esc(o.username)}</code>), which can't be removed.</p></div>`);
  }

  const tempPage = (o: Officer, name: string, username: string, temp: string, heading: string) =>
    officerPage(o, "officers", "Officers", `<div class="card"><h2>${esc(heading)}</h2>
      <p>Pass these along to ${esc(name)}. They'll choose their own password when they sign in, and this temporary one won't be shown again.</p>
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
    if (username === mainUsername() || (await findOfficer(db, username))) return c.html(await officersPage(o, "", `The user name ${username} is already taken.`), 409);
    const temp = await addOfficer(db, username, name);
    return c.html(tempPage(o, name, username, temp, `${name} is added`));
  });

  admin.post("/officers/:username/reset", async (c) => {
    const target = await findOfficer(db, normalizeUsername(c.req.param("username")));
    if (!target || target.main) return c.redirect("/admin/officers", 303);
    const temp = await resetOfficerPassword(db, target.username);
    return c.html(tempPage(c.get("officer"), target.name, target.username, temp, `New temporary password for ${target.name}`));
  });

  admin.post("/officers/:username/two-factor-off", async (c) => {
    const target = await findOfficer(db, normalizeUsername(c.req.param("username")));
    if (!target || target.main) return c.redirect("/admin/officers", 303);
    await turnOffTwoFactor(db, target.username);
    return c.redirect(`/admin/officers?ok=${encodeURIComponent(`Two-step verification is off for ${target.name}. They can set it up again from Account.`)}`, 303);
  });

  admin.post("/officers/:username/delete", async (c) => {
    const target = await findOfficer(db, normalizeUsername(c.req.param("username")));
    if (!target || target.main) return c.redirect("/admin/officers", 303);
    await removeOfficer(db, target.username);
    return c.redirect(`/admin/officers?ok=${encodeURIComponent(`${target.name} is removed and signed out.`)}`, 303);
  });
}
