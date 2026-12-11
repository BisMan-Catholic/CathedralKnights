import { Hono } from "hono";
import { config, walletConfigured } from "../config.js";
import type { DB } from "../db.js";
import { JoinSchema, recordJoin } from "../join.js";
import { getPassRow, passKindsFor } from "../passes/membership.js";
import { cardValidUntil, displayName, duesCurrent, getMember, verifyMember } from "../roster.js";
import { rateLimiter } from "../util/cache.js";
import { esc, page } from "../util/html.js";
import { clientIp, duesMessage, passesForMember } from "./api.js";

const header = (title: string) =>
  `<header><small>Knights of Columbus · Council ${esc(config.council.number)}</small><h1>${esc(title)}</h1></header>`;

/** Smart App Banner: shows the App Clip card in Safari when the clip is published. */
const clipBanner = () => {
  const parts = [config.app.clipBundleId && `app-clip-bundle-id=${config.app.clipBundleId}`, config.app.appStoreId && `app-id=${config.app.appStoreId}`].filter(Boolean);
  return parts.length ? `<meta name="apple-itunes-app" content="${esc(parts.join(", "))}">` : "";
};

/**
 * Browser fallbacks so nothing depends on having the app:
 *  /card  – member number + last name → Wallet pass(es) straight from Safari
 *  /join  – Tap to Join target for NFC tags / QR codes (opens the App Clip on iPhone)
 *  /v/:id – what an officer sees when scanning the QR on a card
 */
export function webRoutes(db: DB) {
  const web = new Hono();
  const limit = rateLimiter(10, 15 * 60);

  web.get("/", (c) => c.redirect(config.council.website));

  web.get("/.well-known/apple-app-site-association", (c) => {
    const team = config.wallet.teamIdentifier;
    const app = team && config.app.bundleId ? `${team}.${config.app.bundleId}` : undefined;
    const clip = team && config.app.clipBundleId ? `${team}.${config.app.clipBundleId}` : undefined;
    return c.json({
      applinks: { details: app ? [{ appIDs: [app], components: [{ "/": "/card*" }, { "/": "/messages*" }, { "/": "/events*" }] }] : [] },
      appclips: { apps: clip ? [clip] : [] },
    });
  });

  // ---------- Membership card ----------

  const cardForm = (error = "") =>
    page(
      "Membership card",
      `${header("Add your card to Apple Wallet")}<main>
      <div class="card">
        <p>Enter your member number and last name exactly as the Council has them. Members whose dues are current get their Council card${" "}
        and, for Sir Knights of the 4th Degree, their Assembly card too.</p>
        ${error ? `<p class="bad">${error}</p>` : ""}
        <form method="post" action="/card">
          <label for="n">Member number</label><input id="n" name="memberNumber" inputmode="numeric" autocomplete="off" required>
          <label for="l">Last name</label><input id="l" name="lastName" autocomplete="family-name" required>
          <button type="submit">Get my card</button>
        </form>
      </div>
      <p class="muted">Not a member yet? <a href="/join">Tap to Join</a>.</p></main>`,
    );

  web.get("/card", (c) => c.html(cardForm()));

  web.post("/card", async (c) => {
    if (!limit(clientIp((n) => c.req.header(n)))) return c.html(cardForm("Too many tries. Please wait 15 minutes."), 429);
    if (!walletConfigured()) return c.html(cardForm("Wallet cards aren't set up yet. Please check back soon."), 503);
    const form = await c.req.parseBody();
    const out = await verifyMember(db, String(form.memberNumber ?? ""), String(form.lastName ?? ""));
    if (!out.ok) {
      const msg =
        out.reason === "dues_unpaid" && out.member
          ? `${esc(duesMessage(out.member))} <a href="${esc(config.links.dues)}">Pay dues online</a>.`
          : "We couldn't match that member number and last name to the Council roster.";
      return c.html(cardForm(msg), out.reason === "dues_unpaid" ? 402 : 404);
    }
    const file = await passesForMember(db, out.member, passKindsFor(out.member));
    return c.body(file.body as unknown as ArrayBuffer, 200, {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.filename}"`,
      "cache-control": "no-store",
    });
  });

  // ---------- Verification (QR on the card) ----------

  web.get("/v/:serial", async (c) => {
    const row = await getPassRow(db, c.req.param("serial"));
    const m = row && (await getMember(db, row.member_number));
    if (!row || !m) return c.html(page("Card not found", `${header("Card not found")}<main><div class="card"><p class="bad">This card isn't one we issued.</p></div></main>`), 404);
    const good = duesCurrent(m);
    const until = new Intl.DateTimeFormat("en-US", { timeZone: config.council.timeZone, dateStyle: "long" }).format(cardValidUntil(m));
    return c.html(
      page(
        "Card check",
        `${header("Membership check")}<main><div class="card">
        <h2 class="${good ? "ok" : "bad"}">${good ? "✓ In good standing" : "✗ Not current"}</h2>
        <p><strong>${esc(displayName(m))}</strong><br>${row.kind === "assembly" ? `Assembly ${esc(m.assemblyNumber)} · 4th Degree` : `Council ${esc(m.councilNumber)}`}</p>
        <p class="muted">${good ? `Dues paid to ${esc(until)}.` : m.active ? "Dues are not recorded for the current year." : "No longer on the Council roster."}</p>
        </div></main>`,
        '<meta name="robots" content="noindex">',
      ),
    );
  });

  // ---------- Tap to Join ----------

  const joinPage = (msg = "", ok = false) =>
    page(
      "Join the Knights",
      `${header("Join the Cathedral Knights")}<main>
      ${ok ? `<div class="card"><h2 class="ok">Welcome!</h2><p>${msg}</p></div>` : `
      <div class="card"><p>Catholic men 18 and older: join a brotherhood built on charity, unity, fraternity and patriotism at
      ${esc(config.council.parish)}. Leave your details and a Brother Knight will reach out.</p>
      ${msg ? `<p class="bad">${msg}</p>` : ""}
      <form method="post" action="/join">
        <div class="row"><div><label for="f">First name</label><input id="f" name="firstName" autocomplete="given-name" required></div>
        <div style="flex:.3"><label for="mi">M.I.</label><input id="mi" name="middleInitial" maxlength="1"></div></div>
        <label for="ln">Last name</label><input id="ln" name="lastName" autocomplete="family-name" required>
        <label for="e">Email</label><input id="e" name="email" type="email" autocomplete="email" required>
        <label for="p">Mobile phone</label><input id="p" name="phone" type="tel" autocomplete="tel" required>
        <label for="pa">Parish</label><input id="pa" name="parish" placeholder="${esc(config.council.parish)}">
        <label><input type="checkbox" name="transferring" value="1" style="width:auto"> I'm already a Knight and want to transfer</label>
        <label for="cm">Anything else?</label><textarea id="cm" name="comments" rows="3"></textarea>
        <input type="hidden" name="source" value="${esc(String("web"))}">
        <button type="submit">Tap to Join</button>
      </form></div>`}
      </main>`,
      clipBanner(),
    );

  web.get("/join", (c) => c.html(joinPage()));

  web.post("/join", async (c) => {
    const form = await c.req.parseBody();
    const parsed = JoinSchema.safeParse({
      ...form,
      transferring: form.transferring === "1",
      source: ["web", "nfc", "qr"].includes(String(form.source)) ? form.source : "web",
    });
    if (!parsed.success) return c.html(joinPage("Please fill in your name, email and phone."), 400);
    await recordJoin(db, parsed.data);
    return c.html(joinPage(`Thanks, ${esc(parsed.data.firstName)}! A Brother Knight from Council ${esc(config.council.number)} will contact you soon.`, true));
  });

  return web;
}
