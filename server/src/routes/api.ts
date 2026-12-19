import { Hono } from "hono";
import { z } from "zod";
import { zipSync } from "fflate";
import { config, walletConfigured } from "../config.js";
import { type DB, now } from "../db.js";
import { expandCalendar, mergeCalendars, parishEventsUrl, websiteEventUrl, type CalendarEvent } from "../feeds/calendar.js";
import { parseNews, parseNewsEntries } from "../feeds/news.js";
import { awardsFromEntry, buildSlides, latestAwards, pagePictures, saveAwards } from "../feeds/display.js";
import { JoinSchema, recordJoin } from "../join.js";
import type { FetchFn } from "../util/google-auth.js";
import { GoogleWalletError, googleSaveUrl, googleWalletConfigured } from "../passes/google.js";
import { ensurePassRow, passKindsFor, renderPass, verificationUrl, type PassKind } from "../passes/membership.js";
import {
  cardValidUntil, createSession, currentDuesYear, deleteSession, displayName, duesCurrent, memberForSession, officerTitles, verifyMember, type Member,
} from "../roster.js";
import { rateLimiter } from "../util/cache.js";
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
    passes: passKindsFor(m),
    /** What the Android app's card shows as a QR code: the same check page as the QR code on the Wallet card. */
    verifyUrl: verifyUrl ?? null,
  };
}

/** The council card's check page, when cards carry a QR code. */
async function memberVerifyUrl(db: DB, m: Member): Promise<string | undefined> {
  if (!config.wallet.includeVerificationBarcode) return undefined;
  return verificationUrl((await ensurePassRow(db, m.memberNumber, "council")).serial);
}

export function duesMessage(m: Member): string {
  const year = currentDuesYear();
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

export function apiRoutes({ db, fetchText, googleFetch }: Deps) {
  const api = new Hono();
  const signInLimit = rateLimiter(10, 15 * 60);
  const joinLimit = rateLimiter(5, 60 * 60);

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
    try {
      const ics = await fetchText(config.feeds.calendar);
      // Each council event opens its page on the website (/events/{slug}), not the calendar index.
      const council = expandCalendar(ics, { from, to, defaultTimeZone: config.council.timeZone, eventUrl: websiteEventUrl(config.council.website) });
      const events = mergeCalendars(council, await parish);
      c.header("cache-control", "public, max-age=300");
      return c.json({ generatedAt: new Date().toISOString(), timeZone: config.council.timeZone, events });
    } catch (e) {
      console.error("calendar feed failed", e);
      return c.json({ error: "calendar_unavailable" }, 502);
    }
  });

  api.get("/news", async (c) => {
    try {
      const xml = await fetchText(config.feeds.news);
      c.header("cache-control", "public, max-age=300");
      return c.json({ items: parseNews(xml, config.council.website) });
    } catch (e) {
      console.error("news feed failed", e);
      return c.json({ error: "news_unavailable" }, 502);
    }
  });

  // The Apple TV display's loop, built from the council's calendar and news posts on the website. Either feed can be
  // down: the award winners already saved and whatever the other feed gives still come through.
  api.get("/display", async (c) => {
    const tz = config.council.timeZone;
    const from = new Date(Date.now() - 2 * 3_600_000);
    const to = new Date(Date.now() + 45 * 86_400_000);
    const [ics, xml] = await Promise.all([
      fetchText(config.feeds.calendar).catch((e) => {
        console.error("display: calendar feed failed", e);
        return null;
      }),
      fetchText(config.feeds.news).catch((e) => {
        console.error("display: news feed failed", e);
        return null;
      }),
    ]);
    const events = ics ? expandCalendar(ics, { from, to, defaultTimeZone: tz, eventUrl: websiteEventUrl(config.council.website), includeRepeat: true }) : [];
    if (xml) await saveAwards(db, parseNewsEntries(xml, config.council.website).flatMap(awardsFromEntry));
    const awards = await latestAwards(db);
    // Pictures from the website's pages: newer posts only carry a small copy in the feed, and events carry none.
    const pages = [
      ...awards.filter((a) => !a.textImageUrl).map((a) => a.link),
      ...events.filter((e) => !e.recurring && e.category !== "meeting").slice(0, 6).map((e) => e.url ?? ""),
    ];
    const pictures = await pagePictures(db, pages, fetchText);
    const slides = buildSlides(events, awards, pictures, {
      timeZone: tz,
      councilName: config.council.name,
      councilNumber: config.council.number,
      joinUrl: config.display.joinSlide ? `${config.publicUrl}/join` : null,
    });
    if (!ics && !xml && !slides.length) return c.json({ error: "display_unavailable" }, 502);
    c.header("cache-control", "public, max-age=300");
    return c.json({
      generatedAt: new Date().toISOString(),
      timeZone: tz,
      council: { name: config.council.name, number: config.council.number, website: config.council.website },
      slideSeconds: config.display.slideSeconds,
      refreshSeconds: config.display.refreshSeconds,
      slides,
    });
  });

  api.get("/messages", async (c) => {
    const rows = await db.all("SELECT id, title, body, link, author, created_at FROM messages ORDER BY created_at DESC LIMIT 100");
    return c.json({
      messages: rows.map((r) => ({ id: Number(r.id), title: r.title, body: r.body, link: r.link ?? null, author: r.author ?? null, postedAt: new Date(Number(r.created_at) * 1000).toISOString() })),
    });
  });

  // ---- Members ----

  api.post("/members/verify", async (c) => {
    if (!signInLimit(clientIp((n) => c.req.header(n)))) return c.json({ error: "rate_limited", message: "Too many tries. Please wait 15 minutes." }, 429);
    const parsed = z.object({ memberNumber: z.string().min(5).max(12), lastName: z.string().min(1).max(60) }).safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "invalid", message: "Enter your member number and last name." }, 400);
    const out = await verifyMember(db, parsed.data.memberNumber, parsed.data.lastName);
    if (!out.ok) {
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
    return c.json({ member: memberJson(m, await memberVerifyUrl(db, m)), duesMessage: duesCurrent(m) ? null : duesMessage(m) });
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

  api.post("/devices", async (c) => {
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

  // ---- Tap to Join ----

  api.post("/join", async (c) => {
    if (!joinLimit(clientIp((n) => c.req.header(n)))) return c.json({ error: "rate_limited" }, 429);
    const parsed = JoinSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "invalid", issues: parsed.error.issues.map((i) => i.path.join(".")) }, 400);
    const id = await recordJoin(db, parsed.data);
    return c.json({ id, message: `Thanks, ${parsed.data.firstName}! A Brother Knight from Council ${config.council.number} will reach out soon.` }, 201);
  });

  return api;
}
