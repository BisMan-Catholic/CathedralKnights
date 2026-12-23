import { Hono } from "hono";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import { appPushConfigured, type ApnsTransport } from "../push/apns.js";
import type { BackupStore } from "../backup.js";
import { refreshCards } from "../cards.js";
import { androidPushConfigured, type FetchFn } from "../push/fcm.js";
import {
  AUDIENCE_GROUPS, REMINDER_OFFSETS, audienceLabel, createMessage, dashboardMessages, deleteMessage, getMessage, localDateTimeValue, messageState,
  parseAudience, readCounts, readMessageForm, sendDueNotifications, sendDueReminders, updateMessage, type CouncilMessage,
} from "../messages.js";
import { expandCalendar } from "../feeds/calendar.js";
import { libraryUrl, listLibrary, type LibraryPicture } from "../display-uploads.js";
import { queryRosterOptions } from "../roster-query.js";
import { parseRoster, rosterManagedInDashboard, syncRoster } from "../roster.js";
import { bars, dashboardStats } from "../stats.js";
import { safeEq } from "../officers.js";
import { esc } from "../util/html.js";
import { type AdminEnv, mountOfficerAuth, officerPage } from "./admin-auth.js";
import { activityRoutes } from "./admin-activity.js";
import { rosterRoutes } from "./admin-roster.js";
import { settingsRoutes } from "./admin-settings.js";
import { slidesRoutes } from "./admin-slides.js";
import { ARRANGE_BAR, ARRANGE_SCRIPT, arrangeCards, loadLayout, overviewLayoutRoutes } from "./overview-layout.js";
import { zoneFormatter } from "../util/time.js";

/** How many members the Overview's Who owes dues list shows before its Show all button. */
const OWES_SHOWN = 15;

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
    const layout = await loadLayout(db, c.get("officer").username);
    const stat = (n: number | string, label: string) => `<div><strong>${esc(n)}</strong><div class="muted">${esc(label)}</div></div>`;
    const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return c.html(
      officerPage(
        c.get("officer"),
        "overview",
        "Overview",
        `${flash(c)}
        ${ARRANGE_BAR}
        ${arrangeCards(layout, {
          roster: `<h2>Roster</h2><div class="stats">
          ${stat(a.members, "active members")}
          ${stat(a.paid, `paid for ${a.year}`)}
          ${a.inGrace ? stat(a.inGrace, "in the dues grace period") : ""}
          ${a.saidPaid ? stat(a.saidPaid, a.saidPaid === 1 ? "says he just paid, in the app" : "say they just paid, in the app") : ""}
          ${stat(a.behind, "behind on dues")}
          ${stat(a.fourth, "4th degree")}
          ${stat(a.recurring, "recurring dues")}
          ${stat(a.clergy, "clergy")}
          ${a.guests ? stat(a.guests, a.guests === 1 ? "guest from another council" : "guests from other councils") : ""}
        </div>
        <p class="muted">${a.lastSync ? `Last changed ${esc(when(a.lastSync))}. ` : ""}Officers add members and record dues on the Roster tab, and cards update right away. <a href="/admin/roster">See the roster</a></p>`,
          dues: `<h2>Dues</h2><div class="stats">
          ${stat(usd(a.owed), "owed in balances")}
          ${stat(a.owing, a.owing === 1 ? "member owes a balance" : "members owe a balance")}
          ${stat(usd(a.credit), "in credit")}
          ${stat(a.duesStatus[2][1], "owe 2 years or more")}
        </div>
          ${bars([...a.duesStatus, ...(a.inGrace ? [["In the grace period", a.inGrace] as [string, number]] : []), ...(a.saidPaid ? [["Says he just paid", a.saidPaid] as [string, number]] : []), ["Recurring dues", a.recurring]], a.members)}
          ${a.duesByMonth.length ? `<h3>Dues recorded by month</h3>${bars(a.duesByMonth)}
          <h3>Balances paid down by month</h3>${bars(a.paidDownByMonth, undefined, usd)}
          <p class="muted">From the roster's change history, which starts ${esc(zoneFormatter(config.council.timeZone, { dateStyle: "medium" }).format(new Date(a.trendSince * 1000)))}. Balance drops count dashboard edits and imports.</p>` : ""}`,
          milestones: `<h2>Coming up: membership milestones</h2>
          ${a.milestones.length ? `<table><tr><th>Member</th><th>Milestone</th><th>First Degree</th></tr>${a.milestones
            .map((x) => `<tr><td><a href="/admin/roster/${esc(x.number)}">${esc(x.name)}</a></td><td>${x.years} years in ${x.year}</td><td>${esc(longDate(x.date))}</td></tr>`)
            .join("")}</table>` : '<p class="muted">Nobody reaches 25, 50 or 75 years this year or next.</p>'}
          <p class="muted">Counted from each member's First Degree date, for this year and next.</p>`,
          details: `<h2>Roster details</h2>
          <h3>Degree</h3>${bars(a.byDegree)}
          <h3>Member type</h3>${bars(a.byType)}
          <h3>Member class</h3>${bars(a.byClass)}
          <h3>Years of service in the council</h3>${bars(a.byService)}
          <h3>Members by First Degree year</h3>${bars(a.byDecade)}
        `,
          owes: `<h2>Who owes dues</h2>
          ${a.owes.length ? `<table><tr><th>Member</th><th>Balance</th><th>Paid through</th></tr>${a.owes
            .map((x, i) => `<tr${i >= OWES_SHOWN ? " hidden" : ""}><td><a href="/admin/roster/${esc(x.number)}">${esc(x.name)}</a></td><td>${esc(usd(x.balance))}</td><td>${x.paidThrough || ""}</td></tr>`)
            .join("")}</table>${a.owes.length > OWES_SHOWN ? `<button type="button" class="btn secondary" onclick="this.closest('.card').querySelectorAll('tr[hidden]').forEach((r)=>{r.hidden=false});this.remove()">Show all ${a.owes.length}</button>` : ""}` : '<p class="muted">Nobody owes a balance.</p>'}
          <p class="muted">Highest balance first. <a href="/admin/roster?balance=owes">See them on the Roster tab</a>, where Download what's shown saves the list.</p>`,
          app: `<h2>App and Wallet</h2><div class="stats">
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
        <p class="muted">Counts only. The server doesn't track visits or who opens what.</p>`,
        })}
        ${ARRANGE_SCRIPT}`,
      ),
    );
  });

  rosterRoutes(admin, db, apns, googleFetch, backups);
  settingsRoutes(admin, db, apns, googleFetch);
  slidesRoutes(admin, db, fetchText);
  overviewLayoutRoutes(admin, db);
  activityRoutes(admin, db);

  // Council messages: post now or schedule one with an active time, give it an expiry time, edit it before (or after)
  // it goes out. A scheduled message's notification goes out when it starts showing (src/messages.ts).
  const pushNote = () => (appPushConfigured() || androidPushConfigured() ? "" : " <span class='bad'>(push not configured)</span>");

  /** What the form offers: the Roster's types and classes, the Slides library's pictures and the next two months' events. */
  interface FormOptions {
    types: string[];
    classes: string[];
    pictures: LibraryPicture[];
    events: { title: string; start: number }[];
    eventsFailed: boolean;
  }
  const formOptions = async (): Promise<FormOptions> => {
    const from = new Date();
    const to = new Date(Date.now() + 62 * 86_400_000);
    const [roster, pictures, events] = await Promise.all([
      queryRosterOptions(db),
      listLibrary(db),
      fetchText(config.feeds.calendar)
        .then((ics) => expandCalendar(ics, { from, to, defaultTimeZone: config.council.timeZone }).filter((e) => !e.allDay))
        .catch((e) => {
          console.error("calendar feed failed", e);
          return undefined;
        }),
    ]);
    return {
      types: roster.types.filter(Boolean),
      classes: roster.classes.filter(Boolean),
      pictures,
      events: (events ?? []).map((e) => ({ title: e.title, start: Math.floor(Date.parse(e.start) / 1000) })).slice(0, 80),
      eventsFailed: !events,
    };
  };

  const select = (id: string, name: string, options: [string, string][], value: string) =>
    `<select id="${id}" name="${name}">${options.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;

  const messageForm = (action: string, m: Partial<CouncilMessage> & { author?: string | null }, button: string, o: FormOptions) => {
    const tz = config.council.timeZone;
    const sent = m.pushed && m.notify;
    const a = parseAudience(m.audience ?? null);
    const withCurrent = (list: string[], current: string) => (current && !list.includes(current) ? [...list, current] : list);
    // The message's own event stays in the list after it leaves the calendar's next two months, so saving keeps it.
    const events = m.eventTitle && m.eventStart != null && !o.events.some((e) => e.start === m.eventStart && e.title === m.eventTitle)
      ? [{ title: m.eventTitle, start: m.eventStart }, ...o.events]
      : o.events;
    const eventValue = m.eventTitle && m.eventStart != null ? `${m.eventStart}|${m.eventTitle}` : "";
    const offset = m.eventStart != null && m.reminderAt != null ? m.eventStart - m.reminderAt : 86400;
    const nearestOffset = REMINDER_OFFSETS.reduce((best, [s]) => (Math.abs(s - offset) < Math.abs(best - offset) ? s : best), 86400);
    return `<form method="post" action="${action}">
          <label for="t">Title</label><input id="t" name="title" required maxlength="80" value="${esc(m.title ?? "")}">
          <label for="b">Message</label><textarea id="b" name="body" rows="4" required maxlength="2000">${esc(m.body ?? "")}</textarea>
          <label for="l">Link (optional)</label><input id="l" name="link" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${esc(config.council.website)}/…" value="${esc(m.link ?? "")}">
          <p class="muted" style="margin-top:4px">A web page, an email address as <code>mailto:name@example.org</code>, which opens the email app, or a phone number as <code>tel:+17015550100</code>, which starts a call.</p>
          <label for="a">From</label><input id="a" name="author" placeholder="Grand Knight" value="${esc(m.author ?? "")}">
          <label for="pic">Picture (optional)</label>${select("pic", "picture_id", [["", "No picture"], ...o.pictures.map((p): [string, string] => [String(p.id), p.title])], m.pictureId ? String(m.pictureId) : "")}
          <p class="muted" style="margin-top:4px">From the Pictures library on the Slides tab.${m.pictureId && !o.pictures.some((p) => p.id === m.pictureId) ? " Its picture was deleted from the library." : ""}</p>

          <fieldset class="offices"><legend>Who it's for</legend>
            <div class="row">
              <div><label for="ag">Group</label>${select("ag", "audience_group", [["", "Everyone"], ...AUDIENCE_GROUPS], a.group)}</div>
              <div><label for="ad">Degree</label>${select("ad", "audience_degree", [["", "Any"], ["1", "1st degree"], ["2", "2nd degree"], ["3", "3rd degree"], ["4", "4th degree"]], a.degree)}</div>
            </div>
            <div class="row">
              <div><label for="aty">Type</label>${select("aty", "audience_type", [["", "Any"], ...withCurrent(o.types, a.type).map((t): [string, string] => [t, t])], a.type)}</div>
              <div><label for="acl">Class</label>${select("acl", "audience_class", [["", "Any"], ...withCurrent(o.classes, a.class).map((t): [string, string] => [t, t])], a.class)}</div>
            </div>
            <p class="muted">Everyone with Any shows it to everyone with the app. Pick anything else and only members signed in to the app who match see it and get its notifications.</p>
          </fieldset>

          <div class="row">
            <div><label for="act">Active from (optional)</label><input id="act" name="active_at" type="datetime-local" value="${esc(m.activeAt && m.activeAt > (m.createdAt ?? 0) ? localDateTimeValue(m.activeAt, tz) : "")}"></div>
            <div><label for="exp">Expires (optional)</label><input id="exp" name="expires_at" type="datetime-local" value="${esc(localDateTimeValue(m.expiresAt ?? null, tz))}"></div>
          </div>
          <p class="muted">Leave Active from blank to post it now, or pick a later time to schedule it: members see it from then, with its notification. Leave Expires blank to keep it until it's deleted. Times are the council's (${esc(tz)}).</p>
          <label class="check" style="margin-top:12px"><input type="checkbox" name="pinned" value="1"${m.pinned ? " checked" : ""}> Pin to the top of Messages until it expires (unpins any other)</label>

          <fieldset class="offices"><legend>Reminder (optional)</legend>
            <div class="row">
              <div><label for="re">Event</label>${select("re", "reminder_event", [["", "No reminder"], ...events.map((e): [string, string] => [`${e.start}|${e.title}`, `${e.title}, ${when(e.start)}`])], eventValue)}</div>
              <div><label for="ro">Send it</label>${select("ro", "reminder_offset", REMINDER_OFFSETS.map(([v, l]): [string, string] => [String(v), l]), String(nearestOffset))}</div>
            </div>
            <p class="muted">A second notification to the same members before the event this message is about.${o.eventsFailed ? " <span class='bad'>The calendar couldn't be read just now, so only this message's own event is listed.</span>" : ""}${m.reminderPushed && m.reminderAt != null ? " The reminder went out. Saving doesn't send it again unless you pick another event." : ""}</p>
          </fieldset>

          ${sent
            ? `<p class="muted">The notification went out. Saving doesn't send it again.</p><input type="hidden" name="push" value="1">`
            : `<label class="check" style="margin-top:12px"><input type="checkbox" name="push" value="1"${m.notify ?? true ? " checked" : ""}> Send a notification when it starts showing${pushNote()}</label>`}
          <button type="submit">${button}</button>
        </form>`;
  };
  const stateBadge = (m: CouncilMessage) => {
    const tz = { scheduled: `Scheduled for ${when(m.activeAt)}`, live: "", expired: `Expired ${when(m.expiresAt)}` }[messageState(m)];
    return tz ? `<span class="badge${messageState(m) === "expired" ? " warn" : ""}">${esc(tz)}</span>` : "";
  };
  const optionBadges = (m: CouncilMessage) =>
    [
      m.pinned && messageState(m) !== "expired" ? `<span class="badge">Pinned</span>` : "",
      m.audience ? `<span class="badge">${esc(audienceLabel(m.audience))}</span>` : "",
      m.reminderAt != null && m.eventTitle
        ? `<span class="badge">${esc(m.reminderPushed ? `Reminder sent` : `Reminder ${when(m.reminderAt)}`)}</span>`
        : "",
    ].join("");
  const pushAll = async () => {
    const first = await sendDueNotifications(db, apns, googleFetch);
    const reminders = await sendDueReminders(db, apns, googleFetch, config.council.timeZone);
    return { messages: first.messages + reminders.messages, sent: first.sent + reminders.sent };
  };

  admin.get("/messages", async (c) => {
    // Opening the tab also sends any scheduled notification or reminder the cron hasn't reached yet.
    await pushAll().catch((e) => console.error("scheduled messages failed", e));
    const msgs = await dashboardMessages(db);
    const readOnly = c.get("officer").readOnly;
    const [opened, options, pictures] = await Promise.all([readCounts(db, msgs.map((m) => m.id)), readOnly ? undefined : formOptions(), listLibrary(db)]);
    const pictureUrl = new Map(pictures.map((p) => [p.id, libraryUrl(config.publicUrl, p)]));
    return c.html(
      officerPage(
        c.get("officer"),
        "messages",
        "Messages",
        `${flash(c)}
        ${readOnly ? "" : `<div class="card"><h2>Send a council message</h2>
        ${messageForm("/admin/messages", { author: c.get("officer").name }, "Post message", options!)}</div>`}

        <div class="card"><h2>Recent messages</h2><table>${msgs
          .map((m) => `<tr><td>${esc(when(m.activeAt))}${m.expiresAt != null && messageState(m) !== "expired" ? `<br><span class="muted">until ${esc(when(m.expiresAt))}</span>` : ""}</td>
          <td>${m.pictureId && pictureUrl.has(m.pictureId) ? `<img src="${esc(pictureUrl.get(m.pictureId)!)}" alt="" loading="lazy" style="float:right;width:64px;height:48px;object-fit:cover;border-radius:6px;margin-left:8px">` : ""}<strong>${esc(m.title)}</strong>${stateBadge(m)}${optionBadges(m)}<br><span class="muted">${esc(m.body.slice(0, 140))}</span>
          ${messageState(m) === "scheduled" ? "" : `<br><span class="muted">Opened on ${opened.get(m.id) ?? 0} phone${opened.get(m.id) === 1 ? "" : "s"}</span>`}</td>
          <td style="white-space:nowrap">${readOnly ? "" : `<a class="btn secondary" style="margin:0 6px 0 0;padding:6px 10px" href="/admin/messages/${m.id}/edit">Edit</a>`}<form method="post" action="/admin/messages/${m.id}/delete" style="display:inline"><button class="btn secondary" style="margin:0;padding:6px 10px">Delete</button></form></td></tr>`)
          .join("") || "<tr><td>None yet.</td></tr>"}</table></div>`,
      ),
    );
  });

  admin.post("/messages", async (c) => {
    const fields = readMessageForm(await c.req.parseBody(), config.council.timeZone);
    if ("error" in fields) return c.redirect(`/admin/messages?ok=${encodeURIComponent(fields.error)}`);
    await createMessage(db, fields);
    await sendDueReminders(db, apns, googleFetch, config.council.timeZone).catch((e) => console.error("reminders failed", e));
    let note = fields.activeAt != null && fields.activeAt > now() ? `Message scheduled for ${when(fields.activeAt)}.` : "Message posted.";
    if (fields.notify && !(fields.activeAt != null && fields.activeAt > now())) {
      const out = await sendDueNotifications(db, apns, googleFetch);
      note += ` Notified ${out.sent} phone(s).`;
    }
    return c.redirect(`/admin/messages?ok=${encodeURIComponent(note)}`);
  });

  admin.get("/messages/:id/edit", async (c) => {
    const m = await getMessage(db, Number(c.req.param("id")));
    if (!m) return c.redirect("/admin/messages?ok=That+message+was+deleted");
    if (c.get("officer").readOnly) return c.redirect("/admin/messages");
    return c.html(
      officerPage(
        c.get("officer"),
        "messages",
        "Messages",
        `${flash(c)}<div class="card"><h2>Edit message ${stateBadge(m)}</h2>
        ${messageForm(`/admin/messages/${m.id}`, m, "Save message", await formOptions())}
        <p><a href="/admin/messages">Back to messages</a></p></div>`,
      ),
    );
  });

  admin.post("/messages/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const fields = readMessageForm(await c.req.parseBody(), config.council.timeZone);
    if ("error" in fields) return c.redirect(`/admin/messages/${id}/edit?ok=${encodeURIComponent(fields.error)}`);
    if (!(await updateMessage(db, id, fields))) return c.redirect("/admin/messages?ok=That+message+was+deleted");
    const out = await pushAll();
    return c.redirect(`/admin/messages?ok=${encodeURIComponent(`Message saved.${out.messages ? ` Notified ${out.sent} phone(s).` : ""}`)}`);
  });

  admin.post("/messages/:id/delete", async (c) => {
    await deleteMessage(db, Number(c.req.param("id")));
    return c.redirect("/admin/messages?ok=Message+deleted");
  });

  return admin;
}
