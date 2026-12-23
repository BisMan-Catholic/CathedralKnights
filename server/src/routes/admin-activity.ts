/**
 * The Activity tab (admins only): the security activity log of src/activity.ts, newest first, with filters. Roster edits
 * have their own history on the Roster tab, so they aren't repeated here.
 */
import type { Hono } from "hono";
import {
  ACTIVITY_DAYS, ACTIVITY_GROUPS, ACTIVITY_KINDS, ACTIVITY_PAGE_SIZE, type ActivityKind, deviceSummary, isActivityGroup, listActivity, recentFailures,
} from "../activity.js";
import { config } from "../config.js";
import type { DB } from "../db.js";
import { esc } from "../util/html.js";
import { zoneFormatter } from "../util/time.js";
import { type AdminEnv, officerPage } from "./admin-auth.js";

export function activityRoutes(admin: Hono<AdminEnv>, db: DB) {
  const when = (s: number) => zoneFormatter(config.council.timeZone, { dateStyle: "medium", timeStyle: "medium" }).format(new Date(s * 1000));

  admin.get("/activity", async (c) => {
    const o = c.get("officer");
    if (!o.admin) return c.html(officerPage(o, "account", "Not available", `<div class="card"><p>Only an admin can see the activity log.</p><p><a href="/admin">Back to the dashboard</a></p></div>`), 403);
    const group = isActivityGroup(c.req.query("show")) ? c.req.query("show") as keyof typeof ACTIVITY_GROUPS : undefined;
    const before = Number(c.req.query("before")) || undefined;
    const rows = await listActivity(db, { group, before, limit: ACTIVITY_PAGE_SIZE + 1 });
    const more = rows.length > ACTIVITY_PAGE_SIZE;
    const shown = rows.slice(0, ACTIVITY_PAGE_SIZE);
    const failures = await recentFailures(db);

    const link = (g: string | undefined, label: string) =>
      `<a class="btn secondary"${g === group ? ' aria-current="true" style="font-weight:700"' : ""} href="/admin/activity${g ? `?show=${g}` : ""}">${esc(label)}</a>`;
    const filters = [link(undefined, "Everything"), ...Object.entries(ACTIVITY_GROUPS).map(([g, label]) => link(g, label))].join(" ");
    const failed = (k: string) => k.endsWith("-failed") || k.endsWith("-blocked");
    const tableRows = shown
      .map((r) => {
        const what = ACTIVITY_KINDS[r.kind as ActivityKind]?.label ?? r.kind;
        const who = r.name || r.username;
        const device = deviceSummary(r.device);
        return `<tr><td style="white-space:nowrap">${esc(when(r.at))}</td>
          <td>${who ? esc(who) : '<span class="muted">Unknown</span>'}${r.name && r.username && r.name !== r.username ? `<br><span class="muted">${esc(r.username)}</span>` : ""}</td>
          <td><span${failed(r.kind) ? ' class="bad"' : ""}>${esc(what)}</span>${r.detail ? `<br><span class="muted">${esc(r.detail)}</span>` : ""}</td>
          <td>${esc(r.ip) || '<span class="muted">Unknown</span>'}${device ? `<br><span class="muted" title="${esc(r.device)}">${esc(device)}</span>` : ""}</td></tr>`;
      })
      .join("");
    const older = more ? `<p><a class="btn secondary" href="/admin/activity?${group ? `show=${group}&` : ""}before=${shown[shown.length - 1].id}">Older</a></p>` : "";
    const summary = failures.officer || failures.card
      ? `<p>In the last 24 hours: <strong class="${failures.officer ? "bad" : ""}">${failures.officer}</strong> failed or blocked officer sign-in${failures.officer === 1 ? "" : "s"} and
        <strong class="${failures.card ? "bad" : ""}">${failures.card}</strong> failed or blocked card sign-in${failures.card === 1 ? "" : "s"}, from ${failures.addresses} address${failures.addresses === 1 ? "" : "es"}.</p>`
      : `<p class="ok">No failed sign-ins in the last 24 hours.</p>`;

    return c.html(officerPage(o, "activity", "Activity", `<div class="card span"><h2>Security activity</h2>${summary}
      <p class="muted">Officer sign-ins and failed tries, changes to officer accounts and two-step verification, roster downloads, imports, backups and restores,
      and failed card sign-ins in the app or on the website, kept ${ACTIVITY_DAYS} days. Only admins see this tab. Changes to members are in the
      <a href="/admin/roster/changes">roster history</a>. A failed card sign-in names the member only when the member number belongs to someone.</p>
      <p>${filters}</p></div>
      <div class="card span"><table><tr><th>When</th><th>Who</th><th>What</th><th>From</th></tr>${tableRows || `<tr><td colspan="4">Nothing ${before ? "older" : "yet"}.</td></tr>`}</table>${older}</div>`));
  });
}
