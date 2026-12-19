import { Hono } from "hono";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import { joinRequestsCsv } from "../join.js";
import { appPushConfigured, pushToApp, type ApnsTransport } from "../push/apns.js";
import type { BackupStore } from "../backup.js";
import { refreshCards } from "../cards.js";
import { androidPushConfigured, pushToAndroid, type FetchFn } from "../push/fcm.js";
import { parseRoster, rosterManagedInDashboard, syncRoster } from "../roster.js";
import { bars, dashboardStats } from "../stats.js";
import { safeEq } from "../officers.js";
import { esc } from "../util/html.js";
import { type AdminEnv, mountOfficerAuth, officerPage } from "./admin-auth.js";
import { rosterRoutes } from "./admin-roster.js";
import { settingsRoutes } from "./admin-settings.js";
import { slidesRoutes } from "./admin-slides.js";
import { zoneFormatter } from "../util/time.js";

export function adminRoutes(db: DB, apns: ApnsTransport, googleFetch: FetchFn | undefined, backups: BackupStore | undefined, fetchText: (url: string) => Promise<string>) {
  const admin = new Hono<AdminEnv>();

  /**
   * Roster sync from the private CathedralKnights-Membership repo (GitHub Action), from before the roster was edited
   * on the dashboard. It turns itself off once an officer changes the roster there.
   * Body: the raw roster.csv. Auth: Bearer ROSTER_SYNC_TOKEN. ?dryRun=1 validates only.
   */
  admin.post("/roster/sync", async (c) => {
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!config.admin.rosterSyncToken || !safeEq(token, config.admin.rosterSyncToken)) return c.json({ error: "unauthorized" }, 401);
    const { members, errors } = parseRoster(await c.req.text());
    if (await rosterManagedInDashboard(db)) {
      return c.json({ error: "roster_managed_in_dashboard", message: "Officers now edit the roster on the dashboard's Roster tab, so Sync roster is turned off." }, 409);
    }
    if (errors.length) return c.json({ error: "invalid_roster", errors }, 422);
    if (c.req.query("dryRun")) return c.json({ ok: true, dryRun: true, members: members.length });
    const result = await syncRoster(db, members);
    const { walletPushes: pushed, googleWalletUpdates: google } = await refreshCards(db, apns, googleFetch, result.changed);
    return c.json({ ok: true, members: members.length, ...result, changed: result.changed.length, walletPushes: pushed, googleWalletUpdates: google });
  });

  // Everything else is the officer dashboard: sign-in, two-step verification, Sign out, accounts.
  mountOfficerAuth(admin, db);

  /** 1998-05-02 → May 2, 1998 */
  const longDate = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
  const when = (s: unknown) =>
    zoneFormatter(config.council.timeZone, { dateStyle: "medium", timeStyle: "short" }).format(new Date(Number(s) * 1000));
  const flash = (c: { req: { query(k: string): string | undefined } }) => (c.req.query("ok") ? `<div class="card ok">${esc(c.req.query("ok"))}</div>` : "");

  admin.get("/", async (c) => {
    const a = await dashboardStats(db);
    const joins = await db.all("SELECT * FROM join_requests ORDER BY created_at DESC LIMIT 50");
    const stat = (n: number | string, label: string) => `<div><strong>${esc(n)}</strong><div class="muted">${esc(label)}</div></div>`;
    const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return c.html(
      officerPage(
        c.get("officer"),
        "overview",
        "Overview",
        `${flash(c)}
        <div class="card"><h2>Roster</h2><div class="stats">
          ${stat(a.members, "active members")}
          ${stat(a.paid, `paid for ${a.year}`)}
          ${a.inGrace ? stat(a.inGrace, "in the dues grace period") : ""}
          ${stat(a.behind, "behind on dues")}
          ${stat(a.fourth, "4th degree")}
          ${stat(a.recurring, "recurring dues")}
          ${stat(a.clergy, "clergy")}
          ${a.guests ? stat(a.guests, a.guests === 1 ? "guest from another council" : "guests from other councils") : ""}
        </div>
        ${a.honoraryLifeToCheck ? `<p class="bad">${a.honoraryLifeToCheck === 1 ? "1 Honorary Life member isn't" : `${a.honoraryLifeToCheck} Honorary Life members aren't`} paid through ${a.year}. <a href="/admin/roster?group=honorary-life">Check them</a></p>` : ""}
        <p class="muted">${a.lastSync ? `Last changed ${esc(when(a.lastSync))}. ` : ""}Officers add members and record dues on the Roster tab, and cards update right away. <a href="/admin/roster">See the roster</a></p></div>

        <div class="card"><h2>Dues</h2><div class="stats">
          ${stat(usd(a.owed), "owed in balances")}
          ${stat(a.owing, a.owing === 1 ? "member owes a balance" : "members owe a balance")}
          ${stat(usd(a.credit), "in credit")}
          ${stat(a.duesStatus[2][1], "owe 2 years or more")}
        </div>
          ${bars([...a.duesStatus, ...(a.inGrace ? [["In the grace period", a.inGrace] as [string, number]] : []), ["Recurring dues", a.recurring]], a.members)}
          ${a.duesByMonth.length ? `<h3>Dues recorded by month</h3>${bars(a.duesByMonth)}
          <h3>Balances paid down by month</h3>${bars(a.paidDownByMonth, undefined, usd)}
          <p class="muted">From the roster's change history, which starts ${esc(zoneFormatter(config.council.timeZone, { dateStyle: "medium" }).format(new Date(a.trendSince * 1000)))}. Balance drops count dashboard edits and imports.</p>` : ""}
          <p class="muted"><a href="/admin/roster">See who owes on the Roster tab</a>, where the Balance filter shows them and Download what's shown saves the list.</p></div>

        <div class="card"><h2>Coming up: membership milestones</h2>
          ${a.milestones.length ? `<table><tr><th>Member</th><th>Milestone</th><th>First Degree</th></tr>${a.milestones
            .map((x) => `<tr><td><a href="/admin/roster/${esc(x.number)}">${esc(x.name)}</a></td><td>${x.years} years in ${x.year}</td><td>${esc(longDate(x.date))}</td></tr>`)
            .join("")}</table>` : '<p class="muted">Nobody reaches 25, 50 or 75 years this year or next.</p>'}
          <p class="muted">Counted from each member's First Degree date, for this year and next.</p></div>

        <div class="card"><h2>Roster details</h2>
          <h3>Degree</h3>${bars(a.byDegree)}
          <h3>Member type</h3>${bars(a.byType)}
          <h3>Member class</h3>${bars(a.byClass)}
          <h3>Years of service in the council</h3>${bars(a.byService)}
          <h3>Members by First Degree year</h3>${bars(a.byDecade)}
        </div>

        <div class="card"><h2>App and Wallet</h2><div class="stats">
          ${stat(a.withCard, "members with a card")}
          ${stat(a.cards, "cards issued")}
          ${stat(a.appleOnPhones, "Apple cards on phones")}
          ${stat(a.googlePasses, "Google Wallet cards")}
          ${stat(a.iphones, "iPhones with notifications")}
          ${stat(a.androids, "Android phones with notifications")}
          ${stat(a.signedIn, "members signed in to the app")}
          ${stat(a.messages, "council messages")}
        </div>
        <h3>Share of active members</h3>${bars(a.adoption.map(([l, n]) => [`${l} (${a.members ? Math.round((n / a.members) * 100) : 0}%)`, n] as [string, number]), a.members)}
        <p class="muted">Counts only. The server doesn't track visits or who opens what.</p></div>

        <div class="card span"><h2>Tap to Join requests</h2>
        ${a.joinsByMonth.length ? `<h3>Last 12 months</h3>${bars(a.joinsByMonth)}` : ""}
        <p><a class="btn secondary" href="/admin/join.csv">Download CSV</a></p><table>
        <tr><th>When</th><th>Name</th><th>Contact</th><th>Status</th></tr>${joins
          .map((j) => `<tr><td>${esc(when(j.created_at))}<br><span class="muted">${esc(j.source)}</span></td>
          <td>${esc(j.first_name)} ${esc(j.last_name)}${Number(j.transferring) ? " <em>(transfer)</em>" : ""}<br><span class="muted">${esc(j.parish)}</span></td>
          <td><a href="mailto:${esc(j.email)}">${esc(j.email)}</a><br><a href="tel:${esc(j.phone)}">${esc(j.phone)}</a></td>
          <td><form method="post" action="/admin/join/${j.id}"><select name="status" onchange="this.form.submit()">${["new", "contacted", "joined", "not interested"]
            .map((s) => `<option ${s === j.status ? "selected" : ""}>${s}</option>`).join("")}</select></form></td></tr>`)
          .join("") || "<tr><td colspan=4>None yet.</td></tr>"}</table></div>`,
      ),
    );
  });

  rosterRoutes(admin, db, apns, googleFetch, backups);
  settingsRoutes(admin, db, apns, googleFetch);
  slidesRoutes(admin, db, fetchText);

  admin.get("/messages", async (c) => {
    const msgs = await db.all("SELECT * FROM messages ORDER BY created_at DESC LIMIT 20");
    return c.html(
      officerPage(
        c.get("officer"),
        "messages",
        "Messages",
        `${flash(c)}
        ${c.get("officer").readOnly ? "" : `<div class="card"><h2>Send a council message</h2>
        <form method="post" action="/admin/messages">
          <label for="t">Title</label><input id="t" name="title" required maxlength="80">
          <label for="b">Message</label><textarea id="b" name="body" rows="4" required maxlength="2000"></textarea>
          <label for="l">Link (optional)</label><input id="l" name="link" type="url" placeholder="${esc(config.council.website)}/…">
          <label for="a">From</label><input id="a" name="author" placeholder="Grand Knight" value="${esc(c.get("officer").name)}">
          <label><input type="checkbox" name="push" value="1" checked style="width:auto"> Send a notification to everyone's phone ${appPushConfigured() || androidPushConfigured() ? "" : "<span class='bad'>(push not configured)</span>"}</label>
          <button type="submit">Post message</button>
        </form></div>`}

        <div class="card"><h2>Recent messages</h2><table>${msgs
          .map((m) => `<tr><td>${esc(when(m.created_at))}</td><td><strong>${esc(m.title)}</strong><br><span class="muted">${esc(String(m.body).slice(0, 140))}</span></td>
          <td><form method="post" action="/admin/messages/${m.id}/delete"><button class="btn secondary" style="margin:0;padding:6px 10px">Delete</button></form></td></tr>`)
          .join("") || "<tr><td>None yet.</td></tr>"}</table></div>`,
      ),
    );
  });

  admin.post("/messages", async (c) => {
    const f = await c.req.parseBody();
    const title = String(f.title ?? "").trim().slice(0, 80);
    const body = String(f.body ?? "").trim().slice(0, 2000);
    const link = String(f.link ?? "").trim();
    if (!title || !body) return c.redirect("/admin/messages?ok=Title+and+message+are+required");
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
    return c.redirect(`/admin/messages?ok=${encodeURIComponent(note)}`);
  });

  admin.post("/messages/:id/delete", async (c) => {
    await db.run("DELETE FROM messages WHERE id = ?", Number(c.req.param("id")));
    return c.redirect("/admin/messages?ok=Message+deleted");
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
