import { Hono } from "hono";
import { config, walletConfigured } from "../config.js";
import type { DB } from "../db.js";
import { GoogleWalletError, googleSaveUrl, googleWalletConfigured } from "../passes/google.js";
import type { FetchFn } from "../util/google-auth.js";
import { duesBeingRecorded, getPassRow, passKindsFor } from "../passes/membership.js";
import { cardValidUntil, displayName, duesCurrent, getMember, graceDays, verifyMember } from "../roster.js";
import { esc, page } from "../util/html.js";
import { duesMessage, logCardSignInFailure, memberFailureLimit, memberNumberLimit, memberSignInLimit, passesForMember, SIGN_IN_PAUSED } from "./api.js";

const header = (title: string) =>
  `<header><small>Knights of Columbus · Council ${esc(config.council.number)}</small><h1>${esc(title)}</h1></header>`;

/** Smart App Banner: shows the App Clip card in Safari when the clip is published. */
const clipBanner = () => {
  const parts = [config.app.clipBundleId && `app-clip-bundle-id=${config.app.clipBundleId}`, config.app.appStoreId && `app-id=${config.app.appStoreId}`].filter(Boolean);
  return parts.length ? `<meta name="apple-itunes-app" content="${esc(parts.join(", "))}">` : "";
};

/**
 * Browser fallbacks so nothing depends on having the app:
 *  /card  – member number + last name → Wallet pass(es) straight from Safari, or Google Wallet on Android
 *  /join  – Tap to Join target for NFC tags / QR codes (opens the App Clip on iPhone)
 *  /v/:id – what an officer sees when scanning the QR on a card
 */
export function webRoutes(db: DB, googleFetch?: FetchFn) {
  const web = new Hono();
  const limit = memberSignInLimit(db);
  const numberLimit = memberNumberLimit(db);
  const failureLimit = memberFailureLimit(db);

  web.get("/", (c) => c.redirect(config.council.website));

  // ---------- Privacy policy and support (linked from the App Store and the app) ----------

  web.get("/privacy", (c) => {
    const contact = esc(config.links.contact);
    return c.html(page("Privacy Policy", `${header("Privacy Policy")}<main><div class="card">
      <p class="muted">Cathedral Knights app · Knights of Columbus Council ${esc(config.council.number)} · Updated December 2026</p>
      <p>The Cathedral Knights app is run by Knights of Columbus Council ${esc(config.council.number)} at ${esc(config.council.parish)}
      for its members, their families and men interested in joining. It has no ads, no analytics and no tracking. The iPhone app uses
      no third-party SDKs; the Android app uses Google's Firebase Cloud Messaging library only to receive the Council's notifications.
      The Council's own server, hosted on Cloudflare in the Council's account, provides the calendar, news, messages and membership cards.</p>
      <h2>What we collect</h2>
      <p><strong>Calendar and news</strong> come from the Council's and parish's public websites. Reading them, and the officers'
      messages, sends us nothing about you, apart from your session code when you're signed in (see Messages). For the News tab, our server keeps a copy of the Council's website news posts (title, date,
      link, picture and opening words) for a year. So the Apple TV display can keep showing them, our server keeps a copy of the Knight and
      Family of the Month and of the Year announcements from the Council's website news (who was chosen and a link to their photo there). It also keeps the pictures officers upload for the display (a QR code, a logo and picture slides) and, for each Apple TV an officer pairs with the display, the name the officer gives it, which officer paired it and when, and when it last asked for slides, until it's unpaired.</p>
      <p><strong>Messages.</strong> Which officers' messages you've read is kept on your device, for the dots and the count on the
      Messages tab. When you open a message, the app tells us, with a random code made once on your device that isn't your member number
      or tied to you, so officers can see how many phones opened it, never who. We keep only a scrambled form of that code, until the
      message is deleted. Officers can send a message to some members only, like officers or 4th degree members: when you're signed in,
      the app asks for messages with your session code, so we can include the ones meant for you. We don't keep a record of which
      messages you were shown.</p>
      <p><strong>Signing in.</strong> You sign in with your member number and last name. We check them against the Council's own
      membership roster, which officers maintain and which holds each member's name, member number, degree, council and assembly
      numbers, and when dues are paid through. The app doesn't collect the roster. Signing in creates a random session code, kept on
      your phone and, with your member number, on our server until you sign out. When a sign-in doesn't match the roster, we keep the
      time, the internet (IP) address and the kind of device or browser it came from, and your name if the member number was yours, for
      90 days, so the Council can spot someone guessing member numbers. We don't keep the member number or last name that was typed.</p>
      <p><strong>Apple Wallet.</strong> When you add your card to Wallet, Wallet registers your device with our server so your card can
      update itself (for example when dues are recorded). We store the device and push identifiers Wallet provides for that purpose.</p>
      <p><strong>Google Wallet.</strong> On Android, your card is added to Google Wallet. Google keeps the card's details (your name,
      member number, council and assembly numbers and when dues are paid through) in your Google account, and our server sends Google
      the new details when they change. We store only that the card was issued.</p>
      <p><strong>Notifications.</strong> Event reminders are scheduled on your phone and are not sent to us. If you allow notifications,
      we store your device's push token, with your member number when you're signed in, so officers' messages reach you. On Android,
      that token comes from Google's Firebase Cloud Messaging, which delivers the messages.</p>
      <p><strong>Tap to Join.</strong> Tap to Join, in the app and in the App Clip, opens the registration forms on the Council's
      website (cathedralknights.church). What you enter there goes to the Council through that website, not through this app or
      our server.</p>
      <p><strong>Catholic Resources.</strong> The Resources tab shows the Catholic Resources page of the Council's website
      (cathedralknights.church/resources). That page includes videos, radio and news from other sites, such as YouTube, which see your
      device's internet address as any website does. The app sends them nothing about you, and keeps none of their cookies or site data
      after it quits. Links to other sites open in Safari.</p>
      <p><strong>Officers tab.</strong> Members the roster marks as Council officers see an Officers tab in the app, which opens
      the officers' dashboard on our server. Signing in there needs the officer's own dashboard account, with its password and passkey
      or code; signing in to the app doesn't open it. Like a browser, the app keeps the dashboard's sign-in on the device until the
      dashboard signs the officer out after being left idle. For the Council's security, the dashboard keeps a 90-day record of each
      officer's sign-ins and failed tries, account changes and roster downloads, with the internet address and device they came from,
      which only its admins can see.</p>
      <h2>What we don't do</h2>
      <p>No advertising, no tracking across apps or websites, no analytics, and we never sell or rent your information.</p>
      <h2>Who sees it and where it's kept</h2>
      <p>Only Council officers, for Council business. It's stored with our hosting provider (Cloudflare) and passed to Apple, or to
      Google for Android phones, only as needed to deliver Wallet card updates and notifications. Nothing is shared with anyone else, and the developer doesn't use it.</p>
      <h2>Keeping and removing information</h2>
      <p>Roster information is kept while you're a member. Signing out removes your session from your phone and our server. Removing a
      card from Wallet removes that device's registration for it, and a push token is removed once Apple or Google reports it's no longer
      in use. You can turn off notifications at any time in your phone's settings. To have your notification registration or anything else corrected or
      removed, <a href="${contact}">contact the Council</a> or speak with the Financial Secretary.</p>
      <h2>Children</h2>
      <p>The app is meant for adults. Membership and joining are for Catholic men 18 and older, and we don't knowingly collect information
      from children.</p>
      <h2>Changes and questions</h2>
      <p>If this policy changes, we'll update this page and the app's privacy policy together. Questions:
      <a href="${contact}">contact the Council</a>.</p>
      </div></main>`));
  });

  web.get("/support", (c) => {
    const links = config.links;
    return c.html(page("Support", `${header("App Support")}<main><div class="card">
      <h2>Getting your membership card</h2>
      <p>Open the <strong>Card</strong> tab and enter your member number and last name. Your member number is on the membership card the
      Council emails you each year as a PDF. Members whose dues are current can add their Council card (and, for 4th degree, the Assembly
      card) to Apple Wallet. When your dues are recorded, the card in Wallet updates itself.</p>
      <h2>"We couldn't match that member number"</h2>
      <p>Check the number on your PDF card and the spelling of your last name. If it still doesn't work, the Financial Secretary can check
      the roster for you.</p>
      <h2>"Dues not current"</h2>
      <p>Your card can be added once this year's dues are recorded. <a href="${esc(links.dues)}">Pay dues online</a>.</p>
      <h2>Notifications</h2>
      <p>Council messages and event reminders need notifications turned on: Settings › Notifications › Cathedral Knights. Choose which
      events remind you in the app under Calendar › Reminders.</p>
      <h2>Still need help?</h2>
      <p><a class="btn" href="${esc(links.contact)}">Contact the Council</a></p>
      <p class="muted"><a href="/privacy">Privacy Policy</a></p>
      </div></main>`));
  });

  web.get("/.well-known/apple-app-site-association", (c) => {
    const team = config.wallet.teamIdentifier;
    const app = team && config.app.bundleId ? `${team}.${config.app.bundleId}` : undefined;
    const clip = team && config.app.clipBundleId ? `${team}.${config.app.clipBundleId}` : undefined;
    return c.json({
      applinks: { details: app ? [{ appIDs: [app], components: [{ "/": "/card*" }, { "/": "/messages*" }, { "/": "/events*" }] }] : [] },
      appclips: { apps: clip ? [clip] : [] },
      // Lets officers use their dashboard passkey in the app's Officers tab.
      webcredentials: { apps: app ? [app] : [] },
    });
  });

  /**
   * Lets the Android app open /card, /messages, /events and /dues links itself, and use this website's passkeys and
   * saved passwords in its Officers tab.
   */
  web.get("/.well-known/assetlinks.json", (c) => {
    const { packageName, certFingerprints } = config.android;
    return c.json(
      certFingerprints.length
        ? [{
            relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
            target: { namespace: "android_app", package_name: packageName, sha256_cert_fingerprints: certFingerprints },
          }]
        : [],
    );
  });

  // ---------- Membership card ----------

  const cardForm = (error = "") =>
    page(
      "Membership card",
      `${header("Add your card to Wallet")}<main>
      <div class="card">
        <p>Enter your member number and last name exactly as the Council has them. Members whose dues are current get their Council card${" "}
        and, for Sir Knights of the 4th Degree, their Assembly card too: in Apple Wallet on an iPhone, or Google Wallet on an Android phone.</p>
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
    const h = (n: string) => c.req.header(n);
    if (!(await limit(h, "website"))) return c.html(cardForm("Too many tries. Please wait 15 minutes."), 429);
    // Android phones get Google Wallet cards; everything else gets the Apple Wallet file.
    const android = /android/i.test(c.req.header("user-agent") ?? "");
    if (!(android ? googleWalletConfigured() : walletConfigured())) return c.html(cardForm("Wallet cards aren't set up yet. Please check back soon."), 503);
    const form = await c.req.parseBody();
    if (!(await numberLimit(String(form.memberNumber ?? ""), h, "website"))) return c.html(cardForm("Too many tries. Please wait 15 minutes."), 429);
    if (await failureLimit.paused()) return c.html(cardForm(SIGN_IN_PAUSED), 429);
    const out = await verifyMember(db, String(form.memberNumber ?? ""), String(form.lastName ?? ""));
    if (!out.ok) {
      await logCardSignInFailure(db, h, out, "website");
      await failureLimit.record(h, out, "website");
      const msg =
        out.reason === "dues_unpaid" && out.member
          ? `${esc(duesMessage(out.member))} <a href="${esc(config.links.dues)}">Pay dues online</a>.${graceDays() > 0 ? " Just paid? Sign in to the Cathedral Knights app and tap I just paid my dues to use your card while your payment is recorded." : ""}`
          : "We couldn't match that member number and last name to the Council roster.";
      return c.html(cardForm(msg), out.reason === "dues_unpaid" ? 402 : 404);
    }
    if (android) {
      try {
        return c.redirect(await googleSaveUrl(db, out.member, passKindsFor(out.member), googleFetch), 303);
      } catch (e) {
        if (e instanceof GoogleWalletError) return c.html(cardForm(`${esc(e.message)}. Please tell a council officer.`), 502);
        throw e;
      }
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
        <h2 class="${good ? "ok" : "bad"}">${m.guest ? (good ? "✓ Active" : "✗ Not active") : good ? "✓ In good standing" : "✗ Not current"}</h2>
        <p><strong>${esc(displayName(m))}</strong><br>${row.kind === "assembly" ? `Assembly ${esc(m.assemblyNumber)} · 4th Degree` : `Council ${esc(m.councilNumber)}`}</p>
        ${m.guest ? "" : `<p class="muted">${good && duesBeingRecorded(m) ? `Dues payment being recorded. Card good until ${esc(until)}.` : good ? `Dues paid to ${esc(until)}.` : m.active ? "Dues are not recorded for the current year." : "No longer on the Council roster."}</p>`}
        </div></main>`,
        '<meta name="robots" content="noindex">',
      ),
    );
  });

  // ---------- Tap to Join ----------

  // Tap to Join: sends men to the council website's own registration forms.
  const joinPage = () =>
    page(
      "Join the Knights",
      `${header("Join the Cathedral Knights")}<main>
      <div class="card"><p>Catholic men 18 and older: join a brotherhood built on charity, unity, fraternity and patriotism at
      ${esc(config.council.parish)}.</p>
      <a class="btn" style="display:block;text-align:center" href="${esc(config.links.joinNew)}">I'm new to the Knights</a>
      <a class="btn secondary" style="display:block;text-align:center" href="${esc(config.links.joinTransfer)}">I'm already a Knight and want to transfer</a>
      <p class="muted" style="margin-top:16px">Both open the registration form on cathedralknights.church.</p></div>
      </main>`,
      clipBanner(),
    );

  web.get("/join", (c) => c.html(joinPage()));

  return web;
}
