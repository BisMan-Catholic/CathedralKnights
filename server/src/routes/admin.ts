import { Hono } from "hono";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import { joinRequestsCsv } from "../join.js";
import { appPushConfigured, pushPassUpdates, pushToApp, type ApnsTransport } from "../push/apns.js";
import { updateGoogleCards } from "../passes/google.js";
import { androidPushConfigured, pushToAndroid, type FetchFn } from "../push/fcm.js";
import { currentDuesYear, duesCurrent, listMembers, parseRoster, syncRoster } from "../roster.js";
import { rateLimiter } from "../util/cache.js";
import { esc, page } from "../util/html.js";
import { clientIp } from "./api.js";

const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const SESSION_COOKIE = "ck_officer";
/** How long an officer stays signed in without signing out. */
const SESSION_SECONDS = 12 * 60 * 60;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";

async function officerSignedIn(db: DB, c: Context): Promise<boolean> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return false;
  const row = await db.get("SELECT 1 AS ok FROM admin_sessions WHERE token_hash = ? AND created_at > ?", sha256(token), now() - SESSION_SECONDS);
  return !!row;
}

const signInPage = (message = "", error = "") =>
  page(
    "Officer sign in",
    `<header><small>Council ${esc(config.council.number)} · Officers</small><h1>Sign in</h1></header><main>
    ${message ? `<div class="card ok">${esc(message)}</div>` : ""}
    <div class="card">
      ${error ? `<p class="bad" role="alert">${esc(error)}</p>` : ""}
      <form method="post" action="/admin/sign-in">
        <label for="u">User name</label><input id="u" name="user" autocomplete="username" autocapitalize="none" required>
        <label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
        <button type="submit">Sign in</button>
      </form>
    </div></main>`,
    '<meta name="robots" content="noindex">',
  );

/** Pushes Wallet updates for every pass of the given members. */
async function pushMembers(db: DB, apns: ApnsTransport, memberNumbers: string[]): Promise<number> {
  if (!memberNumbers.length) return 0;
  const serials = (await db.all<{ serial: string }>(
    `SELECT serial FROM passes WHERE member_number IN (${memberNumbers.map(() => "?").join(",")})`, ...memberNumbers)).map((r) => r.serial);
  return pushPassUpdates(db, apns, serials).catch((e) => {
    console.error("wallet push failed", e);
    return 0;
  });
}

export function adminRoutes(db: DB, apns: ApnsTransport, googleFetch?: FetchFn) {
  const admin = new Hono();

  /**
   * Roster sync from the private CathedralKnights-Membership repo (GitHub Action).
   * Body: the raw roster.csv. Auth: Bearer ROSTER_SYNC_TOKEN. ?dryRun=1 validates only.
   */
  admin.post("/roster/sync", async (c) => {
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!config.admin.rosterSyncToken || !safeEq(token, config.admin.rosterSyncToken)) return c.json({ error: "unauthorized" }, 401);
    const { members, errors } = parseRoster(await c.req.text());
    if (errors.length) return c.json({ error: "invalid_roster", errors }, 422);
    if (c.req.query("dryRun")) return c.json({ ok: true, dryRun: true, members: members.length });
    const result = await syncRoster(db, members);
    const [pushed, google] = await Promise.all([
      pushMembers(db, apns, result.changed),
      updateGoogleCards(db, result.changed, googleFetch).catch((e) => {
        console.error("google wallet update failed", e);
        return 0;
      }),
    ]);
    return c.json({ ok: true, members: members.length, ...result, changed: result.changed.length, walletPushes: pushed, googleWalletUpdates: google });
  });

  // Everything else is the officer dashboard: a sign-in page, then a session cookie that Sign out ends.
  const signInLimit = rateLimiter(10, 15 * 60);

  admin.use("/*", async (c, next) => {
    if (!config.admin.password) return c.text("Set ADMIN_PASSWORD to enable the officer dashboard.", 503);
    return next();
  });

  admin.get("/sign-in", async (c) => {
    if (await officerSignedIn(db, c)) return c.redirect("/admin");
    return c.html(signInPage(c.req.query("signed-out") ? "You've signed out." : ""));
  });

  admin.post("/sign-in", async (c) => {
    if (!signInLimit(clientIp((n) => c.req.header(n)))) return c.html(signInPage("", "Too many tries. Please wait 15 minutes."), 429);
    const f = await c.req.parseBody();
    const userOk = safeEq(String(f.user ?? "").trim(), config.admin.user);
    const passwordOk = safeEq(String(f.password ?? ""), config.admin.password ?? "");
    if (!userOk || !passwordOk) return c.html(signInPage("", "That user name and password don't match."), 401);
    const token = randomBytes(32).toString("base64url");
    await db.batch([
      ["DELETE FROM admin_sessions WHERE created_at <= ?", [now() - SESSION_SECONDS]],
      ["INSERT INTO admin_sessions (token_hash, created_at) VALUES (?, ?)", [sha256(token), now()]],
    ]);
    setCookie(c, SESSION_COOKIE, token, { path: "/admin", httpOnly: true, secure: isHttps(c), sameSite: "Lax", maxAge: SESSION_SECONDS });
    return c.redirect("/admin", 303);
  });

  admin.post("/sign-out", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await db.run("DELETE FROM admin_sessions WHERE token_hash = ?", sha256(token));
    deleteCookie(c, SESSION_COOKIE, { path: "/admin", secure: isHttps(c) });
    return c.redirect("/admin/sign-in?signed-out=1", 303);
  });

  admin.use("/*", async (c, next) => {
    if (!(await officerSignedIn(db, c))) return c.redirect("/admin/sign-in", 303);
    c.header("cache-control", "no-store");
    return next();
  });

  admin.get("/", async (c) => {
    const members = (await listMembers(db)).filter((m) => m.active);
    const year = currentDuesYear();
    const paid = members.filter((m) => duesCurrent(m)).length;
    const fourth = members.filter((m) => m.degree === 4).length;
    const recurring = members.filter((m) => m.recurringDues).length;
    const passes = (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM passes"))?.n ?? 0;
    const devices = (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM app_devices"))?.n ?? 0;
    const joins = await db.all("SELECT * FROM join_requests ORDER BY created_at DESC LIMIT 50");
    const msgs = await db.all("SELECT * FROM messages ORDER BY created_at DESC LIMIT 20");
    const flash = c.req.query("ok") ? `<div class="card ok">${esc(c.req.query("ok"))}</div>` : "";
    const d = (s: unknown) => new Date(Number(s) * 1000).toLocaleString("en-US", { timeZone: config.council.timeZone, dateStyle: "medium", timeStyle: "short" });
    return c.html(
      page(
        "Officer dashboard",
        `<header class="bar"><div><small>Council ${esc(config.council.number)} · Officers</small><h1>Dashboard</h1></div>
        <form method="post" action="/admin/sign-out"><button type="submit" class="signout">Sign out</button></form></header><main>${flash}
        <div class="card"><div class="row">
          <div><strong>${members.length}</strong><div class="muted">active members</div></div>
          <div><strong>${paid}</strong><div class="muted">paid for ${year}</div></div>
          <div><strong>${recurring}</strong><div class="muted">recurring dues</div></div>
          <div><strong>${fourth}</strong><div class="muted">4th degree</div></div>
          <div><strong>${passes}</strong><div class="muted">Wallet cards</div></div>
          <div><strong>${devices}</strong><div class="muted">app installs</div></div>
        </div>
        <p class="muted">The roster is managed in the private <code>CathedralKnights-Membership</code> repo. Record dues there; cards update automatically.</p></div>

        <div class="card"><h2>Send a council message</h2>
        <form method="post" action="/admin/messages">
          <label for="t">Title</label><input id="t" name="title" required maxlength="80">
          <label for="b">Message</label><textarea id="b" name="body" rows="4" required maxlength="2000"></textarea>
          <label for="l">Link (optional)</label><input id="l" name="link" type="url" placeholder="${esc(config.council.website)}/…">
          <label for="a">From</label><input id="a" name="author" placeholder="Grand Knight">
          <label><input type="checkbox" name="push" value="1" checked style="width:auto"> Send a notification to everyone's phone ${appPushConfigured() || androidPushConfigured() ? "" : "<span class='bad'>(push not configured)</span>"}</label>
          <button type="submit">Post message</button>
        </form></div>

        <div class="card"><h2>Recent messages</h2><table>${msgs
          .map((m) => `<tr><td>${esc(d(m.created_at))}</td><td><strong>${esc(m.title)}</strong><br><span class="muted">${esc(String(m.body).slice(0, 140))}</span></td>
          <td><form method="post" action="/admin/messages/${m.id}/delete"><button class="btn secondary" style="margin:0;padding:6px 10px">Delete</button></form></td></tr>`)
          .join("") || "<tr><td>None yet.</td></tr>"}</table></div>

        <div class="card"><h2>Tap to Join requests</h2><p><a class="btn secondary" href="/admin/join.csv">Download CSV</a></p><table>
        <tr><th>When</th><th>Name</th><th>Contact</th><th>Status</th></tr>${joins
          .map((j) => `<tr><td>${esc(d(j.created_at))}<br><span class="muted">${esc(j.source)}</span></td>
          <td>${esc(j.first_name)} ${esc(j.last_name)}${Number(j.transferring) ? " <em>(transfer)</em>" : ""}<br><span class="muted">${esc(j.parish)}</span></td>
          <td><a href="mailto:${esc(j.email)}">${esc(j.email)}</a><br><a href="tel:${esc(j.phone)}">${esc(j.phone)}</a></td>
          <td><form method="post" action="/admin/join/${j.id}"><select name="status" onchange="this.form.submit()">${["new", "contacted", "joined", "not interested"]
            .map((s) => `<option ${s === j.status ? "selected" : ""}>${s}</option>`).join("")}</select></form></td></tr>`)
          .join("") || "<tr><td colspan=4>None yet.</td></tr>"}</table></div>
        </main>`,
        '<meta name="robots" content="noindex">',
      ),
    );
  });

  admin.post("/messages", async (c) => {
    const f = await c.req.parseBody();
    const title = String(f.title ?? "").trim().slice(0, 80);
    const body = String(f.body ?? "").trim().slice(0, 2000);
    const link = String(f.link ?? "").trim();
    if (!title || !body) return c.redirect("/admin?ok=Title+and+message+are+required");
    const r = await db.run("INSERT INTO messages (title, body, link, author, created_at) VALUES (?, ?, ?, ?, ?)",
      title, body, /^https?:\/\//.test(link) ? link : null, String(f.author ?? "").trim() || null, now());
    let note = "Message posted.";
    if (f.push === "1") {
      const alert = { title, body, data: { messageId: r.lastRowId, kind: "message" } };
      const failedPush = (what: string) => (e: unknown) => {
        console.error(`${what} push failed`, e);
        return { sent: 0, failed: 0 };
      };
      const [ios, android] = await Promise.all([
        pushToApp(db, apns, alert).catch(failedPush("app")),
        pushToAndroid(db, alert, googleFetch).catch(failedPush("android")),
      ]);
      await db.run("UPDATE messages SET pushed = 1 WHERE id = ?", r.lastRowId);
      note += ` Notified ${ios.sent + android.sent} phone(s).`;
    }
    return c.redirect(`/admin?ok=${encodeURIComponent(note)}`);
  });

  admin.post("/messages/:id/delete", async (c) => {
    await db.run("DELETE FROM messages WHERE id = ?", Number(c.req.param("id")));
    return c.redirect("/admin?ok=Message+deleted");
  });

  admin.post("/join/:id", async (c) => {
    const f = await c.req.parseBody();
    const status = String(f.status);
    if (["new", "contacted", "joined", "not interested"].includes(status)) {
      await db.run("UPDATE join_requests SET status = ? WHERE id = ?", status, Number(c.req.param("id")));
    }
    return c.redirect("/admin");
  });

  admin.get("/join.csv", async (c) =>
    c.body(await joinRequestsCsv(db), 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="join-requests.csv"' }),
  );

  return admin;
}
