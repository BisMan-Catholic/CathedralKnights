import { Hono } from "hono";
import { z } from "zod";
import { zipSync } from "fflate";
import { config, walletConfigured } from "../config.js";
import { type DB, now } from "../db.js";
import { expandCalendar, listedEvents, listedEventUrl, mergeCalendars, parishEventsUrl, type CalendarEvent } from "../feeds/calendar.js";
import { archivedNews, refreshNews, type NewsItem } from "../feeds/news.js";
import { liveMessages, messageJson, recordRead } from "../messages.js";
import { eventsPageUrl, loadDisplay } from "../feeds/display-feed.js";
import { getLibraryPicture, libraryUrl, listLibrary } from "../display-uploads.js";
import { deviceForToken, pairingStatus, startPairing } from "../display-devices.js";
import type { FetchFn } from "../util/google-auth.js";
import { GoogleWalletError, googleSaveUrl, googleWalletConfigured } from "../passes/google.js";
import { ensurePassRow, passKindsFor, renderPass, verificationUrl, type PassKind } from "../passes/membership.js";
import {
  canClaimDuesPaid, cardValidUntil, claimDuesPaid, createSession, currentDuesYear, deleteSession, displayName, duesCurrent, graceDays, memberForSession,
  getMember, officerTitles, assemblyOfficerTitles, openDuesClaim, verifyMember, type Member, type VerifyOutcome,
} from "../roster.js";
import { refreshCards } from "../cards.js";
import { zoneFormatter } from "../util/time.js";
import { sharedFailures, sharedGate, sharedLimiter } from "../rate-limits.js";
import { recordActivity } from "../activity.js";
import type { ApnsTransport } from "../push/apns.js";

export interface Deps {
  db: DB;
  apns: ApnsTransport;
  fetchText: (url: string) => Promise<string>;
  /** How the server reaches Google Wallet (tests pass a fake). */
  googleFetch?: FetchFn;
}

export const clientIp = (h: (n: string) => string | undefined) =>
  h("cf-connecting-ip") ?? h("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";

type Headers = (n: string) => string | undefined;
type CardSignInVia = "app" | "website";

/**
 * Tries at member sign-in (the app and the web card form share it), per address. The first try refused in a window goes
 * in the activity log.
 */
export const memberSignInLimit = (db: DB) => {
  const gate = sharedGate(db, "member-sign-in", 10, 15 * 60);
  return async (h: Headers, via: CardSignInVia) => {
    const g = await gate(clientIp(h));
    if (g === "blocked") await recordActivity(db, h, { kind: "card-sign-in-blocked", detail: `Too many tries from this address, ${viaText(via)}; blocked for up to 15 minutes` });
    return g === "ok";
  };
};
/**
 * Tries at one member number from any address, so guessing a member's last name from many addresses still stops. The
 * first try refused names the member in the activity log, if the number is his.
 */
export const memberNumberLimit = (db: DB) => {
  const gate = sharedGate(db, "member-number", 10, 15 * 60);
  return async (memberNumber: string, h: Headers, via: CardSignInVia) => {
    const number = memberNumber.replace(/\D/g, "");
    const g = await gate(number);
    if (g === "blocked") {
      const m = number ? await getMember(db, number) : undefined;
      await recordActivity(db, h, { kind: "card-sign-in-blocked", name: m ? displayName(m) : "", detail: `Too many tries at ${m ? "his" : "one"} member number, ${viaText(via)}; blocked for up to 15 minutes` });
    }
    return g === "ok";
  };
};
const viaText = (via: CardSignInVia) => (via === "app" ? "in the app" : "on the website");

/** What a member is told while member sign-in is paused (memberFailureLimit). */
export const SIGN_IN_PAUSED = "Too many people got their member number or last name wrong in the last hour, so sign-in is paused. Please try again in an hour.";

/**
 * Failed member sign-ins across the whole council, from any address: the limits per address and per member number
 * don't stop someone who uses many addresses to try lots of member numbers with common last names. Members rarely get
 * it wrong, so after 60 failures in an hour, sign-in waits until the hour ends; members already signed in aren't
 * affected. A member who's behind on dues isn't a failure. The pause goes in the activity log once.
 */
export const memberFailureLimit = (db: DB) => {
  const failures = sharedFailures(db, "member-sign-in-failures", 60, 60 * 60);
  return {
    paused: () => failures.full("council"),
    async record(h: Headers, out: VerifyOutcome, via: CardSignInVia) {
      if (out.ok || out.reason === "dues_unpaid") return;
      if ((await failures.failed("council")) === "blocked") {
        await recordActivity(db, h, { kind: "card-sign-in-blocked", detail: `60 failed member sign-ins in an hour, from any address (the last ${viaText(via)}); sign-in paused until the hour ends` });
      }
    },
  };
};

/** Puts a failed card sign-in in the activity log. A member who's behind on dues isn't a failure: he's told why. */
export async function logCardSignInFailure(db: DB, h: Headers, out: VerifyOutcome, via: CardSignInVia) {
  if (out.ok || out.reason === "dues_unpaid") return;
  const detail = out.reason === "inactive" ? "Inactive member" : out.numberHolder ? "Wrong last name for his member number" : "No member has that number";
  await recordActivity(db, h, { kind: "card-sign-in-failed", name: out.numberHolder ?? "", detail: `${detail}, ${viaText(via)}` });
}

export function memberJson(m: Member, verifyUrl?: string) {
  return {
    memberNumber: m.memberNumber,
    name: displayName(m),
    firstName: m.firstName,
    lastName: m.lastName,
    degree: m.degree,
    councilNumber: m.councilNumber,
    assemblyNumber: m.assemblyNumber || null,
    duesPaidThrough: m.duesPaidThrough,
    validUntil: cardValidUntil(m).toISOString(),
    duesCurrent: duesCurrent(m),
    recurringDues: m.recurringDues,
    /** A Knight of another council carried as a guest: his card goes by his status alone, not this council's dues. */
    guest: m.guest,
    /** A council officer: the app shows him the Officers tab, which opens the dashboard. Signing in there still needs his officer account. */
    officer: m.officer && !m.guest,
    officerTitle: officerTitles(m).join(", ") || null,
    /** Every office he holds, highest first. */
    officerTitles: officerTitles(m),
    /** His Fourth Degree assembly offices, highest first, for the Assembly card only. Empty unless he's a Sir Knight. */
    assemblyOfficerTitles: assemblyOfficerTitles(m),
    passes: passKindsFor(m),
    /** What the Android app's card shows as a QR code: the same check page as the QR code on the Wallet card. */
    verifyUrl: verifyUrl ?? null,
    /** His dues and assessments balance in dollars, when he owes one (the dashboard's Balance column). */
    duesBalance: !m.guest && (m.duesAssessmentBalance ?? 0) > 0 ? m.duesAssessmentBalance : null,
    /** His tap of "I just paid my dues", while his dues still aren't recorded: the card is good until validUntil. */
    duesClaim: openDuesClaim(m) && !m.guest
      ? { claimedAt: new Date(openDuesClaim(m)!.claimedAt * 1000).toISOString(), validUntil: new Date(openDuesClaim(m)!.until * 1000).toISOString() }
      : null,
    /** Behind on dues, so the app holds his card back and offers "I just paid my dues" (once for each year he owes). */
    canClaimDuesPaid: canClaimDuesPaid(m),
    /** The dashboard's grace period in days: how long a card from "I just paid my dues" stays good. */
    graceDays: graceDays(),
  };
}

/** The council card's check page, when cards carry a QR code. */
async function memberVerifyUrl(db: DB, m: Member): Promise<string | undefined> {
  if (!config.wallet.includeVerificationBarcode) return undefined;
  return verificationUrl((await ensurePassRow(db, m.memberNumber, "council")).serial);
}

const longDay = (d: Date) => zoneFormatter(config.council.timeZone, { dateStyle: "long" }).format(d);

export function duesMessage(m: Member): string {
  const year = currentDuesYear();
  const claim = openDuesClaim(m);
  if (claim && !duesCurrent(m)) {
    return `You told us you paid your dues on ${longDay(new Date(claim.claimedAt * 1000))}, and the grace period for your card ended on ${longDay(new Date(claim.until * 1000))}. Your card will be good again once the Financial Secretary records your payment.`;
  }
  return `Our records show your dues paid through ${m.duesPaidThrough}. Once your ${year} dues are recorded, your card will be good through December 31, ${year}.`;
}

/** Builds a signed .pkpasses bundle (several passes at once) or a single .pkpass. */
export async function passesForMember(db: DB, m: Member, kinds: PassKind[]): Promise<{ body: Uint8Array; contentType: string; filename: string }> {
  const built: { kind: PassKind; bytes: Uint8Array }[] = [];
  for (const k of kinds) {
    const row = await ensurePassRow(db, m.memberNumber, k);
    built.push({ kind: k, bytes: (await renderPass(db, row.serial))!.bytes });
  }
  if (built.length === 1) {
    return { body: built[0].bytes, contentType: "application/vnd.apple.pkpass", filename: `KofC-${built[0].kind}.pkpass` };
  }
  const bundle: Record<string, Uint8Array> = {};
  for (const b of built) bundle[`KofC-${b.kind}.pkpass`] = b.bytes;
  return { body: zipSync(bundle, { level: 0 }), contentType: "application/vnd.apple.pkpasses", filename: "KofC-cards.pkpasses" };
}

export function apiRoutes({ db, apns, fetchText, googleFetch }: Deps) {
  const api = new Hono();
  // Kept in the database, so every copy of the server counts the same tries (memory is per copy on Cloudflare).
  const signInLimit = memberSignInLimit(db);
  const numberLimit = memberNumberLimit(db);
  const failureLimit = memberFailureLimit(db);

  api.get("/config", (c) =>
    c.json({
      council: config.council,
      links: { ...config.links, website: config.council.website, calendarSubscribe: config.feeds.calendar.replace(/^https?:/, "webcal:"), join: `${config.publicUrl}/join`, privacy: `${config.publicUrl}/privacy`, support: `${config.publicUrl}/support` },
      walletEnabled: walletConfigured(),
      googleWalletEnabled: googleWalletConfigured(),
      currentDuesYear: currentDuesYear(),
    }),
  );

  api.get("/events", async (c) => {
    const days = Math.min(Math.max(Number(c.req.query("days") ?? 120), 1), 400);
    const from = new Date(Date.now() - 6 * 3_600_000); // keep today's in-progress events
    const to = new Date(Date.now() + days * 86_400_000);
    const parishUrl = config.feeds.parishCalendar === "off" ? undefined : config.feeds.parishCalendar;
    // The parish calendar is extra: if it can't be read, the council's events still come through.
    const parish: Promise<CalendarEvent[]> = parishUrl
      ? fetchText(parishUrl)
          .then((ics) => expandCalendar(ics, { from, to, defaultTimeZone: config.council.timeZone, eventUrl: parishEventsUrl(parishUrl), source: "parish" }))
          .catch((e) => {
            console.error("parish calendar feed failed", e);
            return [];
          })
      : Promise.resolve([]);
    // Each council event opens its page on the website, as the events page links it, not the calendar index.
    const listing = fetchText(eventsPageUrl())
      .then((html) => listedEvents(html, config.council.website))
      .catch((e) => {
        console.error("events page failed", e);
        return new Map();
      });
    try {
      const ics = await fetchText(config.feeds.calendar);
      const council = expandCalendar(ics, { from, to, defaultTimeZone: config.council.timeZone, eventUrl: listedEventUrl(await listing, config.council.website) });
      const events = mergeCalendars(council, await parish);
      c.header("cache-control", "public, max-age=300");
      return c.json({ generatedAt: new Date().toISOString(), timeZone: config.council.timeZone, events });
    } catch (e) {
      console.error("calendar feed failed", e);
      return c.json({ error: "calendar_unavailable" }, 502);
    }
  });

  // A whole year of news, from the archive the background refresh keeps (src/feeds/news.ts), so members never wait on the
  // website, which sometimes refuses the server. Only before the archive has anything does this read the website itself.
  api.get("/news", async (c) => {
    const source = { feedUrl: config.feeds.news, website: config.council.website, timeZone: config.council.timeZone };
    let items = await archivedNews(db).catch((e) => (console.error("news archive failed", e), [] as NewsItem[]));
    if (!items.length) {
      try {
        items = await refreshNews(db, fetchText, source);
      } catch (e) {
        console.error("news unavailable", e);
        // Why is on the dashboard's Settings tab, not here.
        return c.json({ error: "news_unavailable" }, 502);
      }
    }
    c.header("cache-control", "public, max-age=300");
    return c.json({ items });
  });

  // Pairing an Apple TV (src/display-devices.ts): the TV asks for a request and shows a code that changes every 30
  // seconds, an officer types it on the Slides tab's TVs page, and the TV, asking every few seconds, collects its token.
  const pairStartLimit = sharedLimiter(db, "display-pair", 20, 15 * 60);
  api.post("/display/pair/start", async (c) => {
    if (!(await pairStartLimit(clientIp((n) => c.req.header(n))))) return c.json({ error: "rate_limited" }, 429);
    const started = await startPairing(db);
    if (!started) return c.json({ error: "busy", message: "Too many TVs are waiting to pair right now. Try again in a few minutes." }, 503);
    c.header("cache-control", "no-store");
    return c.json({ ...started, step: 30, digits: 6, serverTime: now() });
  });

  api.post("/display/pair/status", async (c) => {
    const body = z.object({ request: z.string().min(20).max(100) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);
    c.header("cache-control", "no-store");
    return c.json(await pairingStatus(db, body.data.request));
  });

  // The Apple TV display's loop, for a paired TV, built from the council's calendar and news posts on the website with
  // the Slides tab's settings. Changes on the website or the Slides tab reach the TV at its next refresh. A TV that has
  // been unpaired hears not_paired and shows a pairing code again.
  api.get("/display", async (c) => {
    const device = await deviceForToken(db, c.req.header("authorization")?.replace(/^Bearer\s+/i, ""));
    if (!device) return c.json({ error: "not_paired" }, 401);
    const feed = await loadDisplay(db, fetchText);
    if (!feed) return c.json({ error: "display_unavailable" }, 502);
    c.header("cache-control", "private, no-store");
    return c.json({ ...feed, tvName: device.name });
  });

  // Pictures in the Slides tab's library, which the display's slides show. The address carries the upload time, so it can be kept long.
  api.get("/display/pictures/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const picture = Number.isInteger(id) && id > 0 ? await getLibraryPicture(db, id) : undefined;
    if (!picture) return c.json({ error: "not_found" }, 404);
    return c.body(picture.bytes as unknown as ArrayBuffer, 200, { "content-type": picture.contentType, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" });
  });

  // Only the messages showing now: a scheduled message stays out until its active time, and an expired one is gone.
  // expiresAt lets the apps (1.6 and later) drop a message from their saved copy when it expires while offline.
  // A message for some members (its audience) shows only to a signed-in member in it: the apps send his session.
  api.get("/messages", async (c) => {
    c.header("cache-control", "no-store");
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
    const member = token ? await memberForSession(db, token) : undefined;
    const messages = await liveMessages(db, undefined, undefined, member?.memberNumber);
    const pictures = messages.some((m) => m.pictureId != null)
      ? new Map((await listLibrary(db)).map((p) => [p.id, libraryUrl(config.publicUrl, p)]))
      : new Map<number, string>();
    return c.json({ messages: messages.map((m) => messageJson(m, m.pictureId == null ? null : pictures.get(m.pictureId) ?? null)) });
  });

  // An app opened a message: the dashboard shows officers how many phones did. reader is a random ID the app makes
  // once per install, never a member number, so the count can't say who.
  const readLimit = sharedLimiter(db, "message-read", 120, 3600);
  api.post("/messages/:id/read", async (c) => {
    const id = Number(c.req.param("id"));
    const parsed = z.object({ reader: z.string().regex(/^[A-Za-z0-9-]{16,64}$/) }).safeParse(await c.req.json().catch(() => ({})));
    if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return c.json({ error: "invalid" }, 400);
    if (!(await readLimit(clientIp((n) => c.req.header(n))))) return c.json({ error: "rate_limited" }, 429);
    return (await recordRead(db, id, parsed.data.reader)) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });

  // ---- Members ----

  api.post("/members/verify", async (c) => {
    const tooMany = { error: "rate_limited", message: "Too many tries. Please wait 15 minutes." };
    const h = (n: string) => c.req.header(n);
    if (!(await signInLimit(h, "app"))) return c.json(tooMany, 429);
    // allowPastDue: the app (1.5 and later) signs in a member who's behind on dues, shows him why his card is held, and
    // offers "I just paid my dues". Older apps would show his card, so they still get the dues message instead.
    const parsed = z.object({ memberNumber: z.string().min(5).max(12), lastName: z.string().min(1).max(60), allowPastDue: z.boolean().optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "invalid", message: "Enter your member number and last name." }, 400);
    if (!(await numberLimit(parsed.data.memberNumber, h, "app"))) return c.json(tooMany, 429);
    if (await failureLimit.paused()) return c.json({ error: "rate_limited", message: SIGN_IN_PAUSED }, 429);
    const out = await verifyMember(db, parsed.data.memberNumber, parsed.data.lastName);
    if (!out.ok) {
      await logCardSignInFailure(db, h, out, "app");
      await failureLimit.record(h, out, "app");
      if (out.reason === "dues_unpaid" && out.member && parsed.data.allowPastDue) {
        const m = out.member;
        return c.json({ token: await createSession(db, m.memberNumber), member: memberJson(m), duesMessage: duesMessage(m), duesUrl: config.links.dues });
      }
      if (out.reason === "dues_unpaid" && out.member) {
        return c.json({ error: "dues_unpaid", message: duesMessage(out.member), duesUrl: config.links.dues, duesPaidThrough: out.member.duesPaidThrough }, 402);
      }
      return c.json({ error: "not_found", message: "We couldn't match that member number and last name to the Council roster. Contact the Financial Secretary if you think this is wrong." }, 404);
    }
    return c.json({ token: await createSession(db, out.member.memberNumber), member: memberJson(out.member, await memberVerifyUrl(db, out.member)) });
  });

  const authed = (c: { req: { header: (n: string) => string | undefined } }) =>
    memberForSession(db, c.req.header("authorization")?.replace(/^Bearer\s+/i, ""));

  api.get("/members/me", async (c) => {
    const m = await authed(c);
    if (!m) return c.json({ error: "unauthorized" }, 401);
    // A member who's behind gets no check page: the app holds his card back until he pays or taps "I just paid my dues".
    const current = duesCurrent(m);
    return c.json({ member: memberJson(m, current ? await memberVerifyUrl(db, m) : undefined), duesMessage: current ? null : duesMessage(m) });
  });

  // "I just paid my dues": a member who's behind gets a card for the dashboard's grace period while the payment is
  // recorded, once for each year he owes. His Wallet cards pick up the new date, and the roster shows officers he tapped it.
  api.post("/members/dues-paid", async (c) => {
    const m = await authed(c);
    if (!m) return c.json({ error: "unauthorized" }, 401);
    if (duesCurrent(m)) return c.json({ error: "dues_current", message: "Your dues are current, so your card is ready." }, 409);
    if (graceDays() === 0) return c.json({ error: "no_grace_period", message: "The council doesn't give a grace period right now. Your card will be ready once the Financial Secretary records your payment." }, 409);
    if (openDuesClaim(m) || !m.active || m.guest) return c.json({ error: "already_claimed", message: duesMessage(m) }, 409);
    const claimed = await claimDuesPaid(db, m);
    if (!claimed) return c.json({ error: "already_claimed", message: duesMessage(m) }, 409);
    await refreshCards(db, apns, googleFetch, [m.memberNumber]);
    return c.json({ member: memberJson(claimed, await memberVerifyUrl(db, claimed)), duesMessage: null });
  });

  api.delete("/members/session", async (c) => {
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
    if (token) await deleteSession(db, token);
    return c.body(null, 204);
  });

  /** kind = council | assembly | all */
  api.get("/members/passes/:kind", async (c) => {
    const m = await authed(c);
    if (!m) return c.json({ error: "unauthorized" }, 401);
    if (!walletConfigured()) return c.json({ error: "wallet_not_configured" }, 503);
    if (!duesCurrent(m)) return c.json({ error: "dues_unpaid", message: duesMessage(m), duesUrl: config.links.dues }, 402);
    const available = passKindsFor(m);
    const kindParam = c.req.param("kind").replace(/\.pkpass(es)?$/, "");
    const kinds = kindParam === "all" ? available : available.filter((k) => k === kindParam);
    if (!kinds.length) return c.json({ error: "not_available" }, 404);
    const out = await passesForMember(db, m, kinds);
    return c.body(out.body as unknown as ArrayBuffer, 200, {
      "content-type": out.contentType,
      "content-disposition": `attachment; filename="${out.filename}"`,
      "cache-control": "no-store",
    });
  });

  /** An "Add to Google Wallet" link for every card the member has (Android). */
  api.get("/members/google-wallet", async (c) => {
    const m = await authed(c);
    if (!m) return c.json({ error: "unauthorized" }, 401);
    if (!googleWalletConfigured()) return c.json({ error: "wallet_not_configured" }, 503);
    if (!duesCurrent(m)) return c.json({ error: "dues_unpaid", message: duesMessage(m), duesUrl: config.links.dues }, 402);
    try {
      return c.json({ url: await googleSaveUrl(db, m, passKindsFor(m), googleFetch) }, 200, { "cache-control": "no-store" });
    } catch (e) {
      if (e instanceof GoogleWalletError) return c.json({ error: "google_wallet_error", message: e.message }, 502);
      throw e;
    }
  });

  // ---- Push registration for the app ----

  // Each install sends its token when it opens, so a few an hour from one address is normal; a church's Wi-Fi puts many
  // phones behind one address, hence the room. The limit keeps anyone from filling the table with made-up tokens.
  const deviceLimit = sharedLimiter(db, "device-register", 60, 3600);
  api.post("/devices", async (c) => {
    if (!(await deviceLimit(clientIp((n) => c.req.header(n))))) return c.json({ error: "rate_limited" }, 429);
    // iPhone/iPad: an APNs device token (hex). Android: a Firebase Cloud Messaging registration token.
    const parsed = z.discriminatedUnion("platform", [
      z.object({ platform: z.literal("ios"), token: z.string().regex(/^[0-9a-fA-F]{64,200}$/), environment: z.enum(["production", "sandbox"]).default("production") }),
      z.object({ platform: z.literal("android"), token: z.string().regex(/^[A-Za-z0-9_:-]{20,4096}$/) }),
    ]).safeParse({ platform: "ios", ...((await c.req.json().catch(() => ({}))) as Record<string, unknown>) });
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const d = parsed.data;
    const m = await authed(c);
    await db.run(`INSERT INTO app_devices (token, member_number, environment, platform, updated_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(token) DO UPDATE SET member_number = COALESCE(excluded.member_number, app_devices.member_number),
                environment = excluded.environment, platform = excluded.platform, updated_at = excluded.updated_at`,
      d.platform === "ios" ? d.token.toLowerCase() : d.token, m?.memberNumber ?? null,
      d.platform === "ios" ? d.environment : "production", d.platform, now());
    return c.body(null, 204);
  });

  return api;
}
