import { Hono } from "hono";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import { joinRequestsCsv } from "../join.js";
import { appPushConfigured, pushPassUpdates, pushToApp, type ApnsTransport } from "../push/apns.js";
import { updateGoogleCards } from "../passes/google.js";
import { androidPushConfigured, pushToAndroid, type FetchFn } from "../push/fcm.js";
import { cardName, duesCurrent, listMembers, parseRoster, syncRoster } from "../roster.js";
import { memberClassName, memberTypeName, money } from "../passes/membership.js";
import { bars, dashboardStats } from "../stats.js";
import { safeEq } from "../officers.js";
import { esc } from "../util/html.js";
import { type AdminEnv, mountOfficerAuth, officerPage } from "./admin-auth.js";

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
  const admin = new Hono<AdminEnv>();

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

  // Everything else is the officer dashboard: sign-in, two-step verification, Sign out, accounts.
  mountOfficerAuth(admin, db);

  const when = (s: unknown) =>
    new Date(Number(s) * 1000).toLocaleString("en-US", { timeZone: config.council.timeZone, dateStyle: "medium", timeStyle: "short" });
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
          ${stat(a.behind, "behind on dues")}
          ${stat(a.fourth, "4th degree")}
          ${stat(a.recurring, "recurring dues")}
          ${stat(a.clergy, "clergy")}
        </div>
        <p class="muted">${a.lastSync ? `Last synced ${esc(when(a.lastSync))}. ` : ""}The roster is managed in the private <code>CathedralKnights-Membership</code> repo. Record dues there; cards update automatically. <a href="/admin/roster">See the roster</a></p></div>

        <div class="card"><h2>Roster details</h2>
          <h3>Degree</h3>${bars(a.byDegree)}
          <h3>Member type</h3>${bars(a.byType)}
          <h3>Member class</h3>${bars(a.byClass)}
          <h3>Dues</h3>${bars([[`Paid for ${a.year} or later`, a.paid], ["Behind", a.behind], ["Recurring dues", a.recurring]], a.members)}
          <p class="muted">Balances from the roster: ${usd(a.owed)} owed by ${a.owing} member${a.owing === 1 ? "" : "s"}, ${usd(a.credit)} in credit.</p>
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
        <p class="muted">Counts only. The server doesn't track visits or who opens what.</p></div>

        <div class="card"><h2>Tap to Join requests</h2>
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

  admin.get("/roster", async (c) => {
    const members = (await listMembers(db)).filter((m) => m.active);
    const rows = members
      .map((m) => {
        const behind = !duesCurrent(m);
        const typeClass = [m.memberType && memberTypeName(m.memberType), m.memberClass && memberClassName(m.memberClass)].filter(Boolean).join(", ");
        const since = m.firstDegreeDate.slice(0, 4);
        const tags = [behind ? "behind" : "paid", m.degree === 4 ? "fourth" : "", m.recurringDues ? "recurring" : "", (m.duesAssessmentBalance ?? 0) > 0 ? "owes" : ""].filter(Boolean).join(" ");
        return `<tr data-tags="${tags}"><td>${esc(m.memberNumber)}</td><td><strong>${esc(cardName(m))}</strong></td><td>${m.degree}</td><td>${esc(typeClass)}</td>
          <td>${esc(since)}</td><td${behind ? ' class="bad"' : ""}>${m.duesPaidThrough}</td><td>${m.recurringDues ? "Yes" : ""}</td>
          <td>${m.duesAssessmentBalance == null ? "" : esc(money(m.duesAssessmentBalance))}</td></tr>`;
      })
      .join("");
    return c.html(
      officerPage(
        c.get("officer"),
        "roster",
        "Roster",
        `<div class="card"><div class="row">
          <div><label for="q">Search</label><input id="q" type="search" placeholder="Name or member number" autocomplete="off"></div>
          <div><label for="f">Show</label><select id="f"><option value="">Everyone</option><option value="behind">Behind on dues</option>
            <option value="owes">Owes a balance</option><option value="fourth">4th degree</option><option value="recurring">Recurring dues</option></select></div>
        </div><p class="muted" id="count">${members.length} active members</p>
        <div class="scroll"><table class="roster"><thead><tr><th>Number</th><th>Name</th><th>Degree</th><th>Type, class</th><th>Since</th><th>Paid through</th><th>Recurring</th><th>Balance</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="8">No members yet. Run Sync roster in the Membership repo.</td></tr>'}</tbody></table></div>
        <p class="muted">Member details are for council business only. The roster is managed in the private <code>CathedralKnights-Membership</code> repo.</p></div>
        <script>
        (() => {
          const q = document.getElementById("q"), f = document.getElementById("f"), count = document.getElementById("count");
          const rows = [...document.querySelectorAll(".roster tbody tr[data-tags]")];
          const update = () => {
            const text = q.value.trim().toLowerCase(), tag = f.value;
            let shown = 0;
            for (const r of rows) {
              const show = (!text || r.textContent.toLowerCase().includes(text)) && (!tag || r.dataset.tags.split(" ").includes(tag));
              r.hidden = !show;
              if (show) shown++;
            }
            count.textContent = shown + (shown === rows.length ? " active members" : " of " + rows.length + " members");
          };
          q.addEventListener("input", update);
          f.addEventListener("change", update);
        })();
        </script>`,
      ),
    );
  });

  admin.get("/messages", async (c) => {
    const msgs = await db.all("SELECT * FROM messages ORDER BY created_at DESC LIMIT 20");
    return c.html(
      officerPage(
        c.get("officer"),
        "messages",
        "Messages",
        `${flash(c)}
        <div class="card"><h2>Send a council message</h2>
        <form method="post" action="/admin/messages">
          <label for="t">Title</label><input id="t" name="title" required maxlength="80">
          <label for="b">Message</label><textarea id="b" name="body" rows="4" required maxlength="2000"></textarea>
          <label for="l">Link (optional)</label><input id="l" name="link" type="url" placeholder="${esc(config.council.website)}/…">
          <label for="a">From</label><input id="a" name="author" placeholder="Grand Knight" value="${esc(c.get("officer").name)}">
          <label><input type="checkbox" name="push" value="1" checked style="width:auto"> Send a notification to everyone's phone ${appPushConfigured() || androidPushConfigured() ? "" : "<span class='bad'>(push not configured)</span>"}</label>
          <button type="submit">Post message</button>
        </form></div>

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
