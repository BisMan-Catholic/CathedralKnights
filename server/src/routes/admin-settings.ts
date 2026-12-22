import type { Hono } from "hono";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import { refreshCards } from "../cards.js";
import type { ApnsTransport } from "../push/apns.js";
import type { FetchFn } from "../push/fcm.js";
import { cardValidUntil, currentDuesYear } from "../roster.js";
import { currentGraceDays, MAX_GRACE_DAYS, saveGraceDays, savedGraceDays } from "../settings.js";
import { esc } from "../util/html.js";
import { loadNewsStatus, type SavedNewsStatus } from "../feeds/news.js";
import { zoneFormatter } from "../util/time.js";
import { type AdminEnv, officerPage } from "./admin-auth.js";

/** The Settings tab: council-wide settings. Every officer can see them; admins change them. */
export function settingsRoutes(admin: Hono<AdminEnv>, db: DB, apns: ApnsTransport, googleFetch?: FetchFn) {
  /** "January 31, 2027 at 11:59 PM", in the council's time zone. */
  const endOf = (paidThrough: number) =>
    zoneFormatter(config.council.timeZone, { dateStyle: "long", timeStyle: "short" }).format(cardValidUntil({ duesPaidThrough: paidThrough }));

  /** For admins: how the server's last read of the website's news went, so a problem there can be fixed. */
  const newsStatusCard = (status: SavedNewsStatus | null) => {
    const when = (at: number) => zoneFormatter(config.council.timeZone, { dateStyle: "medium", timeStyle: "short" }).format(new Date(at * 1000));
    const line = (label: string, value: string | undefined) => (value ? `<p><strong>${label}:</strong> ${esc(value === "ok" ? "read fine" : value)}</p>` : "");
    return `<div class="card"><h2>Website news</h2>
          <p class="muted">How the server last read the website's news for the app's News tab. Only admins see this.</p>
          ${status
            ? `${line("News feed", status.feed)}${line("Older news pages", status.older)}<p class="muted">Last tried ${esc(when(status.at))}${status.okAt ? `, last read fine ${esc(when(status.okAt))}` : ""}. The server reads it again each hour, or after 15 minutes when it fails, and the app shows the posts it has kept meanwhile.</p>`
            : "<p>Not read since this was added.</p>"}
        </div>`;
  };

  admin.get("/settings", async (c) => {
    const o = c.get("officer");
    const days = await currentGraceDays(db);
    const fromDashboard = (await savedGraceDays(db)) !== undefined;
    // The year whose cards are next to run out: this year's, until the grace period for last year's is over.
    const year = currentDuesYear();
    const shown = Date.now() <= cardValidUntil({ duesPaidThrough: year - 1 }).getTime() ? year - 1 : year;
    const ok = c.req.query("ok");
    const error = c.req.query("error");
    return c.html(
      officerPage(
        o,
        "settings",
        "Settings",
        `${ok ? `<div class="card ok">${esc(ok)}</div>` : ""}${error ? `<div class="card"><p class="bad">${esc(error)}</p></div>` : ""}
        <div class="card"><h2>Dues grace period</h2>
          <p>Days after December 31 that a member's card stays good while his new year's dues are recorded. During the grace period his Apple and Google Wallet cards stay valid, he can sign in to the app, and the Overview counts him as in the grace period, not behind.</p>
          <p><strong>${days === 0 ? "No grace period." : `${days} ${days === 1 ? "day" : "days"}.`}</strong> Cards paid through ${shown} are good until ${esc(endOf(shown))} (${esc(config.council.timeZone.replace(/_/g, " "))}).${fromDashboard ? "" : ' <span class="muted">Not set here yet, so this comes from the server setup.</span>'}</p>
          ${o.admin
            ? `<form method="post" action="/admin/settings/grace">
              <label for="grace_days">Grace period, in days (0 to ${MAX_GRACE_DAYS})</label>
              <input id="grace_days" name="grace_days" type="number" min="0" max="${MAX_GRACE_DAYS}" step="1" required value="${days}" style="max-width:10em">
              <p class="muted">31 days keeps cards good through January 31. Saving sends every member's card its new date, so cards already in Wallet update too.</p>
              <button type="submit">Save</button>
            </form>`
            : '<p class="muted">Only an admin can change it.</p>'}
        </div>
        ${o.admin ? newsStatusCard(await loadNewsStatus(db)) : ""}`,
      ),
    );
  });

  admin.post("/settings/grace", async (c) => {
    if (!c.get("officer").admin) return c.redirect(`/admin/settings?error=${encodeURIComponent("Only an admin can change the grace period.")}`);
    const f = await c.req.parseBody();
    const days = Number(String(f.grace_days ?? "").trim());
    if (!Number.isInteger(days) || days < 0 || days > MAX_GRACE_DAYS) {
      return c.redirect(`/admin/settings?error=${encodeURIComponent(`The grace period must be a whole number of days from 0 to ${MAX_GRACE_DAYS}.`)}`);
    }
    if (days === (await currentGraceDays(db)) && (await savedGraceDays(db)) !== undefined) {
      return c.redirect(`/admin/settings?ok=${encodeURIComponent("No change.")}`);
    }
    await saveGraceDays(db, days);
    // Every member's card carries its expiration date, so each one is sent again. Guests' cards don't expire.
    const members = (await db.all<{ member_number: string }>(
      "SELECT DISTINCT p.member_number FROM passes p JOIN members m ON m.member_number = p.member_number WHERE m.guest = 0",
    )).map((r) => r.member_number);
    if (members.length) {
      await db.run(
        `UPDATE passes SET updated_at = ? WHERE member_number IN (${members.map(() => "?").join(",")})`,
        now(), ...members,
      );
    }
    const { walletPushes, googleWalletUpdates } = await refreshCards(db, apns, googleFetch, members);
    const note = `Grace period set to ${days} ${days === 1 ? "day" : "days"}. Sent the new date to ${walletPushes} ${walletPushes === 1 ? "phone" : "phones"} with Apple Wallet cards and ${googleWalletUpdates} Google Wallet ${googleWalletUpdates === 1 ? "card" : "cards"}.`;
    return c.redirect(`/admin/settings?ok=${encodeURIComponent(note)}`);
  });
}
