import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
import { createHash, createVerify, generateKeyPairSync, randomBytes } from "node:crypto";
import { SCHEMA, type DB } from "../src/db.js";
import { DatabaseSync } from "node:sqlite";
import { openSqlite as openDb } from "../src/platform/node-sqlite.js";
import { setGraceDays } from "../src/roster.js";
import { assemblyOfficerTitles, parseRoster, syncRoster, cardValidUntil, currentDuesYear, duesCurrent, getMember, memberToRow, officerTitles, withDuesRules } from "../src/roster.js";
import { keepCardsPaidAhead } from "../src/cards.js";
import { deviceAudience, eventWhen, messageLink, sendDueNotifications, sendDueReminders } from "../src/messages.js";
import { addLibraryPicture } from "../src/display-uploads.js";
import { runBackup, type BackupStore } from "../src/backup.js";
import { expandCalendar, mergeCalendars } from "../src/feeds/calendar.js";
import { newsForYear, newsStreamUrl, parseNews, parseNewsStream, refreshNewsIfDue } from "../src/feeds/news.js";
import { htmlToText } from "../src/util/html.js";
import { createApp } from "../src/app.js";
import { initConfig } from "../src/config.js";
import { tvHeaders } from "./tv.js";
import { androidOrigin, userHandle } from "../src/passkeys.js";
import { fcmTokenIsDead, resetFcmToken } from "../src/push/fcm.js";
import { NOT_A_GUEST, noPush } from "../src/push/apns.js";
import { buildPassJson } from "../src/passes/membership.js";
import { buildGoogleObject } from "../src/passes/google.js";
import { base32Encode, totpCode, totpStep } from "../src/officers.js";

const fx = (n: string) => readFileSync(join(__dirname, "fixtures", n), "utf8");

/** Just enough CBOR encoding to build what an authenticator sends. */
function cbor(v: unknown): number[] {
  const head = (major: number, n: number) =>
    n < 24 ? [(major << 5) | n] : n < 256 ? [(major << 5) | 24, n] : [(major << 5) | 25, n >> 8, n & 255];
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const b = [...new TextEncoder().encode(v)];
    return [...head(3, b.length), ...b];
  }
  if (v instanceof Uint8Array) return [...head(2, v.length), ...v];
  const entries = v instanceof Map ? [...v] : Object.entries(v as object);
  return [...head(5, entries.length), ...entries.flatMap(([k, x]) => [...cbor(k), ...cbor(x)])];
}

/** A pretend passkey (ES256), signing like a real authenticator does. */
async function fakePasskey(rpId = "app.example.test") {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const id = randomBytes(16);
  const rpHash = createHash("sha256").update(rpId).digest();
  const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
  const clientData = (type: string, challenge: string, origin: string) => Buffer.from(JSON.stringify({ type, challenge, origin }));
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const der = (raw: Uint8Array) => {
    const int = (b: Uint8Array) => {
      let v = [...b];
      while (v.length > 1 && v[0] === 0) v = v.slice(1);
      if (v[0] & 0x80) v = [0, ...v];
      return [2, v.length, ...v];
    };
    const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
    return Uint8Array.from([0x30, body.length, ...body]);
  };
  let counter = 0;
  return {
    id: b64(id),
    create(challenge: string, origin = "https://app.example.test") {
      const cose = new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]);
      const authData = Buffer.concat([rpHash, Buffer.from([0x45]), u32(0), Buffer.alloc(16), Buffer.from([0, id.length]), id, Buffer.from(cbor(cose))]);
      const att = new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(authData)]]);
      return { clientDataJSON: b64(clientData("webauthn.create", challenge, origin)), attestationObject: b64(Uint8Array.from(cbor(att))), name: "Test key" };
    },
    /** verified: the key checked it's the officer (Face ID, a fingerprint, a PIN), not only that someone touched it. */
    async get(challenge: string, { origin = "https://app.example.test", count = ++counter, verified = true, userHandle = "" } = {}) {
      const cd = clientData("webauthn.get", challenge, origin);
      const authData = Buffer.concat([rpHash, Buffer.from([verified ? 0x05 : 0x01]), u32(count)]);
      const signed = Buffer.concat([authData, createHash("sha256").update(cd).digest()]);
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, signed));
      return { id: b64(id), clientDataJSON: b64(cd), authenticatorData: b64(authData), signature: b64(der(sig)), userHandle };
    },
  };
}
const DEC_2026 = new Date("2026-12-11T18:00:00Z");

describe("roster", () => {
  it("parses a valid roster and rejects a bad one", () => {
    const ok = parseRoster(fx("roster.csv"));
    expect(ok.errors).toEqual([]);
    expect(ok.members).toHaveLength(4);
    expect(ok.members[2].firstName).toBe('Paul "PJ"');
    const bad = parseRoster("member_number,first_name,last_name,degree,dues_paid_through\nabc,X,Y,7,26\n1,A,B,3,2026\n");
    expect(bad.errors.length).toBeGreaterThanOrEqual(3);
  });

  it("dues paid through 2026 are good to the end of Dec 31, 2026 Central", () => {
    const m = parseRoster(fx("roster.csv")).members[0];
    expect(cardValidUntil(m).toISOString()).toBe("2027-01-01T05:59:59.000Z");
    expect(duesCurrent(m, DEC_2026)).toBe(true);
    expect(duesCurrent(m, new Date("2027-01-01T06:00:01Z"))).toBe(false);
    expect(duesCurrent({ ...m, duesPaidThrough: 2027 }, new Date("2027-06-01T00:00:00Z"))).toBe(true);
  });

  it("sync reports changes and deactivates removed members", async () => {
    const db = openDb(":memory:");
    const { members } = parseRoster(fx("roster.csv"));
    expect((await syncRoster(db, members)).added).toBe(4);
    const paid = members.map((m) => (m.memberNumber === "1000001" ? { ...m, duesPaidThrough: 2027 } : m)).filter((m) => m.memberNumber !== "1000002");
    const r = await syncRoster(db, paid);
    expect(r.updated).toBe(1);
    expect(r.removed).toBe(1);
    expect(r.changed.sort()).toEqual(["1000001", "1000002"]);
    expect((await getMember(db, "1000002"))?.active).toBe(false);
  });

  it("reads recurring dues, which keeps his paid-through year and runs his card a year past it", async () => {
    const csv = "member_number,first_name,last_name,degree,dues_paid_through,recurring_dues\n1000011,A,One,3,2026,yes\n1000012,B,Two,3,2026,\n1000013,C,Three,3,2026,No\n";
    const { members, errors } = parseRoster(csv);
    expect(errors).toEqual([]);
    expect(members.map((m) => m.recurringDues)).toEqual([true, false, false]);
    expect(parseRoster(fx("roster.csv")).members.every((m) => !m.recurringDues)).toBe(true);
    expect(parseRoster(csv.replace(",yes", ",sometimes")).errors[0]).toContain("recurring_dues");

    const db = openDb(":memory:");
    await syncRoster(db, members);
    const one = (await getMember(db, "1000011"))!;
    expect(one).toMatchObject({ recurringDues: true, duesPaidThrough: 2026 });
    // Paid through 2026 on recurring dues: his card is good through 2027, while his Jan 1 payment is recorded.
    expect(cardValidUntil(one).toISOString()).toBe(cardValidUntil({ duesPaidThrough: 2027 }).toISOString());
    expect(duesCurrent(one, new Date("2027-06-01T12:00:00Z"))).toBe(true);
    expect(duesCurrent(one, new Date("2028-06-01T12:00:00Z"))).toBe(false);
    // Turning it on changes no paid-through year, but his card's expiration date moves out a year.
    const r = await syncRoster(db, members.map((m) => (m.memberNumber === "1000012" ? { ...m, recurringDues: true } : m)));
    expect(r.updated).toBe(1);
    expect(r.changed).toEqual(["1000012"]);
    expect(await getMember(db, "1000012")).toMatchObject({ recurringDues: true, duesPaidThrough: 2026 });
  });

  it("adds the recurring_dues column to an existing Node database", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "ck-")), "old.db");
    const { DatabaseSync } = await import("node:sqlite");
    const old = new DatabaseSync(path);
    old.exec("CREATE TABLE members (member_number TEXT PRIMARY KEY, first_name TEXT NOT NULL, middle_initial TEXT NOT NULL DEFAULT '', last_name TEXT NOT NULL, suffix TEXT NOT NULL DEFAULT '', degree INTEGER NOT NULL DEFAULT 3, council_number TEXT NOT NULL, assembly_number TEXT NOT NULL DEFAULT '', dues_paid_through INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL)");
    old.exec("INSERT INTO members VALUES ('1000021','Old','','Row','',3,'6540','',2026,1,0)");
    old.close();
    const db = openDb(path);
    expect((await getMember(db, "1000021"))?.recurringDues).toBe(false);
    expect(await getMember(db, "1000021")).toMatchObject({ clergyTitle: "", firstDegreeDate: "", yearsOfServiceCouncil: null, duesAssessmentBalance: null });
  });

  describe("roster details on the Wallet cards", () => {
    const header = "member_number,first_name,middle_initial,last_name,suffix,degree,council_number,assembly_number,dues_paid_through,status,recurring_dues,dues_assessment_balance,member_type,member_class,years_of_service_council,first_degree_date,fourth_degree_date,years_of_service_assembly,clergy_status";
    const csv = [
      header,
      "1000031,John,Q,Sample,,4,6540,1234,2026,active,no,40.0,I,L,15,01-05-1999,03-12-2010,12,Father",
      "1000032,Peter,,Example,Jr.,3,6540,,2026,active,no,0.0,A,R,0,10-27-2026,,0,",
      "1000033,Paul,,Blank,,3,6540,,2026,active,no,,,,,,,,",
      "1000034,Mark,,Credit,,3,6540,,2026,active,no,-1.35,D,H,1,9/2/2020,,,",
    ].join("\n");
    const row = { serial: "serial-1", auth_token: "token-1" };

    it("reads the extract's columns and rejects values that aren't dates or numbers", () => {
      const { members, errors } = parseRoster(csv);
      expect(errors).toEqual([]);
      expect(members[0]).toMatchObject({
        clergyTitle: "Father", memberType: "I", memberClass: "L", firstDegreeDate: "1999-01-05", fourthDegreeDate: "2010-03-12",
        yearsOfServiceCouncil: 15, yearsOfServiceAssembly: 12, duesAssessmentBalance: 40,
      });
      expect(members[2]).toMatchObject({ clergyTitle: "", firstDegreeDate: "", yearsOfServiceCouncil: null, duesAssessmentBalance: null });
      expect(members[3].firstDegreeDate).toBe("2020-09-02");
      const bad = parseRoster(csv.replace("01-05-1999", "13-45-1999").replace(",15,", ",fifteen,").replace("40.0", "forty"));
      expect(bad.errors.join("\n")).toMatch(/first_degree_date[\s\S]*years_of_service_council|years_of_service_council[\s\S]*first_degree_date/);
      expect(bad.errors.some((e) => e.includes("dues_assessment_balance"))).toBe(true);
    });

    it("puts the clergy title with the name, member since on the front and the rest on the back", () => {
      const [father, newer, blank, credit] = parseRoster(csv).members;
      const council = buildPassJson(father, "council", row) as { generic: Record<string, { key: string; label: string; value: string }[]> };
      expect(council.generic.primaryFields[0].value).toBe("Father John Q Sample");
      expect(council.generic.headerFields).toEqual([{ key: "memberSince", label: "MEMBER SINCE", value: "1999", textAlignment: "PKTextAlignmentRight" }]);
      const back = Object.fromEntries(council.generic.backFields.map((f) => [f.label, f.value]));
      expect(back).toMatchObject({
        "Member type": "Insurance", "Member class": "Honorary Life", "First Degree": "January 5, 1999", "Fourth Degree": "March 12, 2010",
        "Council service": "15 years", "Assembly service": "12 years", "Dues and assessments balance": "$40.00 owed",
      });
      // Front rows stay as they were.
      expect(council.generic.secondaryFields.map((f) => f.label)).toEqual(["MEMBER NO", "COUNCIL NO"]);

      const newerBack = Object.fromEntries((buildPassJson(newer, "council", row) as { generic: { backFields: { label: string; value: string }[] } }).generic.backFields.map((f) => [f.label, f.value]));
      expect(newerBack).toMatchObject({ "Member type": "Associate", "Council service": "Less than 1 year", "Dues and assessments balance": "$0.00" });
      expect(newerBack["Assembly service"]).toBeUndefined(); // not a Sir Knight
      expect(newerBack["Fourth Degree"]).toBeUndefined();
      expect(newerBack["Member class"]).toBeUndefined(); // R is left blank, as in the council's export

      const blankPass = buildPassJson(blank, "council", row) as { generic: { headerFields: unknown[]; primaryFields: { value: string }[]; backFields: { key: string }[] } };
      expect(blankPass.generic.headerFields).toEqual([]);
      expect(blankPass.generic.primaryFields[0].value).toBe("Paul Blank");
      expect(blankPass.generic.backFields.map((f) => f.key)).toEqual(["status", "degree", "council", "dues", "website", "verify"]);

      const creditBack = Object.fromEntries((buildPassJson(credit, "council", row) as { generic: { backFields: { label: string; value: string }[] } }).generic.backFields.map((f) => [f.label, f.value]));
      expect(creditBack).toMatchObject({ "Member type": "Associate", "Member class": "Honorary", "Council service": "1 year", "Dues and assessments balance": "$1.35 credit" });
    });

    it("shows the same details on Google Wallet cards", () => {
      const [father, , blank] = parseRoster(csv).members;
      const council = buildGoogleObject(father, "council", "serial-1") as { header: unknown; subheader: unknown; textModulesData: { id: string; header: string; body: string }[] };
      expect(council.header).toEqual({ defaultValue: { language: "en-US", value: "Father John Q Sample" } });
      expect(council.subheader).toEqual({ defaultValue: { language: "en-US", value: "Member since 1999" } });
      expect(council.textModulesData.slice(0, 4).map((t) => t.id)).toEqual(["row2left", "row2right", "row3left", "row3right"]);
      expect(council.textModulesData.find((t) => t.id === "balance")).toEqual({ id: "balance", header: "Dues and assessments balance", body: "$40.00 owed" });
      const assembly = buildGoogleObject(father, "assembly", "serial-2") as { subheader: { defaultValue: { value: string } }; textModulesData: { id: string; body: string }[] };
      expect(assembly.subheader.defaultValue.value).toBe("Sir Knight · Member since 1999");
      expect(assembly.textModulesData.find((t) => t.id === "assemblyService")?.body).toBe("12 years");
      expect((buildGoogleObject(blank, "council", "serial-3") as { subheader: { defaultValue: { value: string } } }).subheader.defaultValue.value).toBe("Member");
    });

    it("stores the details and refreshes cards when they change", async () => {
      const db = openDb(":memory:");
      const { members } = parseRoster(csv);
      await syncRoster(db, members);
      // He's Honorary Life, so he's stored paid through next year with no balance.
      expect(await getMember(db, "1000031")).toEqual(withDuesRules(members[0]));
      expect(await getMember(db, "1000031")).toMatchObject({ duesPaidThrough: currentDuesYear() + 1, duesAssessmentBalance: 0 });
      expect(await getMember(db, "1000033")).toEqual(members[2]);
      const r = await syncRoster(db, members.map((m) => (m.memberNumber === "1000031" ? { ...m, yearsOfServiceCouncil: 16 } : m)));
      expect(r.changed).toEqual(["1000031"]);
      expect((await getMember(db, "1000031"))?.yearsOfServiceCouncil).toBe(16);
    });
  });
});

describe("feeds", () => {
  const from = new Date("2026-12-11T00:00:00Z");
  const to = new Date("2027-03-31T00:00:00Z");
  const events = expandCalendar(fx("calendar.ics"), { from, to, defaultTimeZone: "America/Chicago" });

  it("expands weekly and monthly rules in Central time", () => {
    const dads = events.filter((e) => e.title === "Dads in Prayer");
    expect(dads[0].start).toBe("2026-12-17T02:30:00.000Z"); // Wed 8:30 PM CST
    expect(dads.length).toBeGreaterThan(14);
    // After DST starts (Mar 14, 2027) 8:30 PM CDT = 01:30Z
    expect(dads.find((e) => e.start.startsWith("2027-03-18"))?.start).toBe("2027-03-18T01:30:00.000Z");
  });

  it("honours EXDATE and finds the meeting link for Tap to Join", () => {
    const mtgs = events.filter((e) => e.category === "meeting");
    expect(mtgs.map((e) => e.start.slice(0, 10))).toEqual(["2026-12-18", "2027-01-22", "2027-03-19"]);
    expect(mtgs[0].meetingUrl).toBe("https://meet.google.com/abc-defg-hij");
    expect(mtgs[0].description).toContain("Attend in person");
  });

  it("handles single, all-day and nested-alarm events", () => {
    const wine = events.find((e) => e.title === "Knight of Wine")!;
    expect(wine.location).toBe("Bismarck Municipal Country Club");
    expect(wine.category).toBe("fundraiser");
    const bfast = events.find((e) => e.title === "Knights Breakfast")!;
    expect(bfast.allDay).toBe(true);
    expect(bfast.start).toBe("2026-12-20T06:00:00.000Z");
  });

  it("adds parish events once, tagged as parish", () => {
    const parish = expandCalendar(fx("parish.ics"), { from, to, defaultTimeZone: "America/Chicago", source: "parish" });
    const merged = mergeCalendars(events, parish);
    const movie = merged.find((e) => e.title === "Parish Movie Night")!;
    expect(movie.source).toBe("parish");
    expect(movie.start).toBe("2026-12-13T23:30:00.000Z"); // 5:30 PM CST
    expect(merged.filter((e) => e.title === "Knights Breakfast").map((e) => e.source)).toEqual(["council"]);
    expect(events.every((e) => e.source === "council")).toBe(true);
    expect(merged.length).toBe(events.length + 1);
  });

  it("parses news with the image pulled from the description", () => {
    const [item] = parseNews(fx("news.xml"), "https://example.test");
    expect(item.imageUrl).toBe("https://example.test/pictures/2026/11/sample.png");
    expect(item.summary).toBe("Brother Knight Sample has been chosen!");
    expect(item.published).toBe("2026-11-19T06:00:00.000Z");
  });

  it("cleans eCatholic's double-escaped news HTML into plain text and a thumbnail", () => {
    const [knight, family] = parseNews(fx("news-ecatholic.xml"), "https://example.test/");
    expect(knight.summary).toBe("Brother Knight Sample Person has been chosen as the December Knight of the Month!");
    expect(knight.imageUrl).toBe("https://example.test/pictures/2026/11/sample-1.png");
    expect(family.summary).toBe("The Sample family's service to the parish\u2026");
    expect(family.summary).not.toMatch(/[<>]|&[a-z#]+;|null/i);
    expect(family.imageUrl).toBe("https://example.test/pictures/2026/11/Sample%20Family.png?w=476&h=300");
  });

  it("turns HTML into readable text", () => {
    expect(htmlToText("<p>One&nbsp;&amp; two</p><p>&#8220;Three&#x201D;</p>")).toBe("One & two\n\u201cThree\u201d");
    expect(htmlToText("Fish &amp;lt;fry&amp;gt;")).toBe("Fish &lt;fry&gt;");
  });
});

describe("a year of news", () => {
  const site = "https://example.test";
  it("reads the website's See More pages of older posts", () => {
    const posts = parseNewsStream(fx("news-stream.html"), site, "America/Chicago");
    expect(posts.map((p) => [p.title, p.link, p.published, p.imageUrl])).toEqual([
      ["March 2026 Knight of the Month announced", `${site}/news/march-2026-knight-of-the-month-announced`, "2026-02-19T06:00:00.000Z", "https://files.example.test/29526/pictures-news-thumb/2026/12/knight.png?t=1797889685000"],
      ["March 2026 Family of the Month announced", `${site}/news/march-2026-family-of-the-month-announced`, "2026-02-19T06:00:00.000Z", `${site}/pictures-news-thumb/family.png`],
      ["January 2026 Knight of the Month announced", `${site}/news/january-2026-knight-of-the-month-announced`, "2025-12-18T06:00:00.000Z", null],
      ["January 2025 Knight and Family of the Month announced", `${site}/news/january-2025-knight-and-family-of-the-month-announced`, "2024-12-19T06:00:00.000Z", null],
    ]);
    expect(posts[0].summary).toBe("Brother Knight Sample has been chosen as the March 2026 Knight of the Month & thanked.");
    expect(posts[3].summary).toBe("Older than a year.");
  });

  it("goes back one whole year, after the feed's newest posts, and keeps the feed if the older pages fail", async () => {
    const asked: string[] = [];
    const fetchText = async (url: string) => {
      asked.push(url);
      if (url === "https://feed.example.test/news") return fx("news.xml");
      if (url === newsStreamUrl(site, 20)) return fx("news-stream.html");
      throw new Error(`unexpected ${url}`);
    };
    const feed = parseNews(fx("news.xml"), site);
    const items = await newsForYear(fetchText, { feedUrl: "https://feed.example.test/news", website: site, timeZone: "America/Chicago", now: new Date("2026-12-17T18:00:00Z") });
    expect(asked).toEqual(["https://feed.example.test/news", newsStreamUrl(site, 20)]);
    expect(items.length).toBe(feed.length + 3);
    expect(items.map((i) => i.title)).not.toContain("January 2025 Knight and Family of the Month announced");
    expect(items.map((i) => Date.parse(i.published))).toEqual(items.map((i) => Date.parse(i.published)).sort((a, b) => b - a));

    const down = await newsForYear(async (url) => (url.includes("aggregateStream") ? Promise.reject(new Error("down")) : fx("news.xml")),
      { feedUrl: "https://feed.example.test/news", website: site, timeZone: "America/Chicago", now: new Date("2026-12-21T18:00:00Z") });
    expect(down.map((i) => i.id)).toEqual(feed.map((i) => i.id));

    // When the feed itself fails, the website's first news page stands in for it.
    const noFeed = await newsForYear(
      async (url) => {
        if (url === newsStreamUrl(site, 0)) return fx("news-stream.html");
        throw new Error(`${url} -> 403`);
      },
      { feedUrl: "https://feed.example.test/news", website: site, timeZone: "America/Chicago", now: new Date("2026-12-17T18:00:00Z") },
    );
    expect(noFeed.map((i) => i.title)).toEqual([
      "March 2026 Knight of the Month announced", "March 2026 Family of the Month announced", "January 2026 Knight of the Month announced",
      "January 2025 Knight and Family of the Month announced",
    ]);
  });
});

describe("API + Wallet", () => {
  let db: DB;
  let app: ReturnType<typeof createApp>;
  let parishDown = false;
  const fetchText = async (url: string) => {
    if (url.includes("parish.example.test")) {
      if (parishDown) throw new Error("parish feed down");
      return fx("parish.ics");
    }
    return url.endsWith(".ics") ? fx("calendar.ics") : fx("news.xml");
  };

  beforeEach(async () => {
    parishDown = false;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DEC_2026);
    db = openDb(":memory:");
    app = createApp(db, { fetchText });
    const res = await app.request("/admin/roster/sync", { method: "POST", headers: { authorization: "Bearer test-sync-token" }, body: fx("roster.csv") });
    expect(res.status).toBe(200);
  });
  afterEach(() => vi.useRealTimers());

  const verify = (memberNumber: string, lastName: string) =>
    app.request("/api/members/verify", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${Math.random() * 250 | 0}` }, body: JSON.stringify({ memberNumber, lastName }) });

  /**
   * Signs in to the officer dashboard as the main admin and returns the sign-in response and session cookie. Unless
   * complete is false, it also finishes two-step verification, setting up an authenticator app the first time.
   */
  const officer = async (password = "test-admin", complete = true) => {
    const res = await app.request("https://app.example.test/admin/sign-in", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `user=officer&password=${password}` });
    const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
    if (!complete || res.status !== 303 || !cookie) return { res, cookie };
    const send = (path: string, code = "") =>
      app.request(path, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: code ? `code=${code}` : "" });
    const secret = async () => (await db.get<{ secret: string; last_step: number }>("SELECT secret, last_step FROM officer_two_factor WHERE username = 'officer'"))!;
    if (res.headers.get("location") === "/admin/two-factor") {
      const t = await secret();
      if (t.last_step >= totpStep()) vi.setSystemTime(Date.now() + 30_000);
      expect((await send("/admin/two-factor", totpCode(t.secret, totpStep()))).status).toBe(303);
    } else {
      await send("/admin/account/two-factor/start");
      expect((await send("/admin/account/two-factor/confirm", totpCode((await secret()).secret, totpStep()))).status).toBe(200);
    }
    return { res, cookie };
  };

  it("limits dashboard sign-in tries across every running copy of the server", async () => {
    const other = createApp(db, { fetchText });
    const tryWrong = (a: typeof app) =>
      a.request("https://app.example.test/admin/sign-in", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "203.0.113.7" }, body: "user=officer&password=wrong" });
    for (let i = 0; i < 10; i++) expect((await tryWrong(i % 2 ? other : app)).status).toBe(401);
    const blocked = await tryWrong(createApp(db, { fetchText }));
    expect(blocked.status).toBe(429);
    expect(await blocked.text()).toContain("Too many tries");
    // Another address still gets in, the tries are stored only as hashes, and the limit ends with its window.
    expect((await officer()).res.status).toBe(303);
    expect(JSON.stringify(await db.all("SELECT * FROM rate_limits"))).not.toContain("203.0.113.7");
    vi.setSystemTime(Date.now() + 15 * 60_000);
    expect((await tryWrong(other)).status).toBe(401);
    expect((await db.get<{ n: number }>("SELECT count(*) AS n FROM rate_limits WHERE expires_at <= ?", Math.floor(Date.now() / 1000)))!.n).toBe(0);
  });

  it("limits member sign-in tries per address and per member number across every copy of the server", async () => {
    const copies = [app, createApp(db, { fetchText }), createApp(db, { fetchText })];
    const guess = (a: typeof app, ip: string, memberNumber = "1000001", lastName = "Wrong") =>
      a.request("/api/members/verify", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ memberNumber, lastName }) });
    // One address: the app and the web card form count together.
    for (let i = 0; i < 5; i++) expect((await guess(copies[i % 3], "198.51.100.1", `20000${i}0`)).status).toBe(404);
    const form = (ip: string) => copies[1].request("/card", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": ip }, body: "memberNumber=2000990&lastName=Wrong" });
    for (let i = 0; i < 5; i++) expect((await form("198.51.100.1")).status).not.toBe(429);
    expect((await guess(copies[2], "198.51.100.1", "2000999")).status).toBe(429);
    // One member number from many addresses stops too, and his own sign-in waits for the window to end.
    for (let i = 0; i < 10; i++) expect((await guess(copies[i % 3], `198.51.100.${10 + i}`)).status).toBe(404);
    expect((await guess(app, "198.51.100.50", "1000001", "Sample")).status).toBe(429);
    vi.setSystemTime(Date.now() + 15 * 60_000);
    expect((await guess(app, "198.51.100.50", "1000001", "Sample")).status).toBe(200);
  });

  it("rejects roster sync without the token", async () => {
    expect((await app.request("/admin/roster/sync", { method: "POST", body: "x" })).status).toBe(401);
  });

  it("verifies members, blocks unpaid and inactive", async () => {
    expect((await verify("1000001", "sample")).status).toBe(200);
    expect((await verify("1000001", "Wrong")).status).toBe(404);
    const unpaid = await verify("1000003", "OTesting");
    expect(unpaid.status).toBe(402);
    expect((await unpaid.json()).message).toContain("paid through 2025");
    expect((await verify("1000004", "Former")).status).toBe(404);
    expect((await (await verify("1000001", "Sample")).json()).member.recurringDues).toBe(false);
    const cfg = await (await app.request("/api/config")).json();
    expect(cfg.links.managePayments).toBe("https://cathedralknights.church/payments");
    expect(cfg.links.dues).toBe("https://cathedralknights.church/dues");
  });

  it("gives the signed-in member the council card's check page", async () => {
    const { token, member } = await (await verify("1000001", "Sample")).json();
    expect(member.verifyUrl).toMatch(/^https:\/\/app\.example\.test\/v\/[0-9a-f-]{36}$/);
    const me = await (await app.request("/api/members/me", { headers: { authorization: `Bearer ${token}` } })).json();
    expect(me.member.verifyUrl).toBe(member.verifyUrl);
    const check = await app.request(new URL(member.verifyUrl).pathname);
    expect(check.status).toBe(200);
    expect(await check.text()).toContain("In good standing");
  });

  it("publishes Android app links only once a signing key is set", async () => {
    expect(await (await app.request("/.well-known/assetlinks.json")).json()).toEqual([]);
    process.env.ANDROID_CERT_SHA256 = "AA:BB, CC:DD";
    initConfig(process.env);
    try {
      expect(await (await app.request("/.well-known/assetlinks.json")).json()).toEqual([{
        relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
        target: { namespace: "android_app", package_name: "com.bismancatholic.cathedralknights", sha256_cert_fingerprints: ["AA:BB", "CC:DD"] },
      }]);
    } finally {
      delete process.env.ANDROID_CERT_SHA256;
      initConfig(process.env);
    }
  });

  it("lets the app use the dashboard's passkeys, so officers can sign in on the Officers tab", async () => {
    const before = process.env.APP_BUNDLE_ID;
    process.env.APP_BUNDLE_ID = "org.example.cathedralknights";
    initConfig(process.env);
    try {
      const aasa = await (await app.request("/.well-known/apple-app-site-association")).json();
      expect(aasa.webcredentials).toEqual({ apps: ["TEAMID0000.org.example.cathedralknights"] });
      expect(aasa.applinks.details[0].appIDs).toEqual(["TEAMID0000.org.example.cathedralknights"]);
    } finally {
      if (before === undefined) delete process.env.APP_BUNDLE_ID;
      else process.env.APP_BUNDLE_ID = before;
      initConfig(process.env);
    }
  });

  it("issues a council card for 3rd degree and both cards for 4th degree", async () => {
    const { token } = await (await verify("1000001", "Sample")).json();
    const one = await app.request("/api/members/passes/all", { headers: { authorization: `Bearer ${token}` } });
    expect(one.headers.get("content-type")).toBe("application/vnd.apple.pkpass");

    const fourth = await (await verify("1000002", "Example")).json();
    expect(fourth.member.passes).toEqual(["council", "assembly"]);
    const both = await app.request("/api/members/passes/all", { headers: { authorization: `Bearer ${fourth.token}` } });
    expect(both.headers.get("content-type")).toBe("application/vnd.apple.pkpasses");
    const files = unzipSync(new Uint8Array(await both.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(["KofC-assembly.pkpass", "KofC-council.pkpass"]);

    const assembly = unzipSync(files["KofC-assembly.pkpass"]);
    const pass = JSON.parse(strFromU8(assembly["pass.json"]));
    expect(pass.generic.primaryFields[0].value).toBe("Peter Example Jr.");
    expect(pass.generic.secondaryFields[1]).toMatchObject({ label: "ASSEMBLY NO", value: "1234" });
    expect(pass.generic.auxiliaryFields[0].value).toBe("December 31, 2026");
    expect(pass.backgroundColor).toBe("rgb(190, 192, 216)");
    expect(pass.expirationDate).toBe("2026-12-31T23:59:59-06:00");

    // manifest hashes match and the detached signature verifies
    const manifest = JSON.parse(strFromU8(assembly["manifest.json"]));
    for (const [name, hash] of Object.entries(manifest)) expect(createHash("sha1").update(assembly[name]).digest("hex")).toBe(hash);
    const dir = mkdtempSync(join(tmpdir(), "pk-"));
    writeFileSync(join(dir, "manifest.json"), assembly["manifest.json"]);
    writeFileSync(join(dir, "signature"), assembly["signature"]);
    const out = execFileSync("openssl", ["smime", "-verify", "-binary", "-noverify", "-inform", "DER", "-in", join(dir, "signature"), "-content", join(dir, "manifest.json")], { stdio: "pipe" });
    expect(out.length).toBeGreaterThan(0);
  });

  it("runs the Wallet web service: register, list updates, fetch, unregister", async () => {
    const { token } = await (await verify("1000001", "Sample")).json();
    const pk = unzipSync(new Uint8Array(await (await app.request("/api/members/passes/council", { headers: { authorization: `Bearer ${token}` } })).arrayBuffer()));
    const pass = JSON.parse(strFromU8(pk["pass.json"]));
    const base = `/wallet/v1/devices/dev1/registrations/${pass.passTypeIdentifier}`;
    const auth = { authorization: `ApplePass ${pass.authenticationToken}`, "content-type": "application/json" };

    expect((await app.request(`${base}/${pass.serialNumber}`, { method: "POST", headers: { ...auth, authorization: "ApplePass nope" }, body: "{}" })).status).toBe(401);
    expect((await app.request(`${base}/${pass.serialNumber}`, { method: "POST", headers: auth, body: JSON.stringify({ pushToken: "abc" }) })).status).toBe(201);

    // Dues recorded for 2027 → pass changes → shows up as updated
    vi.setSystemTime(new Date(DEC_2026.getTime() + 60_000));
    const roster = fx("roster.csv").replace("1000001,John,Q,Sample,,3,6540,,2026", "1000001,John,Q,Sample,,3,6540,,2027");
    const sync = await (await app.request("/admin/roster/sync", { method: "POST", headers: { authorization: "Bearer test-sync-token" }, body: roster })).json();
    expect(sync.changed).toBe(1);
    const list = await (await app.request(`${base}?passesUpdatedSince=1`)).json();
    expect(list.serialNumbers).toEqual([pass.serialNumber]);

    const latest = await app.request(`/wallet/v1/passes/${pass.passTypeIdentifier}/${pass.serialNumber}`, { headers: auth });
    const updated = JSON.parse(strFromU8(unzipSync(new Uint8Array(await latest.arrayBuffer()))["pass.json"]));
    expect(updated.generic.auxiliaryFields[0].value).toBe("December 31, 2027");
    const lm = latest.headers.get("last-modified")!;
    expect((await app.request(`/wallet/v1/passes/${pass.passTypeIdentifier}/${pass.serialNumber}`, { headers: { ...auth, "if-modified-since": lm } })).status).toBe(304);

    expect((await app.request(`${base}/${pass.serialNumber}`, { method: "DELETE", headers: auth })).status).toBe(200);
  });

  it("serves parish events with the council's, and the council's alone if the parish feed fails", async () => {
    type Ev = { title: string; source: string; url: string | null };
    const ev: { events: Ev[] } = await (await app.request("/api/events?days=60")).json();
    const movie = ev.events.find((e) => e.title === "Parish Movie Night");
    expect(movie?.source).toBe("parish");
    expect(movie?.url).toBe("https://parish.example.test/events");
    expect(ev.events.filter((e) => e.title === "Knights Breakfast")).toHaveLength(1);

    parishDown = true;
    const res = await app.request("/api/events?days=60");
    expect(res.status).toBe(200);
    const down: { events: Ev[] } = await res.json();
    expect(down.events.some((e) => e.source === "parish")).toBe(false);
    expect(down.events.some((e) => e.title === "Knights Breakfast")).toBe(true);
  });

  it("serves events, news and the verification page", async () => {
    const ev = await (await app.request("/api/events?days=60")).json();
    expect(ev.events.some((e: { meetingUrl: string | null }) => e.meetingUrl)).toBe(true);
    expect((await (await app.request("/api/news")).json()).items).toHaveLength(1);
    // Tap to Join goes to the website's forms: the server takes no join requests.
    expect((await app.request("/api/join", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ firstName: "Pros", lastName: "Pect", email: "p@example.test", phone: "555-0100" }) })).status).toBe(404);

    const { token } = await (await verify("1000001", "Sample")).json();
    const pk = unzipSync(new Uint8Array(await (await app.request("/api/members/passes/council", { headers: { authorization: `Bearer ${token}` } })).arrayBuffer()));
    const serial = JSON.parse(strFromU8(pk["pass.json"])).serialNumber;
    expect(await (await app.request(`/v/${serial}`)).text()).toContain("In good standing");
  });

  it("Tap to Join page links to the website's new and transfer forms", async () => {
    const html = await (await app.request("/join")).text();
    expect(html).toContain("https://cathedralknights.church/new");
    expect(html).toContain("https://cathedralknights.church/transfer");
    const cfg = await (await app.request("/api/config")).json();
    expect(cfg.links.joinNew).toBe("https://cathedralknights.church/new");
    expect(cfg.links.joinTransfer).toBe("https://cathedralknights.church/transfer");
  });

  it("tells the app which page the Resources tab shows", async () => {
    const cfg = await (await app.request("/api/config")).json();
    expect(cfg.links.resources).toBe("https://cathedralknights.church/resources");
  });

  it("serves the privacy policy and support pages", async () => {
    const privacy = await app.request("/privacy");
    expect(privacy.status).toBe(200);
    expect(await privacy.text()).toContain("never sell");
    expect((await app.request("/support")).status).toBe(200);
    const cfg = await (await app.request("/api/config")).json();
    expect(cfg.links.privacy).toBe("https://app.example.test/privacy");
  });

  it("serves the favicon and the icons for saving the dashboard as a web app", async () => {
    for (const [path, type] of [["/favicon.ico", "image/x-icon"], ["/favicon.svg", "image/svg+xml"], ["/apple-touch-icon.png", "image/png"], ["/icon-192.png", "image/png"], ["/icon-512.png", "image/png"]]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type")).toBe(type);
      expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(500);
    }
    const manifest = await app.request("/manifest.webmanifest");
    expect(manifest.headers.get("content-type")).toBe("application/manifest+json");
    const m = await manifest.json();
    expect(m).toMatchObject({ short_name: "Officers", start_url: "/admin", display: "standalone" });
    // Icon URLs carry a fingerprint of the file, so a new icon reaches devices that cached the old one.
    expect(m.icons.map((i: { src: string }) => i.src)).toEqual([expect.stringMatching(/^\/icon-192\.png\?v=\w+$/), expect.stringMatching(/^\/icon-512\.png\?v=\w+$/)]);
    // Every page points at the icons; the dashboard's sign-in page also links the manifest.
    const signIn = await (await app.request("/admin/sign-in")).text();
    expect(signIn).toMatch(/rel="apple-touch-icon" href="\/apple-touch-icon\.png\?v=\w+"/);
    expect(signIn).toMatch(/<img class="logo" src="\/logo\.svg\?v=\w+"/);
    // The fingerprinted URL still serves the file.
    const logoSrc = signIn.match(/src="(\/logo\.svg\?v=\w+)"/)![1];
    expect((await app.request(logoSrc)).headers.get("content-type")).toBe("image/svg+xml");
    expect(signIn).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(signIn).toContain('name="apple-mobile-web-app-title" content="Officers"');
  });

  it("officer dashboard needs a password and can post messages", async () => {
    const out = await app.request("/admin");
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe("/admin/sign-in");
    expect(await (await app.request("/admin/sign-in")).text()).toContain('action="/admin/sign-in"');
    expect((await app.request("/admin/messages", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "title=X&body=Y" })).status).toBe(303);
    expect((await app.request("/admin", { headers: { authorization: `Basic ${Buffer.from("officer:test-admin").toString("base64")}` } })).status).toBe(303);

    const wrong = await officer("nope");
    expect(wrong.res.status).toBe(401);
    expect(wrong.cookie).toBe("");

    const { res, cookie } = await officer();
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(res.headers.get("set-cookie")).toMatch(/SameSite=Lax/i);
    expect(res.headers.get("set-cookie")).toMatch(/Secure/i);
    const dash = await app.request("/admin", { headers: { cookie } });
    expect(dash.status).toBe(200);
    expect(await dash.text()).toContain('action="/admin/sign-out"');

    const post = await app.request("/admin/messages", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "title=Breakfast&body=Sign+up+to+cook" });
    expect(post.status).toBe(302);
    const msgs = await (await app.request("/api/messages")).json();
    expect(msgs.messages[0]).toMatchObject({ title: "Breakfast", body: "Sign up to cook" });
  });

  it("keeps the last news list that loaded for when the website can't be read", async () => {
    const first = await (await app.request("/api/news")).json();
    expect(first.items.length).toBeGreaterThan(0);
    const down = createApp(db, { fetchText: async () => Promise.reject(new Error("website down")) });
    const res = await down.request("/api/news");
    expect(res.status).toBe(200);
    expect((await res.json()).items).toEqual(first.items);
    const empty = createApp(openDb(":memory:"), { fetchText: async () => Promise.reject(new Error("website down")) });
    const failed = await empty.request("/api/news");
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: "news_unavailable" });
  });

  it("shows admins on the Settings tab why the website's news couldn't be read, never in the public answer", async () => {
    const down = createApp(db, { fetchText: async (url) => Promise.reject(new Error(`${url} -> 403`)) });
    const res = await down.request("/api/news");
    expect(JSON.stringify(await res.json())).not.toContain("403");
    const { cookie } = await officer();
    const page = await (await down.request("/admin/settings", { headers: { cookie } })).text();
    expect(page).toContain("<h2>Website news</h2>");
    expect(page).toContain("newsRSS");
    expect(page).toContain("-&gt; 403");
    await app.request("/api/news");
    const fine = await (await app.request("/admin/settings", { headers: { cookie } })).text();
    expect(fine).toContain("<strong>News feed:</strong> read fine");
  });

  it("keeps a year of news posts in the archive after they leave the website's feed", async () => {
    const source = { feedUrl: "https://example.test/newsRSS", website: "https://example.test", timeZone: "America/Chicago" };
    const insert = (id: string, published: string) =>
      db.run("INSERT INTO news_archive (id, title, link, published, image_url, summary, updated_at) VALUES (?, ?, ?, ?, NULL, '', 0)",
        `https://example.test/news/${id}`, id, `https://example.test/news/${id}`, published);
    await insert("spring-post", "2026-02-19T06:00:00.000Z");
    await insert("too-old", "2025-11-20T06:00:00.000Z");
    // The archive is served as it is; the background refresh (the cron) reads the website at most hourly.
    expect((await (await app.request("/api/news")).json()).items.map((i: { title: string }) => i.title)).toEqual(["spring-post"]);
    const at = Math.floor(Date.now() / 1000);
    expect(await refreshNewsIfDue(db, fetchText, source, at)).toBe(true);
    expect(await refreshNewsIfDue(db, fetchText, source, at + 600)).toBe(false);
    const items = (await (await app.request("/api/news")).json()).items as { id: string; title: string; published: string }[];
    expect(items.map((i) => i.title)).toEqual(["December Knight of the Month announced", "spring-post"]);
    // A refused read is tried again after 15 minutes, while the kept posts are still served.
    const refused = async (url: string) => Promise.reject(new Error(`${url} -> 403`));
    expect(await refreshNewsIfDue(db, refused, source, at + 3600)).toBe(true);
    expect(await refreshNewsIfDue(db, refused, source, at + 3600 + 300)).toBe(false);
    expect(await refreshNewsIfDue(db, fetchText, source, at + 3600 + 900)).toBe(true);
    expect((await (await app.request("/api/news")).json()).items).toHaveLength(2);
    // The feed's post is now kept too, so it stays after it leaves the feed.
    const kept = await db.get<{ title: string; summary: string }>("SELECT title, summary FROM news_archive WHERE id = 'https://example.test/news/knight'");
    expect(kept).toMatchObject({ title: "December Knight of the Month announced", summary: "Brother Knight Sample has been chosen!" });
    const quiet = async (url: string) => (url.endsWith(".ics") ? fx("calendar.ics") : '<?xml version="1.0"?><rss><channel></channel></rss>');
    await refreshNewsIfDue(db, quiet, source, at + 3 * 3600);
    expect((await (await app.request("/api/news")).json()).items.map((i: { title: string }) => i.title)).toEqual(["December Knight of the Month announced", "spring-post"]);
  });

  it("the news archive migration adds the posts from before the feed's oldest", () => {
    const raw = new DatabaseSync(":memory:");
    raw.exec(SCHEMA);
    raw.exec("INSERT INTO dashboard_settings (key, value) VALUES ('news_last_good', '[]')");
    raw.exec(readFileSync(join(__dirname, "..", "migrations", "0027_news_archive.sql"), "utf8"));
    const rows = raw.prepare("SELECT title, published FROM news_archive ORDER BY published DESC, title").all() as { title: string; published: string }[];
    expect(rows.map((r) => [r.title, r.published])).toEqual([
      ["March 2026 Family of the Month announced", "2026-02-19T06:00:00.000Z"],
      ["March 2026 Knight of the Month announced", "2026-02-19T06:00:00.000Z"],
      ["February 2026 Family of the Month announced", "2026-01-15T06:00:00.000Z"],
      ["February 2026 Knight of the Month announced", "2026-01-15T06:00:00.000Z"],
    ]);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM dashboard_settings WHERE key = 'news_last_good'").get()).toEqual({ n: 0 });
  });

  it("lets a message link be a web page, an email or a phone number, and nothing else", async () => {
    expect(messageLink("https://example.test/fish-fry")).toBe("https://example.test/fish-fry");
    expect(messageLink("mailto:gk@example.test")).toBe("mailto:gk@example.test");
    expect(messageLink("mailto:gk@example.test?subject=Fish%20Fry")).toBe("mailto:gk@example.test?subject=Fish%20Fry");
    expect(messageLink("tel:+1(701)555-0100")).toBe("tel:+1(701)555-0100");
    for (const bad of ["javascript:alert(1)", "data:text/html,hi", "mailto:", "mailto:not an address", "tel:call me", "ftp://example.test", "//example.test", "https://"]) {
      expect(messageLink(bad)).toBeNull();
    }
    const { cookie } = await officer();
    const post = (link: string) => app.request("/admin/messages", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: `title=Hi&body=There&link=${encodeURIComponent(link)}` });
    expect(decodeURIComponent((await post("javascript:alert(1)")).headers.get("location")!)).toContain("Link has to be a web address");
    await post("mailto:gk@example.test");
    expect((await (await app.request("/api/messages")).json()).messages[0].link).toBe("mailto:gk@example.test");
    const page = await (await app.request("/admin/messages", { headers: { cookie } })).text();
    expect(page).toContain("mailto:name@example.org");
  });

  it("schedules council messages, shows them only from their active time to their expiry, and edits them", async () => {
    let { cookie } = await officer();
    const post = (body: string, path = "/admin/messages") =>
      app.request(path, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body });
    const live = async () => (await (await app.request("/api/messages")).json()).messages as { id: number; title: string; postedAt: string; expiresAt: string | null }[];

    // Now is Dec 11, 2026 at noon in Chicago. Times on the form are the council's wall-clock times.
    const scheduled = await post("title=Fish+Fry&body=Friday+at+5&active_at=2026-12-12T08:00&expires_at=2026-12-19T00:00&push=1");
    expect(decodeURIComponent(scheduled.headers.get("location")!)).toContain("Message scheduled for Dec 12, 2026, 8:00");
    await post("title=Today&body=Showing+now&expires_at=2026-12-11T13:00");
    expect(decodeURIComponent((await post("title=Bad&body=Dates&active_at=2026-12-12T08:00&expires_at=2026-12-12T07:00")).headers.get("location")!)).toContain("Expires has to be after");
    expect(decodeURIComponent((await post("title=Bad&body=Date&expires_at=tomorrow")).headers.get("location")!)).toContain("Expires isn't a date");
    expect((await live()).map((m) => m.title)).toEqual(["Today"]);
    expect((await live())[0].expiresAt).toBe("2026-12-11T19:00:00.000Z");

    const page = await (await app.request("/admin/messages", { headers: { cookie } })).text();
    expect(page).toContain('name="active_at" type="datetime-local"');
    expect(page).toContain("Scheduled for Dec 12, 2026, 8:00");
    const fish = (await db.get<{ id: number }>("SELECT id FROM messages WHERE title = 'Fish Fry'"))!.id;
    expect(page).toContain(`href="/admin/messages/${fish}/edit"`);
    const edit = await (await app.request(`/admin/messages/${fish}/edit`, { headers: { cookie } })).text();
    expect(edit).toContain('value="2026-12-12T08:00"');
    expect(edit).toContain('value="2026-12-19T00:00"');

    // Saturday morning: the fish fry starts showing, with its time as when it was posted; Today has expired.
    vi.setSystemTime(new Date("2026-12-12T14:05:00Z"));
    expect((await live()).map((m) => [m.title, m.postedAt])).toEqual([["Fish Fry", "2026-12-12T14:00:00.000Z"]]);
    ({ cookie } = await officer());
    expect(await (await app.request("/admin/messages", { headers: { cookie } })).text()).toContain("Expired Dec 11, 2026, 1:00");

    // An edit can move it out again; a blank Active from goes back to when it was posted.
    expect(decodeURIComponent((await post("title=Fish+Fry&body=Friday+at+6&active_at=2026-12-13T08:00&push=1", `/admin/messages/${fish}`)).headers.get("location")!)).toContain("Message saved");
    expect(await live()).toEqual([]);
    await post("title=Fish+Fry&body=Friday+at+6&push=1", `/admin/messages/${fish}`);
    expect((await live()).map((m) => [m.title, m.postedAt, m.expiresAt])).toEqual([["Fish Fry", "2026-12-11T18:00:00.000Z", null]]);
  });

  it("dashboard tabs: overview counts, the roster for every officer, and messages", async () => {
    const { cookie } = await officer();
    await db.run("UPDATE members SET dues_assessment_balance = 42.5, member_type = 'I', first_degree_date = '1998-05-02', years_of_service_council = 12 WHERE member_number = '1000001'");
    await db.run("UPDATE members SET dues_assessment_balance = -10, clergy_status = 'Father', member_class = 'H' WHERE member_number = '1000002'");
    await db.run("INSERT INTO app_devices (token, member_number, updated_at, platform) VALUES ('a', NULL, 1, 'android'), ('b', '1000001', 1, 'ios')");

    const overview = await (await app.request("/admin", { headers: { cookie } })).text();
    expect(overview).toContain('aria-current="page">Overview');
    for (const tab of ['href="/admin/roster"', 'href="/admin/messages"', 'href="/admin/account"']) expect(overview).toContain(tab);
    expect(overview).toContain("behind on dues");
    expect(overview).toContain("<strong>$42.50</strong><div class=\"muted\">owed in balances");
    expect(overview).toContain("<strong>$10.00</strong><div class=\"muted\">in credit");
    expect(overview).toMatch(/<td>Owes 2 years or more<\/td><td><div class="fill"[^>]*><\/div><\/td><td>0<\/td>/);
    expect(overview).toMatch(/<td>Notifications on \(\d+%\)<\/td><td><div class="fill"[^>]*><\/div><\/td><td>1<\/td>/);
    expect(overview).toContain("Nobody reaches 25, 50 or 75 years");
    expect(overview).toMatch(/<td>Insurance<\/td><td><div class="fill"[^>]*><\/div><\/td><td>1<\/td>/);
    expect(overview).toMatch(/<td>1990s<\/td>/);
    expect(overview).toMatch(/<td>10 to 19 years<\/td>/);
    expect(overview).toContain("Android phones with notifications");
    expect(overview).not.toContain('name="title"');

    const roster = await (await app.request("/admin/roster", { headers: { cookie } })).text();
    expect(roster).toContain("1000001");
    expect(roster).toContain("Father Peter Example Jr.");
    expect(roster).toContain("$42.50 owed");
    expect(roster).toContain("Insurance");
    expect(roster).toContain("Honorary");
    expect(roster).toContain('id="q"');
    expect(roster).toContain('<a class="sort" href="/admin/roster?sort=0&amp;dir=asc&amp;page=1&amp;size=10">Number</a>');
    expect(roster).toContain('<a class="sort" href="/admin/roster?sort=3&amp;dir=asc&amp;page=1&amp;size=10">Type</a>');
    expect(roster).toContain('<a class="sort" href="/admin/roster?sort=4&amp;dir=asc&amp;page=1&amp;size=10">Class</a>');
    expect(roster).toContain('name="class" data-col="4"');
    expect(roster).toContain('<a class="sort" href="/admin/roster?sort=9&amp;dir=asc&amp;page=1&amp;size=10">Wallet</a>');
    expect(roster).toContain('name="wallet" data-col="9"');
    expect(roster).toContain('<option value="10" selected>10</option>');
    expect(roster).toContain('aria-label="Filter by degree"');
    expect(roster).toContain('<option value="Insurance">Insurance</option>');
    // Every tab uses the whole width of the screen; the other tabs set their cards side by side in a grid.
    expect(roster).toContain('<main class="wide full">');
    expect(overview).toContain('<main class="wide full grid">');
    expect(overview).not.toContain("Tap to Join requests");
    expect(roster).toContain("@media (max-width:700px)");

    const messages = await (await app.request("/admin/messages", { headers: { cookie } })).text();
    expect(messages).toContain('action="/admin/messages"');
    const posted = await app.request("/admin/messages", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "title=Hi&body=There" });
    expect(posted.headers.get("location")).toMatch(/^\/admin\/messages\?ok=/);
  });

  it("signing out ends the officer's session", async () => {
    const { cookie } = await officer();
    const out = await app.request("/admin/sign-out", { method: "POST", headers: { cookie } });
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe("/admin/sign-in?signed-out=1");
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/i);
    expect(await (await app.request("/admin/sign-in?signed-out=1")).text()).toContain("signed out");
    // The old cookie no longer works, even if a browser kept it.
    expect((await app.request("/admin", { headers: { cookie } })).status).toBe(303);
    expect(await db.get("SELECT COUNT(*) AS n FROM admin_sessions")).toEqual({ n: 0 });
  });

  describe("officer accounts", () => {
    const form = (body: Record<string, string>) => new URLSearchParams(body).toString();
    const post = (path: string, cookie: string, body: Record<string, string> = {}) =>
      app.request(path, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: form(body) });
    const signIn = async (user: string, password: string) => {
      const res = await app.request("https://app.example.test/admin/sign-in", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": `10.1.0.${Math.random() * 250 | 0}` }, body: form({ user, password }),
      });
      return { res, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
    };
    const tempFrom = (html: string) => html.match(/Temporary password: <code[^>]*>([a-z0-9-]+)<\/code>/)![1];

    it("lets the main admin add an officer, who must choose a password", async () => {
      const { cookie: admin } = await officer();
      expect(await (await app.request("/admin", { headers: { cookie: admin } })).text()).toContain('href="/admin/officers"');
      const added = await post("/admin/officers", admin, { name: "Pat Recorder", username: "PRecorder" });
      expect(added.status).toBe(200);
      const temp = tempFrom(await added.text());
      expect(temp).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
      expect((await db.get<{ password_hash: string }>("SELECT password_hash FROM officers WHERE username = 'precorder'"))!.password_hash).toMatch(/^pbkdf2-sha256\$/);
      expect((await post("/admin/officers", admin, { name: "Other", username: "precorder" })).status).toBe(409);
      expect((await post("/admin/officers", admin, { name: "Other", username: "officer" })).status).toBe(409);

      const { res, cookie } = await signIn("precorder", temp);
      expect(res.status).toBe(303);
      const dash = await app.request("/admin", { headers: { cookie } });
      expect(dash.headers.get("location")).toBe("/admin/account");
      expect(await (await app.request("/admin/account", { headers: { cookie } })).text()).toContain("Choose your password");
      expect((await post("/admin/account/password", cookie, { password: "short", again: "short" })).status).toBe(400);
      expect((await post("/admin/account/password", cookie, { password: temp, again: temp })).status).toBe(400);
      expect((await post("/admin/account/password", cookie, { password: "a long new password", again: "a long new password" })).status).toBe(303);

      // Two-step verification comes next, before the dashboard.
      expect((await app.request("/admin", { headers: { cookie } })).headers.get("location")).toBe("/admin/account");
      expect((await app.request("/admin/messages", { method: "POST", headers: { cookie } })).headers.get("location")).toBe("/admin/account");
      expect(await (await app.request("/admin/account", { headers: { cookie } })).text()).toContain("Set up two-step verification");
      await post("/admin/account/two-factor/start", cookie);
      const secret = (await db.get<{ secret: string }>("SELECT secret FROM officer_two_factor WHERE username = 'precorder'"))!.secret;
      expect((await post("/admin/account/two-factor/confirm", cookie, { code: totpCode(secret, totpStep()) })).status).toBe(200);

      const page = await (await app.request("/admin/messages", { headers: { cookie } })).text();
      expect(page).toContain('value="Pat Recorder"');
      expect(page).not.toContain('href="/admin/officers"');
      expect((await app.request("/admin/officers", { headers: { cookie } })).status).toBe(403);
      expect((await post("/admin/officers", cookie, { name: "X", username: "xx" })).status).toBe(403);
      expect((await signIn("precorder", temp)).res.status).toBe(401);
      expect((await signIn("PRecorder", "a long new password")).res.status).toBe(303);

      // A new temporary password signs them out; removing them does too and stops sign-in.
      const reset = await post("/admin/officers/precorder/reset", admin);
      const temp2 = tempFrom(await reset.text());
      expect((await app.request("/admin", { headers: { cookie } })).status).toBe(303);
      const again = await signIn("precorder", temp2);
      expect(again.res.status).toBe(303);
      expect((await post("/admin/officers/precorder/delete", admin)).status).toBe(303);
      expect((await app.request("/admin/account", { headers: { cookie: again.cookie } })).headers.get("location")).toBe("/admin/sign-in");
      expect((await signIn("precorder", temp2)).res.status).toBe(401);
      expect(await db.get("SELECT COUNT(*) AS n FROM officers")).toEqual({ n: 0 });
    });

    it("signs in with an authenticator code or a backup code once two-step is on", async () => {
      const { cookie: admin } = await officer();
      const temp = tempFrom(await (await post("/admin/officers", admin, { name: "Sam Treasurer", username: "sam" })).text());
      const first = await signIn("sam", temp);
      await post("/admin/account/password", first.cookie, { password: "sams own password", again: "sams own password" });

      const setup = await (await post("/admin/account/two-factor/start", first.cookie)).text();
      expect(setup).toContain("otpauth://totp/");
      const secret = (await db.get<{ secret: string }>("SELECT secret FROM officer_two_factor WHERE username = 'sam'"))!.secret;
      expect((await post("/admin/account/two-factor/confirm", first.cookie, { code: "000000" })).status).toBe(400);
      const on = await post("/admin/account/two-factor/confirm", first.cookie, { code: totpCode(secret, totpStep()) });
      const backups = (await on.text()).match(/<pre[^>]*>([\s\S]*?)<\/pre>/)![1].split("\n");
      expect(backups).toHaveLength(8);

      // Password alone now only gets as far as the code step.
      const next = await signIn("sam", "sams own password");
      expect(next.res.headers.get("location")).toBe("/admin/two-factor");
      expect((await app.request("/admin", { headers: { cookie: next.cookie } })).headers.get("location")).toBe("/admin/two-factor");
      // The code used to turn it on can't be used again.
      expect((await post("/admin/two-factor", next.cookie, { code: totpCode(secret, totpStep()) })).status).toBe(401);
      vi.setSystemTime(DEC_2026.getTime() + 30_000);
      const done = await post("/admin/two-factor", next.cookie, { code: totpCode(secret, totpStep()) });
      expect(done.headers.get("location")).toBe("/admin");
      expect((await app.request("/admin", { headers: { cookie: next.cookie } })).status).toBe(200);

      const viaBackup = await signIn("sam", "sams own password");
      const used = await post("/admin/two-factor", viaBackup.cookie, { code: backups[0].toUpperCase() });
      expect(decodeURIComponent(used.headers.get("location")!)).toContain("7 left");
      const reuse = await signIn("sam", "sams own password");
      expect((await post("/admin/two-factor", reuse.cookie, { code: backups[0] })).status).toBe(401);

      // Officers can't turn it off themselves; the main admin resets it for a lost phone, which signs them out.
      expect((await post("/admin/account/two-factor/remove", next.cookie)).status).toBe(400);
      expect((await post("/admin/officers/sam/two-factor-off", admin)).status).toBe(303);
      expect((await app.request("/admin", { headers: { cookie: next.cookie } })).headers.get("location")).toBe("/admin/sign-in");
      const fresh = await signIn("sam", "sams own password");
      expect(fresh.res.headers.get("location")).toBe("/admin");
      expect((await app.request("/admin", { headers: { cookie: fresh.cookie } })).headers.get("location")).toBe("/admin/account");
    });

    it("requires two-step for the main admin too, and a new ADMIN_PASSWORD resets it", async () => {
      const first = await officer("test-admin", false);
      expect((await app.request("/admin", { headers: { cookie: first.cookie } })).headers.get("location")).toBe("/admin/account");
      expect(await (await app.request("/admin/account", { headers: { cookie: first.cookie } })).text()).toContain("Set up two-step verification");
      await officer();
      expect((await officer("test-admin", false)).res.headers.get("location")).toBe("/admin/two-factor");
      try {
        initConfig({ ...process.env, ADMIN_PASSWORD: "new-admin-pass" });
        expect((await officer("new-admin-pass", false)).res.headers.get("location")).toBe("/admin");
        expect(await db.get("SELECT COUNT(*) AS n FROM officer_two_factor WHERE username = 'officer'")).toEqual({ n: 0 });
      } finally {
        initConfig(process.env);
      }
    });

    it("signs in with a passkey, with the authenticator app as a backup", async () => {
      const { cookie: admin } = await officer();
      const temp = tempFrom(await (await post("/admin/officers", admin, { name: "Lee Warden", username: "lee" })).text());
      const { cookie } = await signIn("lee", temp);
      await post("/admin/account/password", cookie, { password: "lees own password", again: "lees own password" });
      const json = (path: string, ck: string, body: unknown = {}) =>
        app.request(`https://app.example.test${path}`, { method: "POST", headers: { cookie: ck, "content-type": "application/json" }, body: JSON.stringify(body) });
      expect(await (await app.request("/admin/account", { headers: { cookie } })).text()).toContain("Set up a passkey");

      const key = await fakePasskey();
      const opts = await (await json("/admin/account/passkeys/options", cookie)).json();
      expect(opts).toMatchObject({ rp: { id: "app.example.test" }, user: { name: "lee", displayName: "Lee Warden" }, attestation: "none" });
      expect(opts.user.id).not.toContain("lee");
      // A response made for another website, or for an old request, is refused.
      expect((await json("/admin/account/passkeys", cookie, key.create(opts.challenge, "https://evil.example"))).status).toBe(400);
      // So is one from an Android app that isn't the council's (no signing key set, or another key).
      const appKey = "AB:".repeat(31) + "AB";
      const appOrigin = androidOrigin(appKey)!;
      const o1 = await (await json("/admin/account/passkeys/options", cookie)).json();
      expect((await json("/admin/account/passkeys", cookie, key.create(o1.challenge, appOrigin))).status).toBe(400);
      const again = await (await json("/admin/account/passkeys/options", cookie)).json();
      const added = await json("/admin/account/passkeys", cookie, key.create(again.challenge));
      expect(added.status).toBe(200);
      expect((await added.json()).redirect).toContain("Passkey%20added");
      expect((await json("/admin/account/passkeys", cookie, key.create(again.challenge))).status).toBe(400);
      expect((await app.request("/admin", { headers: { cookie } })).status).toBe(200);
      // The only method can't be removed.
      expect((await post(`/admin/account/passkeys/${key.id}/delete`, cookie)).status).toBe(400);

      // Signing in now ends at the passkey step.
      const next = await signIn("lee", "lees own password");
      expect(next.res.headers.get("location")).toBe("/admin/two-factor");
      const stepPage = await (await app.request("/admin/two-factor", { headers: { cookie: next.cookie } })).text();
      expect(stepPage).toContain("Use passkey");
      expect(stepPage).not.toContain('name="code"');
      const req = await (await json("/admin/two-factor/passkey/options", next.cookie)).json();
      expect(req.allowCredentials).toEqual([{ type: "public-key", id: key.id }]);
      expect((await json("/admin/two-factor/passkey", next.cookie, await key.get(req.challenge, { origin: "https://evil.example" }))).status).toBe(401);
      // The Android app's Officers tab reports the app's signing key as the origin; it's accepted once that key is set.
      try {
        initConfig({ ...process.env, ANDROID_CERT_SHA256: `CC:DD, ${appKey}` });
        const viaApp = await signIn("lee", "lees own password");
        const appReq = await (await json("/admin/two-factor/passkey/options", viaApp.cookie)).json();
        expect(await (await json("/admin/two-factor/passkey", viaApp.cookie, await key.get(appReq.challenge, { origin: appOrigin }))).json()).toEqual({ redirect: "/admin" });
      } finally {
        initConfig(process.env);
      }
      const req2 = await (await json("/admin/two-factor/passkey/options", next.cookie)).json();
      const assertion = await key.get(req2.challenge);
      const ok = await json("/admin/two-factor/passkey", next.cookie, assertion);
      expect(await ok.json()).toEqual({ redirect: "/admin" });
      expect((await app.request("/admin", { headers: { cookie: next.cookie } })).status).toBe(200);
      // The same answer can't be used twice, and a counter that goes backwards is refused.
      const replay = await signIn("lee", "lees own password");
      await json("/admin/two-factor/passkey/options", replay.cookie);
      expect((await json("/admin/two-factor/passkey", replay.cookie, assertion)).status).toBe(401);
      const req3 = await (await json("/admin/two-factor/passkey/options", replay.cookie)).json();
      expect((await json("/admin/two-factor/passkey", replay.cookie, await key.get(req3.challenge, { count: 1 }))).status).toBe(401);

      // Add the authenticator app as a backup; the passkey stays the main method until Lee switches.
      await post("/admin/account/two-factor/start", next.cookie);
      const secret = (await db.get<{ secret: string }>("SELECT secret FROM officer_two_factor WHERE username = 'lee'"))!.secret;
      expect((await post("/admin/account/two-factor/confirm", next.cookie, { code: totpCode(secret, totpStep()) })).status).toBe(200);
      expect(await (await app.request("/admin/account", { headers: { cookie: next.cookie } })).text()).toContain("main method is your passkey, with your authenticator app as a backup");
      const both = await signIn("lee", "lees own password");
      const bothPage = await (await app.request("/admin/two-factor", { headers: { cookie: both.cookie } })).text();
      expect(bothPage.indexOf("Use passkey")).toBeLessThan(bothPage.indexOf('name="code"'));
      expect((await post("/admin/account/main-method", next.cookie, { method: "code" })).status).toBe(303);
      const codeFirst = await (await app.request("/admin/two-factor", { headers: { cookie: both.cookie } })).text();
      expect(codeFirst).toContain("Use a passkey instead");
      expect(codeFirst.indexOf('name="code"')).toBeLessThan(codeFirst.indexOf("Use a passkey instead"));

      // With two methods either can go, but not both.
      expect((await post(`/admin/account/passkeys/${key.id}/delete`, next.cookie)).status).toBe(303);
      expect((await post("/admin/account/two-factor/remove", next.cookie)).status).toBe(400);
      expect(await db.get("SELECT COUNT(*) AS n FROM officer_passkeys")).toEqual({ n: 0 });

      // The main admin's reset clears passkeys too.
      const key2 = await fakePasskey();
      const o2 = await (await json("/admin/account/passkeys/options", next.cookie)).json();
      expect((await json("/admin/account/passkeys", next.cookie, key2.create(o2.challenge))).status).toBe(200);
      expect((await post("/admin/officers/lee/two-factor-off", admin)).status).toBe(303);
      expect(await db.get("SELECT COUNT(*) AS n FROM officer_passkeys")).toEqual({ n: 0 });
    });

    it("signs in with a passkey alone, with no user name or password", async () => {
      const { cookie: admin } = await officer();
      const temp = tempFrom(await (await post("/admin/officers", admin, { name: "Pat Chancellor", username: "pat" })).text());
      const { cookie } = await signIn("pat", temp);
      await post("/admin/account/password", cookie, { password: "pats own password", again: "pats own password" });
      // A request from the signed-out sign-in page: its cookie holds the request, so it works once, in this browser.
      const json = (path: string, ck: string, body: unknown = {}) =>
        app.request(`https://app.example.test${path}`, {
          method: "POST", headers: { cookie: ck, "content-type": "application/json", "x-forwarded-for": "10.2.0.1" }, body: JSON.stringify(body),
        });
      const start = async () => {
        const res = await json("/admin/passkey/options", "");
        return { opts: await res.json(), cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
      };

      const page = await (await app.request("/admin/sign-in")).text();
      expect(page).toContain("Sign in with a passkey");
      expect(page).toContain('autocomplete="username webauthn"');

      // New passkeys are asked to be discoverable, so the browser can offer them without a user name.
      const regOpts = await (await json("/admin/account/passkeys/options", cookie)).json();
      expect(regOpts.authenticatorSelection).toMatchObject({ residentKey: "required", requireResidentKey: true });
      const key = await fakePasskey();
      expect((await json("/admin/account/passkeys", cookie, key.create(regOpts.challenge))).status).toBe(200);

      // The request names no passkeys and asks the passkey to check it's the officer.
      const first = await start();
      expect(first.opts).toMatchObject({ rpId: "app.example.test", userVerification: "required" });
      expect(first.opts.allowCredentials).toBeUndefined();
      expect(first.cookie).toMatch(/^ck_passkey=/);
      // Without the request's cookie, or with an unknown passkey, nothing happens.
      expect((await json("/admin/passkey", "", await key.get(first.opts.challenge))).status).toBe(400);
      const unknown = await fakePasskey();
      const second = await start();
      const refused = await json("/admin/passkey", second.cookie, await unknown.get(second.opts.challenge));
      expect(refused.status).toBe(401);
      expect((await refused.json()).error).toContain("add your passkey again on the Account tab");
      // A passkey that only saw a touch isn't enough on its own, nor is another officer's user handle.
      const third = await start();
      expect((await json("/admin/passkey", third.cookie, await key.get(third.opts.challenge, { verified: false }))).status).toBe(401);
      const fourth = await start();
      expect((await json("/admin/passkey", fourth.cookie, await key.get(fourth.opts.challenge, { userHandle: userHandle("officer") }))).status).toBe(401);

      // The right passkey signs in fully: no password, no second step.
      const fifth = await start();
      const answer = await key.get(fifth.opts.challenge, { userHandle: userHandle("pat") });
      const done = await json("/admin/passkey", fifth.cookie, answer);
      expect(await done.json()).toEqual({ redirect: "/admin" });
      const session = done.headers.get("set-cookie")!.split(/,(?=\s*ck_)/).map((c) => c.trim().split(";")[0]).find((c) => c.startsWith("ck_officer="))!;
      expect((await app.request("/admin", { headers: { cookie: session } })).status).toBe(200);
      expect(await db.get("SELECT detail FROM activity_log WHERE kind = 'sign-in' ORDER BY id DESC LIMIT 1")).toEqual({ detail: "With the passkey Test key, no password" });
      // The request is used up: the same answer can't sign in again.
      expect((await json("/admin/passkey", fifth.cookie, answer)).status).toBe(400);
      // A request that waited too long has run out.
      const late = await start();
      vi.setSystemTime(Date.now() + 6 * 60_000);
      expect((await json("/admin/passkey", late.cookie, await key.get(late.opts.challenge))).status).toBe(400);
      // Once the officer is removed, the passkey no longer signs in.
      await post("/admin/officers/pat/delete", admin);
      const gone = await start();
      expect((await json("/admin/passkey", gone.cookie, await key.get(gone.opts.challenge))).status).toBe(401);
    });
  });

  it("matches authenticator codes from RFC 6238", () => {
    // RFC 6238 test secret "12345678901234567890" (SHA-1) at 59 s gives 94287082; the 6-digit code is its last six.
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(totpCode(secret, Math.floor(59 / 30))).toBe("287082");
    expect(totpCode(secret, Math.floor(1111111109 / 30))).toBe("081804");
  });

  it("officer sessions run out after 12 hours, even while in use", async () => {
    const { cookie } = await officer();
    const start = Date.now();
    // A page every 20 minutes keeps the session going...
    for (let t = 20; t < 12 * 60; t += 20) {
      vi.setSystemTime(start + t * 60_000);
      expect((await app.request("/admin", { headers: { cookie } })).status).toBe(200);
    }
    // ...but not past 12 hours from sign-in.
    vi.setSystemTime(start + 12 * 3600 * 1000 + 1000);
    expect((await app.request("/admin", { headers: { cookie } })).status).toBe(303);
  });

  it("signs an officer out after 30 minutes without activity", async () => {
    const { cookie } = await officer();
    const start = Date.now();
    vi.setSystemTime(start + 29 * 60_000);
    expect((await app.request("/admin/roster", { headers: { cookie } })).status).toBe(200);
    // 29 more minutes is fine, because the last page load counts.
    vi.setSystemTime(start + 58 * 60_000);
    expect((await app.request("/admin", { headers: { cookie } })).status).toBe(200);
    vi.setSystemTime(start + 88 * 60_000 + 1000);
    const idle = await app.request("/admin", { headers: { cookie } });
    expect(idle.status).toBe(303);
    expect(idle.headers.get("location")).toBe("/admin/sign-in?expired=1");
    expect(idle.headers.get("set-cookie")).toMatch(/Max-Age=0/i);
    expect(await (await app.request("/admin/sign-in?expired=1")).text()).toContain("without activity");
    expect(await db.get("SELECT COUNT(*) AS n FROM admin_sessions")).toEqual({ n: 0 });
    // Coming back later doesn't revive it.
    expect((await app.request("/admin", { headers: { cookie } })).status).toBe(303);
  });

  it("registers iPhone and Android devices for notifications", async () => {
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      app.request("/api/devices", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    expect((await post({ token: "AB".repeat(32) })).status).toBe(204);
    expect((await post({ platform: "ios", token: "not-hex" })).status).toBe(400);
    const { token } = await (await verify("1000001", "Sample")).json();
    const fcmToken = "fcm_Token-123:APA91b" + "x".repeat(120);
    expect((await post({ platform: "android", token: fcmToken }, { authorization: `Bearer ${token}` })).status).toBe(204);
    expect((await post({ platform: "android", token: "short" })).status).toBe(400);
    expect((await post({ platform: "windows", token: fcmToken })).status).toBe(400);
    const rows = await db.all<{ token: string; platform: string; member_number: string | null }>("SELECT token, platform, member_number FROM app_devices ORDER BY platform");
    expect(rows).toEqual([
      { token: fcmToken, platform: "android", member_number: "1000001" },
      { token: "ab".repeat(32), platform: "ios", member_number: null },
    ]);
  });

  it("sends a message to some members, pins it, counts who opened it, reminds them of its event and shows its picture", async () => {
    const { cookie } = await officer();
    const post = (body: string, path = "/admin/messages") =>
      app.request(path, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body });
    const picture = await addLibraryPicture(db, "Fish fry", "image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    // The council meeting on the test calendar: Dec 17, 2026 at 7:00 PM in Chicago.
    const meeting = Date.parse("2026-12-18T01:00:00Z") / 1000;

    const form = await (await app.request("/admin/messages", { headers: { cookie } })).text();
    expect(form).toContain(`<option value="${meeting}|Monthly Council Meeting">`);
    expect(form).toContain('name="audience_group"');
    expect(form).toContain(`<option value="${picture}">Fish fry</option>`);

    const event = encodeURIComponent(`${meeting}|Monthly Council Meeting`);
    expect(decodeURIComponent((await post(`title=Sir+Knights&body=Meet+early&audience_degree=4&pinned=1&picture_id=${picture}&reminder_event=${event}&reminder_offset=86400`)).headers.get("location")!))
      .toContain("Message posted");
    await post("title=Everyone&body=Hello");
    expect(decodeURIComponent((await post("title=Bad&body=Event&reminder_event=12345|Nope&reminder_offset=86400")).headers.get("location")!)).toContain("Pick the event");
    const sk = (await db.get<{ id: number }>("SELECT id FROM messages WHERE title = 'Sir Knights'"))!.id;
    const everyone = (await db.get<{ id: number }>("SELECT id FROM messages WHERE title = 'Everyone'"))!.id;

    // Only a signed-in 4th degree member sees it, pinned at the top, with its picture and event.
    const list = async (token?: string) =>
      (await (await app.request("/api/messages", { headers: token ? { authorization: `Bearer ${token}` } : {} })).json()).messages as
        { id: number; title: string; pinned: boolean; limited: boolean; imageUrl: string | null; event: { title: string; start: string } | null }[];
    const third = (await (await verify("1000001", "Sample")).json()).token;
    const fourth = (await (await verify("1000002", "Example")).json()).token;
    expect((await list()).map((m) => m.title)).toEqual(["Everyone"]);
    expect((await list(third)).map((m) => m.title)).toEqual(["Everyone"]);
    const mine = await list(fourth);
    expect(mine.map((m) => [m.title, m.pinned, m.limited])).toEqual([["Sir Knights", true, true], ["Everyone", false, false]]);
    expect(mine[0].imageUrl).toContain(`/api/display/pictures/${picture}?v=`);
    expect(mine[0].event).toEqual({ title: "Monthly Council Meeting", start: "2026-12-18T01:00:00.000Z" });
    expect(mine[1].imageUrl).toBeNull();

    // Its notifications go only to the phones of matching members who are signed in.
    for (const [token, member] of [["a".repeat(64), "1000002"], ["b".repeat(64), "1000001"], ["c".repeat(64), null]] as const) {
      await db.run("INSERT INTO app_devices (token, member_number, platform, updated_at) VALUES (?, ?, 'ios', 0)", token, member);
    }
    const devices = deviceAudience("degree=4")!;
    expect((await db.all(`SELECT token FROM app_devices WHERE ${devices.sql}`, ...devices.args)).map((r) => r.token)).toEqual(["a".repeat(64)]);
    expect(deviceAudience(null)).toBeUndefined();

    // Opening it counts each phone once, without saying whose.
    const read = (id: number, reader: string) =>
      app.request(`/api/messages/${id}/read`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reader }) });
    const phone = "3f2a9c0e-5b1d-4e8a-9c7b-1a2b3c4d5e6f";
    expect((await read(sk, phone)).status).toBe(204);
    expect((await read(sk, phone)).status).toBe(204);
    expect((await read(sk, "another-phone-0001")).status).toBe(204);
    expect((await read(everyone, phone)).status).toBe(204);
    expect((await read(sk, "1000002")).status).toBe(400);
    expect((await read(999, phone)).status).toBe(404);
    expect(JSON.stringify(await db.all("SELECT * FROM message_reads"))).not.toContain(phone);
    const page = await (await app.request("/admin/messages", { headers: { cookie } })).text();
    expect(page).toContain("Opened on 2 phones");
    expect(page).toContain("Opened on 1 phone<");
    expect(page).toContain(">4th degree</span>");
    expect(page).toContain(">Pinned</span>");
    expect(page).toContain("Reminder Dec 16, 2026, 7:00");

    // Pinning another unpins the first.
    await post("title=Everyone&body=Hello&pinned=1", `/admin/messages/${everyone}`);
    expect((await list(fourth)).map((m) => [m.title, m.pinned])).toEqual([["Everyone", true], ["Sir Knights", false]]);

    // The reminder goes out a day before the meeting, once.
    const dayBefore = meeting - 86400;
    expect(await sendDueReminders(db, noPush, undefined, "America/Chicago", dayBefore - 60)).toEqual({ messages: 0, sent: 0 });
    expect(await sendDueReminders(db, noPush, undefined, "America/Chicago", dayBefore + 60)).toEqual({ messages: 1, sent: 0 });
    expect(await sendDueReminders(db, noPush, undefined, "America/Chicago", dayBefore + 360)).toEqual({ messages: 0, sent: 0 });
    expect(eventWhen(meeting, dayBefore, "America/Chicago")).toBe("tomorrow at 7:00 PM");
    expect(eventWhen(meeting, meeting - 3600, "America/Chicago")).toBe("today at 7:00 PM");
    expect(eventWhen(meeting, meeting - 3 * 86400, "America/Chicago")).toBe("Thursday, Dec 17 at 7:00 PM");

    // Deleting a message forgets who opened it.
    await post("", `/admin/messages/${sk}/delete`);
    expect(await db.all("SELECT * FROM message_reads WHERE message_id = ?", sk)).toEqual([]);
  });

  it("sends council messages to Android phones through Firebase and forgets dead tokens", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sa = { project_id: "demo-project", client_email: "push@demo-project.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) };
    initConfig({ ...process.env, FCM_SERVICE_ACCOUNT: JSON.stringify(sa) });
    resetFcmToken();
    try {
      const calls: { url: string; body: string }[] = [];
      const googleFetch = async (url: string, init?: RequestInit) => {
        const body = String(init?.body ?? "");
        calls.push({ url, body });
        if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "access-1", expires_in: 3600 });
        const t = JSON.parse(body).message.token as string;
        if (t.startsWith("dead")) return Response.json({ error: { code: 404, status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }, { status: 404 });
        return Response.json({ name: "projects/demo-project/messages/1" });
      };
      app = createApp(db, { fetchText, googleFetch });
      const reg = (t: string) => app.request("/api/devices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ platform: "android", token: t }) });
      await reg("live" + "a".repeat(40));
      await reg("dead" + "b".repeat(40));

      const auth = { cookie: (await officer()).cookie, "content-type": "application/x-www-form-urlencoded" };
      const res = await app.request("/admin/messages", { method: "POST", headers: auth, body: "title=Fish+Fry&body=Friday+at+5&push=1" });
      expect(decodeURIComponent(res.headers.get("location")!)).toContain("Notified 1 phone(s)");

      const [tokenCall, ...sends] = calls;
      const assertion = new URLSearchParams(tokenCall.body).get("assertion")!;
      const [h, p, sig] = assertion.split(".");
      expect(JSON.parse(Buffer.from(p, "base64url").toString())).toMatchObject({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging" });
      expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);

      expect(sends).toHaveLength(2);
      expect(sends[0].url).toBe("https://fcm.googleapis.com/v1/projects/demo-project/messages:send");
      const msg = JSON.parse(sends.find((c) => c.body.includes("live"))!.body).message;
      expect(msg.data).toMatchObject({ title: "Fish Fry", body: "Friday at 5", kind: "message" });
      expect(typeof msg.data.messageId).toBe("string");
      expect((await db.all("SELECT token FROM app_devices WHERE platform = 'android'")).map((r) => r.token)).toEqual(["live" + "a".repeat(40)]);

      // A scheduled message's notification waits for its active time, goes out once, and is dropped if a day late.
      calls.length = 0;
      await app.request("/admin/messages", { method: "POST", headers: auth, body: "title=Rosary&body=Tonight&active_at=2026-12-12T18:00&push=1" });
      await app.request("/admin/messages", { method: "POST", headers: auth, body: "title=Quiet&body=No+bell&active_at=2026-12-12T18:00" });
      await app.request("/admin/messages", { method: "POST", headers: auth, body: "title=Missed&body=Old&active_at=2026-12-11T12:30&push=1" });
      expect(calls.filter((c) => c.url.includes("messages:send"))).toHaveLength(0);
      const later = Math.floor(new Date("2026-12-13T00:01:00Z").getTime() / 1000);
      expect(await sendDueNotifications(db, noPush, googleFetch, later)).toEqual({ messages: 1, sent: 1 });
      expect(JSON.parse(calls.find((c) => c.url.includes("messages:send"))!.body).message.data.title).toBe("Rosary");
      expect(await sendDueNotifications(db, noPush, googleFetch, later + 300)).toEqual({ messages: 0, sent: 0 });
    } finally {
      initConfig(process.env);
      resetFcmToken();
    }
  });

  it("issues Google Wallet cards and updates the saved ones when the roster changes", async () => {
    const { token: unconfigured } = await (await verify("1000001", "Sample")).json();
    expect((await (await app.request("/api/config")).json()).googleWalletEnabled).toBe(false);
    expect((await app.request("/api/members/google-wallet", { headers: { authorization: `Bearer ${unconfigured}` } })).status).toBe(503);

    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sa = { client_email: "wallet@demo-project.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) };
    const issuer = "3388000000000000000";
    initConfig({ ...process.env, GOOGLE_WALLET_ISSUER_ID: issuer, GOOGLE_WALLET_SERVICE_ACCOUNT: JSON.stringify(sa) });
    resetFcmToken();
    try {
      const calls: { url: string; method: string; body: string }[] = [];
      // A small stand-in for the Wallet API: classes and objects by ID.
      const stored = new Map<string, Record<string, unknown>>();
      let denied = false;
      const googleFetch = async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        calls.push({ url, method, body: String(init?.body ?? "") });
        if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "wallet-1", expires_in: 3600 });
        if (denied) return Response.json({ error: { code: 403, message: "The caller does not have permission" } }, { status: 403 });
        const m = url.match(/^https:\/\/walletobjects\.googleapis\.com\/walletobjects\/v1\/(genericClass|genericObject)(?:\/(.+))?$/);
        if (!m) return new Response("unexpected", { status: 500 });
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        const key = `${m[1]}/${m[2] ? decodeURIComponent(m[2]) : body.id}`;
        if (method === "POST" && stored.has(key)) return Response.json({ error: { code: 409, message: "exists" } }, { status: 409 });
        if (method === "PUT" && !stored.has(key)) return Response.json({ error: { code: 404, message: "not found" } }, { status: 404 });
        stored.set(key, body);
        return Response.json(body);
      };
      app = createApp(db, { fetchText, googleFetch });
      expect((await (await app.request("/api/config")).json()).googleWalletEnabled).toBe(true);

      const unpaid = await (await verify("1000003", "OTesting")).json();
      expect(unpaid.token).toBeUndefined();

      const { token } = await (await verify("1000002", "Example")).json();
      const res = await app.request("/api/members/google-wallet", { headers: { authorization: `Bearer ${token}` } });
      expect(res.status).toBe(200);
      const { url } = await res.json();
      expect(url.startsWith("https://pay.google.com/gp/v/save/")).toBe(true);
      const [h, p, sig] = url.slice("https://pay.google.com/gp/v/save/".length).split(".");
      expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
      const jwt = JSON.parse(Buffer.from(p, "base64url").toString());
      expect(jwt).toMatchObject({ iss: sa.client_email, aud: "google", typ: "savetowallet", origins: ["https://app.example.test"] });
      // The class and cards are created at Google first; the link only names the cards.
      expect(stored.get(`genericClass/${issuer}.council_6540_membership`)).toMatchObject({ multipleDevicesAndHoldersAllowedStatus: "ONE_USER_ALL_DEVICES" });
      const rows = await db.all<{ serial: string; kind: string; google_saved: number }>("SELECT serial, kind, google_saved FROM passes WHERE member_number = '1000002' ORDER BY kind DESC");
      expect(jwt.payload).toEqual({ genericObjects: rows.map((r) => ({ id: `${issuer}.${r.serial}` })) });
      const council = stored.get(`genericObject/${issuer}.${rows[0].serial}`)!;
      const assembly = stored.get(`genericObject/${issuer}.${rows[1].serial}`) as { textModulesData: unknown[]; logo: { sourceUri: { uri: string } } };
      expect(rows.map((r) => r.google_saved)).toEqual([1, 1]);
      expect(council).toMatchObject({
        classId: `${issuer}.council_6540_membership`,
        state: "ACTIVE",
        header: { defaultValue: { value: "Peter Example Jr." } },
        hexBackgroundColor: "#f4f4f6",
        validTimeInterval: { end: { date: "2026-12-31T23:59:59-06:00" } },
        barcode: { type: "QR_CODE", value: `https://app.example.test/v/${rows[0].serial}` },
      });
      // Asking again updates the cards rather than failing because they exist.
      expect((await app.request("/api/members/google-wallet", { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
      expect(assembly.textModulesData[1]).toEqual({ id: "row2right", header: "ASSEMBLY NO", body: "1234" });
      expect(assembly.logo.sourceUri.uri).toBe("https://app.example.test/wallet/google/assembly/logo.png");
      const logo = await app.request("/wallet/google/assembly/logo.png");
      expect(logo.headers.get("content-type")).toBe("image/png");
      expect((await app.request("/wallet/google/other/logo.png")).status).toBe(404);

      // A card removed at Google is no longer sent after the next roster change.
      stored.delete(`genericObject/${issuer}.${rows[1].serial}`);
      const syncFrom = calls.length;

      // The Financial Secretary records 2027 dues: the saved cards are updated at Google.
      const roster = fx("roster.csv").replace("1000002,Peter,,Example,Jr.,4,6540,1234,2026", "1000002,Peter,,Example,Jr.,4,6540,1234,2027");
      const sync = await (await app.request("/admin/roster/sync", { method: "POST", headers: { authorization: "Bearer test-sync-token" }, body: roster })).json();
      expect(sync.googleWalletUpdates).toBe(1);
      const puts = calls.slice(syncFrom).filter((c) => c.method === "PUT");
      expect(puts.map((c) => c.url).sort()).toEqual(rows.map((r) => `https://walletobjects.googleapis.com/walletobjects/v1/genericObject/${issuer}.${r.serial}`).sort());
      expect(JSON.parse(puts.find((c) => c.body.includes("COUNCIL NO"))!.body).textModulesData[2].body).toBe("December 31, 2027");
      const tokenCall = calls.find((c) => c.url === "https://oauth2.googleapis.com/token")!;
      const claims = JSON.parse(Buffer.from(new URLSearchParams(tokenCall.body).get("assertion")!.split(".")[1], "base64url").toString());
      expect(claims.scope).toBe("https://www.googleapis.com/auth/wallet_object.issuer");
      // The card Google didn't know is no longer sent.
      expect((await db.all<{ google_saved: number }>("SELECT google_saved FROM passes WHERE member_number = '1000002' ORDER BY kind DESC")).map((r) => r.google_saved)).toEqual([1, 0]);

      // /card on an Android phone goes straight to Google Wallet.
      const card = await app.request("/card", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Mozilla/5.0 (Linux; Android 16; Pixel 10)", "x-forwarded-for": "10.0.1.1" },
        body: "memberNumber=1000001&lastName=Sample",
      });
      expect(card.status).toBe(303);
      expect(card.headers.get("location")!.startsWith("https://pay.google.com/gp/v/save/")).toBe(true);

      // When Google turns the server down (say the service account can't use the issuer), the app hears why.
      denied = true;
      const refused = await app.request("/api/members/google-wallet", { headers: { authorization: `Bearer ${token}` } });
      expect(refused.status).toBe(502);
      expect(await refused.json()).toEqual({ error: "google_wallet_error", message: "Google Wallet said: The caller does not have permission" });
    } finally {
      initConfig(process.env);
      resetFcmToken();
    }
  });

  it("tells dead Firebase tokens from other errors", () => {
    expect(fcmTokenIsDead(404, "")).toBe(true);
    expect(fcmTokenIsDead(400, JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "The registration token is not a valid FCM registration token" } }))).toBe(true);
    expect(fcmTokenIsDead(400, JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "Invalid JSON payload" } }))).toBe(false);
    expect(fcmTokenIsDead(503, "unavailable")).toBe(false);
  });

  describe("roster on the dashboard", () => {
    const form = (body: Record<string, string>) => new URLSearchParams(body).toString();
    const post = (path: string, cookie: string, body: Record<string, string> = {}) =>
      app.request(path, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: form(body) });
    const upload = (cookie: string, csv: string, name = "export.csv") => {
      const data = new FormData();
      data.append("file", new File([csv], name, { type: "text/csv" }));
      return app.request("/admin/roster/import", { method: "POST", headers: { cookie }, body: data });
    };
    const history = (n: string) => db.all<{ officer: string; action: string; changes: string }>("SELECT * FROM roster_changes WHERE member_number = ? ORDER BY id", n);
    /** Adds an officer who isn't the main admin and signs them in with two-step verification done. */
    const secondOfficer = async (admin: string) => {
      const added = await post("/admin/officers", admin, { name: "Sam Treasurer", username: "sam" });
      const temp = (await added.text()).match(/Temporary password: <code[^>]*>([a-z0-9-]+)<\/code>/)![1];
      const res = await app.request("https://app.example.test/admin/sign-in", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "10.2.0.1" }, body: form({ user: "sam", password: temp }) });
      const cookie = res.headers.get("set-cookie")!.split(";")[0];
      await post("/admin/account/password", cookie, { password: "sams own password", again: "sams own password" });
      await post("/admin/account/two-factor/start", cookie);
      const secret = (await db.get<{ secret: string }>("SELECT secret FROM officer_two_factor WHERE username = 'sam'"))!.secret;
      expect((await post("/admin/account/two-factor/confirm", cookie, { code: totpCode(secret, totpStep()) })).status).toBe(200);
      return cookie;
    };

    it("lets officers add members, edit them and record dues, with history, and turns off Sync roster", async () => {
      const { cookie: admin } = await officer();
      const sam = await secondOfficer(admin);
      const list = await (await app.request("/admin/roster", { headers: { cookie: sam } })).text();
      expect(list).toContain('href="/admin/roster/new"');
      expect(list).toContain('href="/admin/roster/1000001"');
      expect(list).not.toContain('href="/admin/roster/import"');

      const add = { member_number: "1000009", first_name: "Luke", middle_initial: "", last_name: "Newman", suffix: "", clergy_status: "", degree: "1",
        council_number: "6540", assembly_number: "", dues_paid_through: "2026", recurring_dues: "no", dues_assessment_balance: "", member_type: "",
        member_class: "", first_degree_date: "2026-11-02", fourth_degree_date: "", years_of_service_council: "", years_of_service_assembly: "" };
      expect((await post("/admin/roster/new", sam, { ...add, member_number: "1000001" })).status).toBe(400);
      expect((await post("/admin/roster/new", sam, { ...add, degree: "7" })).status).toBe(400);
      const added = await post("/admin/roster/new", sam, add);
      expect(added.status).toBe(303);
      expect(added.headers.get("location")).toMatch(/^\/admin\/roster\/1000009\?ok=/);
      expect(await getMember(db, "1000009")).toMatchObject({ lastName: "Newman", degree: 1, firstDegreeDate: "2026-11-02", active: true });
      expect((await history("1000009"))[0]).toMatchObject({ officer: "sam", action: "add" });

      // Sync roster from the Membership repo is off now, so it can't undo the dashboard.
      const sync = await app.request("/admin/roster/sync", { method: "POST", headers: { authorization: "Bearer test-sync-token" }, body: fx("roster.csv") });
      expect(sync.status).toBe(409);
      expect(await getMember(db, "1000009")).toBeDefined();

      const page = await (await app.request("/admin/roster/1000001", { headers: { cookie: sam } })).text();
      expect(page).toContain('name="first_name" value="John"');
      expect(page).not.toContain("/admin/roster/1000001/inactive");
      await db.run("INSERT INTO passes (serial, member_number, kind, auth_token, updated_at) VALUES ('s1', '1000001', 'council', 't', 1)");
      const edited = await post("/admin/roster/1000001", sam, { ...add, member_number: "", first_name: "Jon", degree: "3", dues_paid_through: "2026", first_degree_date: "" });
      expect(edited.status).toBe(303);
      const jon = (await getMember(db, "1000001"))!;
      expect(jon).toMatchObject({ firstName: "Jon", memberNumber: "1000001", recurringDues: false, active: true });
      expect((await db.get<{ updated_at: number }>("SELECT updated_at FROM passes WHERE serial = 's1'"))!.updated_at).toBeGreaterThan(1);
      const edit = (await history("1000001")).at(-1)!;
      expect(edit.action).toBe("edit");
      expect(JSON.parse(edit.changes)).toContainEqual({ field: "first_name", before: "John", after: "Jon" });

      expect((await post("/admin/roster/1000001/dues", sam, { year: "2027" })).status).toBe(303);
      expect((await getMember(db, "1000001"))!.duesPaidThrough).toBe(2027);
      expect((await history("1000001")).at(-1)!.action).toBe("dues");

      // Only the main admin marks a member inactive.
      expect((await post("/admin/roster/1000001/inactive", sam)).status).toBe(403);
      expect((await post("/admin/roster/1000001/inactive", admin)).status).toBe(303);
      expect((await getMember(db, "1000001"))!.active).toBe(false);
      expect((await post("/admin/roster/1000001/active", admin)).status).toBe(303);
      expect((await getMember(db, "1000001"))!.active).toBe(true);

      const changes = await (await app.request("/admin/roster/changes", { headers: { cookie: sam } })).text();
      expect(changes).toContain("Sam Treasurer");
      expect(changes).toContain("Recorded dues");

      const csv = await app.request("/admin/roster.csv", { headers: { cookie: sam } });
      expect(csv.headers.get("content-type")).toContain("text/csv");
      const back = parseRoster(await csv.text());
      expect(back.errors).toEqual([]);
      expect(back.members.find((m) => m.memberNumber === "1000009")).toEqual(await getMember(db, "1000009"));
      expect((await app.request("/admin/roster.csv")).status).toBe(303);
    });

    it("keeps members waiting for a number and moves them onto the roster", async () => {
      const { cookie: admin } = await officer();
      const sam = await secondOfficer(admin);
      expect((await post("/admin/roster/pending/new", sam, { first_name: "", last_name: "X" })).status).toBe(400);
      expect((await post("/admin/roster/pending/new", sam, { first_name: "Mark", last_name: "Waiting", degree: "1", dues_paid_through: "2027", recurring_dues: "yes", note: "Took First Degree Dec 1" })).status).toBe(303);
      const { id } = (await db.get<{ id: number }>("SELECT id FROM pending_members"))!;
      expect(await (await app.request("/admin/roster", { headers: { cookie: sam } })).text()).toContain("Mark Waiting");
      expect(await (await app.request("/admin/pending.csv", { headers: { cookie: sam } })).text()).toContain("Mark,,Waiting,,1,2027,yes,Took First Degree Dec 1");
      expect((await post(`/admin/roster/pending/${id}/remove`, sam)).status).toBe(403);

      expect((await post(`/admin/roster/pending/${id}/number`, sam, { member_number: "1000002" })).status).toBe(400);
      const moved = await post(`/admin/roster/pending/${id}/number`, sam, { member_number: "1000010" });
      expect(moved.status).toBe(303);
      expect(await getMember(db, "1000010")).toMatchObject({ firstName: "Mark", lastName: "Waiting", duesPaidThrough: 2027, recurringDues: true, active: true });
      expect(await db.get("SELECT COUNT(*) AS n FROM pending_members")).toEqual({ n: 0 });
      expect((await verify("1000010", "Waiting")).status).toBe(200);
    });

    it("imports the KofC export with a preview, matching on member number and dropping addresses", async () => {
      const { cookie: admin } = await officer();
      const sam = await secondOfficer(admin);
      const exportCsv = [
        "Member Number,First Name,Middle Name,Last Name,Suffix,Degree,Council,Member Type,1st Degree Date,Years of Service,Address,Phone",
        "1000001,John,Quincy,Sample,,4th,6540,I,05/02/1998,12,1 Main St,555-0100",
        "1000002,Peter,,Example,Jr.,4,6540,,,,,",
        "1000011,New,,Knight,,Third Degree,6540,A,11/02/2026,0,2 Elm St,555-0101",
      ].join("\n");
      expect((await upload(sam, exportCsv)).status).toBe(403);
      const up = await upload(admin, exportCsv);
      expect(up.status).toBe(303);
      const previewUrl = up.headers.get("location")!;
      const preview = await (await app.request(previewUrl, { headers: { cookie: admin } })).text();
      expect(preview).toContain("Address, Phone");
      expect(preview).toMatch(/<strong>1<\/strong><div class="muted">new<\/div>/);
      expect(preview).toContain("New Knight");
      expect(preview).toContain("O&#39;Testing"); // on the roster but not in the file
      expect(preview).toContain("added as behind on dues");
      // Nothing is saved before Apply.
      expect(await getMember(db, "1000011")).toBeUndefined();
      expect(await db.get("SELECT COUNT(*) AS n FROM roster_changes WHERE action = 'import'")).toEqual({ n: 0 });

      expect((await post(`${previewUrl}/apply`, admin)).status).toBe(303);
      expect(await getMember(db, "1000001")).toMatchObject({ degree: 4, middleInitial: "Q", memberType: "I", firstDegreeDate: "1998-05-02", yearsOfServiceCouncil: 12, assemblyNumber: "0000" });
      expect(await getMember(db, "1000011")).toMatchObject({ degree: 3, duesPaidThrough: 2025, active: true });
      expect((await getMember(db, "1000003"))!.active).toBe(true); // box left unticked
      expect(JSON.stringify(await db.all("SELECT * FROM members"))).not.toContain("Main St");
      expect(JSON.stringify(await db.all("SELECT * FROM roster_changes"))).not.toContain("Main St");
      expect(await db.get("SELECT COUNT(*) AS n FROM roster_imports")).toEqual({ n: 0 });

      // A file with a mistake shows it and can't be applied.
      const bad = await upload(admin, "Member Number,First Name,Last Name,Degree\n1000001,John,Sample,9\n");
      const badPage = await (await app.request(bad.headers.get("location")!, { headers: { cookie: admin } })).text();
      expect(badPage).toContain("degree must be 1, 2, 3 or 4");
      expect(badPage).not.toContain("/apply");
    });

    it("reads the billing extract, where Dues Paid Through is a full date", async () => {
      const { cookie: admin } = await officer();
      const billing = [
        "Membership Number,Prefix,First Name,Middle Name,Last Name,Suffix,Billing Status,Member Class,Assembly Number,Dues Paid Through,Dues Assessment Balance",
        "1000001,Mr.,John,Q,Sample,,Active,R,0000,12-31-2027,0.00",
        "1000003,Mr.,Pat,,O'Testing,,Active,L,,12/31/2026,0.00",
      ].join("\n");
      const up = await upload(admin, billing, "billing.csv");
      const preview = await (await app.request(up.headers.get("location")!, { headers: { cookie: admin } })).text();
      expect(preview).not.toContain("must be a year");
      expect(preview).not.toContain("Mr. John");
      expect((await post(`${up.headers.get("location")!}/apply`, admin)).status).toBe(303);
      expect(await getMember(db, "1000001")).toMatchObject({ duesPaidThrough: 2027, clergyTitle: "" });
      // Honorary Life is kept paid through next year, whatever the billing office's file says.
      expect(await getMember(db, "1000003")).toMatchObject({ duesPaidThrough: 2027, memberClass: "L", duesAssessmentBalance: 0 });
    });

    it("keeps the roster's paid-through year when the billing extract leaves Dues Paid Through blank", async () => {
      const { cookie: admin } = await officer();
      const billing = [
        "Membership Number,Prefix,First Name,Middle Name,Last Name,Suffix,Billing Status,Member Class,Assembly Number,Dues Paid Through,Dues Assessment Balance",
        "1000001,,John,Q,Sample,,1st Notice,R,,,120.0",
      ].join("\n");
      const up = await upload(admin, billing, "billing.csv");
      const preview = await (await app.request(up.headers.get("location")!, { headers: { cookie: admin } })).text();
      expect(preview).not.toContain("must be a year");
      expect((await post(`${up.headers.get("location")!}/apply`, admin)).status).toBe(303);
      expect(await getMember(db, "1000001")).toMatchObject({ duesPaidThrough: 2026, duesAssessmentBalance: 120 });
    });

    it("reads the fraternal extract's years of service and raises each degree to his highest degree date", async () => {
      const { cookie: admin } = await officer();
      const fraternal = [
        "Membership Number,Prefix,First Name,Middle Name,Last Name,Suffix,Member Type,Member Class,1st Degree Date,2nd Degree Date,3rd Degree Date,4th Degree Date,Years of Continuous Service - Council,Proposer Name,Assembly Number,Years of Continuous Service - Assembly",
        "1000001,Mr.,John,Q,Sample,,I,R,05-02-1998,06-01-1998,07-01-1998,09-24-2023,27,Someone,0000,3",
        "1000002,Mr.,Peter,,Example,Jr.,A,R,01-10-1990,,,,35,,1234,",
        "1000003,Mr.,Paul,M,O'Testing,,A,R,03-01-2024,04-01-2024,05-01-2024,,2,,,",
        "1000012,Mr.,New,,Knight,,A,R,11-02-2026,12-01-2026,,,0,,,",
      ].join("\n");
      const up = await upload(admin, fraternal, "fraternal.csv");
      const previewUrl = up.headers.get("location")!;
      const preview = await (await app.request(previewUrl, { headers: { cookie: admin } })).text();
      expect(preview).toContain("Proposer Name");
      expect(preview).not.toContain("2nd Degree Date");
      expect(preview).not.toContain("Years of Continuous Service");
      expect(preview).not.toContain("must be");
      expect((await post(`${previewUrl}/apply`, admin)).status).toBe(303);
      expect(await getMember(db, "1000001")).toMatchObject({ degree: 4, fourthDegreeDate: "2023-09-24", yearsOfServiceCouncil: 27, yearsOfServiceAssembly: 3 });
      // A missing date never lowers a degree: Peter stays Fourth Degree.
      expect(await getMember(db, "1000002")).toMatchObject({ degree: 4, yearsOfServiceCouncil: 35, yearsOfServiceAssembly: null });
      expect(await getMember(db, "1000003")).toMatchObject({ degree: 3, yearsOfServiceCouncil: 2 });
      expect(await getMember(db, "1000012")).toMatchObject({ degree: 2, yearsOfServiceCouncil: 0 });
    });

    it("builds no new date formatters on a repeat visit to the Overview, which kept it over the Worker's CPU limit", async () => {
      const { cookie } = await officer();
      await app.request("/admin", { headers: { cookie } });
      const Real = Intl.DateTimeFormat;
      let built = 0;
      const Counting = function (this: unknown, ...args: ConstructorParameters<typeof Intl.DateTimeFormat>) { built++; return new Real(...args); } as unknown as typeof Intl.DateTimeFormat;
      Counting.supportedLocalesOf = Real.supportedLocalesOf;
      Intl.DateTimeFormat = Counting;
      try {
        expect((await app.request("/admin", { headers: { cookie } })).status).toBe(200);
      } finally {
        Intl.DateTimeFormat = Real;
      }
      expect(built).toBe(0);
    });

    it("shows Regular in the Class column", async () => {
      const { cookie } = await officer();
      const john = (await getMember(db, "1000001"))!;
      expect((await post("/admin/roster/1000001", cookie, { ...memberToRow(john), member_class: "R" })).status).toBe(303);
      const list = await (await app.request("/admin/roster", { headers: { cookie } })).text();
      expect(list).toContain("<td>Regular</td>");
      expect(list).not.toContain("<td>R</td>");
      expect(await (await app.request("/admin/roster?class=Regular", { headers: { cookie } })).text()).toContain('href="/admin/roster/1000001"');
    });

    it("keeps Honorary Life members paid through next year, and moves them on when the year turns", async () => {
      const { cookie } = await officer();
      await db.run("INSERT INTO passes (serial, member_number, kind, auth_token, updated_at) VALUES ('pj', '1000003', 'council', 't', 1)");
      // Set to Honorary Life: balance $0 and paid through next year, whatever was typed. No flag to check him.
      const pj = (await getMember(db, "1000003"))!; // paid through 2025
      expect((await post("/admin/roster/1000003", cookie, { ...memberToRow(pj), member_class: "L", dues_assessment_balance: "25.00" })).status).toBe(303);
      expect(await getMember(db, "1000003")).toMatchObject({ memberClass: "L", duesPaidThrough: 2027, duesAssessmentBalance: 0 });
      expect(await (await app.request("/admin/roster", { headers: { cookie } })).text()).not.toContain("Check Honorary Life");
      expect(await (await app.request("/admin", { headers: { cookie } })).text()).not.toContain("Honorary Life member");
      expect(await (await app.request("/admin/roster/1000003", { headers: { cookie } })).text()).not.toContain("Check with the billing office");
      // His card runs to the end of next year.
      expect(cardValidUntil((await getMember(db, "1000003"))!).toISOString()).toBe(cardValidUntil({ duesPaidThrough: 2027 }).toISOString());

      // Recurring dues: the paid-through year he's given stays, and so does the balance.
      const john = (await getMember(db, "1000001"))!; // paid through 2026
      expect((await post("/admin/roster/1000001", cookie, { ...memberToRow(john), recurring_dues: "yes", dues_assessment_balance: "10.00" })).status).toBe(303);
      expect(await getMember(db, "1000001")).toMatchObject({ recurringDues: true, duesPaidThrough: 2026, duesAssessmentBalance: 10 });

      // Nothing to do until the year turns.
      expect((await keepCardsPaidAhead(db, noPush)).updated).toBe(0);

      // Jan 1: Honorary Life moves to 2028, the change is in the history, his card is refreshed. Recurring stays at
      // 2026 until the payment is recorded, with his card still good and him not listed as behind.
      vi.setSystemTime(new Date("2027-01-01T12:00:00Z"));
      const r = await keepCardsPaidAhead(db, noPush);
      expect(r.changed).toEqual(["1000003"]);
      expect((await getMember(db, "1000003"))!.duesPaidThrough).toBe(2028);
      expect((await history("1000003")).at(-1)).toMatchObject({ officer: "dues-rules", action: "dues" });
      expect((await db.get<{ updated_at: number }>("SELECT updated_at FROM passes WHERE serial = 'pj'"))!.updated_at).toBeGreaterThan(1);
      expect((await getMember(db, "1000001"))!.duesPaidThrough).toBe(2026);
      expect(duesCurrent((await getMember(db, "1000001"))!)).toBe(true);
      expect(await (await app.request("/admin/roster?group=behind", { headers: { cookie } })).text()).not.toContain('href="/admin/roster/1000001"');
      expect((await keepCardsPaidAhead(db, noPush)).updated).toBe(0);

      // A member on neither is left alone.
      expect((await getMember(db, "1000002"))!.duesPaidThrough).toBeLessThan(2028);
    });

    it("puts back, once, the paid-through years the nightly check moved ahead for recurring dues", async () => {
      const moved = (n: string, at: number) => db.run(
        "INSERT INTO roster_changes (at, officer, officer_name, action, member_number, name, changes) VALUES (?, 'dues-rules', 'Paid ahead automatically', 'dues', ?, 'x', ?)",
        at, n, JSON.stringify([{ field: "dues_paid_through", before: "2026", after: "2027" }]));
      await db.run("UPDATE members SET recurring_dues = 1, dues_paid_through = 2027 WHERE member_number IN ('1000001', '1000002')");
      const t = Math.floor(Date.now() / 1000);
      await moved("1000001", t + 1);
      await moved("1000002", t + 1);
      // An officer recorded 1000002's 2027 dues after that, so his stays.
      await db.run("INSERT INTO roster_changes (at, officer, officer_name, action, member_number, name, changes) VALUES (?, 'sam', 'Sam', 'dues', '1000002', 'x', ?)",
        t + 2, JSON.stringify([{ field: "dues_paid_through", before: "2027", after: "2027" }]));
      await db.run("INSERT INTO passes (serial, member_number, kind, auth_token, updated_at) VALUES ('j1', '1000001', 'council', 't', 1)");

      const r = await keepCardsPaidAhead(db, noPush);
      expect(r.changed).toEqual(["1000001"]);
      expect(await getMember(db, "1000001")).toMatchObject({ recurringDues: true, duesPaidThrough: 2026 });
      expect((await getMember(db, "1000002"))!.duesPaidThrough).toBe(2027);
      expect((await db.get<{ updated_at: number }>("SELECT updated_at FROM passes WHERE serial = 'j1'"))!.updated_at).toBeGreaterThan(1);
      // His card is still good through 2027.
      expect(cardValidUntil((await getMember(db, "1000001"))!).toISOString()).toBe(cardValidUntil({ duesPaidThrough: 2027 }).toISOString());

      // Only once: a year moved ahead by hand later isn't put back.
      await db.run("UPDATE members SET dues_paid_through = 2027 WHERE member_number = '1000001'");
      expect((await keepCardsPaidAhead(db, noPush)).updated).toBe(0);
      expect((await getMember(db, "1000001"))!.duesPaidThrough).toBe(2027);
    });

    it("lets an admin choose which tabs an officer can open", async () => {
      const { cookie: admin } = await officer();
      const sam = await secondOfficer(admin);
      // Every tab to start with, and every box ticked on the Officers tab.
      expect(await (await app.request("/admin", { headers: { cookie: sam } })).text()).toContain('href="/admin/roster"');
      const officersPage = await (await app.request("/admin/officers", { headers: { cookie: admin } })).text();
      expect(officersPage).toContain("Tabs they can open");
      expect(officersPage).toContain('name="tab" value="slides" checked');

      const setTabs = (body: string) =>
        app.request("/admin/officers/sam/permissions", { method: "POST", headers: { cookie: admin, "content-type": "application/x-www-form-urlencoded" }, body });
      const said = await setTabs("tabs_shown=1&tab=messages&tab=slides");
      expect(decodeURIComponent(said.headers.get("location")!)).toContain("They can't open Overview, Roster, Settings.");
      expect(await db.get("SELECT hidden_tabs FROM officers WHERE username = 'sam'")).toEqual({ hidden_tabs: "overview,roster,settings" });

      // The dashboard opens on a tab they have, and the others leave the menu and refuse them.
      const home = await app.request("/admin", { headers: { cookie: sam } });
      expect(home.status).toBe(303);
      expect(home.headers.get("location")).toBe("/admin/messages");
      const messages = await (await app.request("/admin/messages", { headers: { cookie: sam } })).text();
      expect(messages).not.toContain('href="/admin/roster"');
      expect(messages).toContain('href="/admin/slides"');
      expect(messages).toContain('href="/admin/account"');
      expect((await app.request("/admin/roster", { headers: { cookie: sam } })).status).toBe(403);
      expect((await app.request("/admin/roster.csv", { headers: { cookie: sam } })).status).toBe(403);
      expect((await app.request("/admin/settings", { headers: { cookie: sam } })).status).toBe(403);
      expect((await post("/admin/roster/new", sam, { member_number: "1000099", first_name: "New", last_name: "Knight", degree: "1", dues_paid_through: "2026" })).status).toBe(403);
      expect((await app.request("/admin/slides", { headers: { cookie: sam } })).status).toBe(200);
      expect((await app.request("/admin/account", { headers: { cookie: sam } })).status).toBe(200);

      // Saving other permissions without the tab boxes keeps their tabs; an admin opens every tab.
      await post("/admin/officers/sam/permissions", admin, { import: "1" });
      expect(await db.get("SELECT hidden_tabs FROM officers WHERE username = 'sam'")).toEqual({ hidden_tabs: "overview,roster,settings" });
      await post("/admin/officers/sam/permissions", admin, { admin: "1" });
      expect((await app.request("/admin/roster", { headers: { cookie: sam } })).status).toBe(200);
      await post("/admin/officers/sam/permissions", admin, { tabs_shown: "1", tab: "overview" });
      expect((await app.request("/admin", { headers: { cookie: sam } })).status).toBe(200);
      expect((await app.request("/admin/slides", { headers: { cookie: sam } })).status).toBe(403);
    });

    it("lets each officer arrange their own Overview: order, widths and hidden cards, with Reset", async () => {
      const { cookie: admin } = await officer();
      const sam = await secondOfficer(admin);
      const reports = async (cookie: string) =>
        [...(await (await app.request("/admin", { headers: { cookie } })).text()).matchAll(/<div class="card report" data-report="(\w+)" data-width="(\d)"( hidden)?>/g)]
          .map((m) => `${m[1]}${m[2] === "1" ? "" : `:${m[2]}`}${m[3] ? " hidden" : ""}`);
      const save = (cookie: string, body: unknown) =>
        app.request("/admin/account/overview-layout", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });

      expect(await reports(sam)).toEqual(["roster", "dues", "milestones", "details", "owes", "app"]);
      expect(await (await app.request("/admin", { headers: { cookie: sam } })).text()).toContain('data-arrange="start"');

      // Unknown cards and widths are dropped; a card the saved order leaves out goes at the end.
      const saved = await save(sam, { order: ["owes", "dues", "nope", "roster"], widths: { owes: 2, app: 3, roster: 9, nope: 2 }, hidden: ["milestones", "nope"] });
      expect(saved.status).toBe(200);
      expect(await reports(sam)).toEqual(["owes:2", "dues", "roster", "milestones hidden", "details", "app:3"]);
      expect(await reports(admin)).toEqual(["roster", "dues", "milestones", "details", "owes", "app"]);

      // A read-only officer arranges their own view too.
      await post("/admin/officers/sam/permissions", admin, { readonly: "1" });
      expect((await save(sam, { order: ["app"], widths: {}, hidden: [] })).status).toBe(200);
      expect((await reports(sam))[0]).toBe("app");
      expect((await save(sam, "not a layout")).status).toBe(200);
      expect((await app.request("/admin/account/overview-layout", { method: "POST", headers: { cookie: sam, "content-type": "application/json" }, body: "{" })).status).toBe(400);

      expect((await save(sam, { reset: true })).status).toBe(200);
      expect(await reports(sam)).toEqual(["roster", "dues", "milestones", "details", "owes", "app"]);
      expect(await db.get("SELECT COUNT(*) AS n FROM officer_layouts WHERE username = 'sam'")).toEqual({ n: 0 });

      // Removing an officer removes their arrangement.
      await save(sam, { order: ["app"] });
      expect((await post("/admin/officers/sam/delete", admin)).status).toBe(303);
      expect(await db.get("SELECT COUNT(*) AS n FROM officer_layouts WHERE username = 'sam'")).toEqual({ n: 0 });
    });

    it("lets an admin make an officer read only: they see everything but can change nothing", async () => {
      const { cookie: admin } = await officer();
      const sam = await secondOfficer(admin);
      const said = await post("/admin/officers/sam/permissions", admin, { readonly: "1", import: "1" });
      expect(decodeURIComponent(said.headers.get("location")!)).toContain("Sam Treasurer is read only now");
      expect(await db.get("SELECT read_only, can_import FROM officers WHERE username = 'sam'")).toEqual({ read_only: 1, can_import: 0 });

      // Every tab and member page is there to read, with the editing controls gone or greyed out.
      const list = await (await app.request("/admin/roster", { headers: { cookie: sam } })).text();
      expect(list).toContain("Your account is read only");
      expect(list).toContain("Sample");
      expect(list).not.toContain('href="/admin/roster/new"');
      expect(list).not.toContain('href="/admin/roster/import"');
      const memberPage = await (await app.request("/admin/roster/1000001", { headers: { cookie: sam } })).text();
      expect(memberPage).toMatch(/<form method="post" action="\/admin\/roster\/1000001"><fieldset disabled class="view-only">/);
      expect(memberPage).toContain('value="Sample"');
      expect(await (await app.request("/admin/messages", { headers: { cookie: sam } })).text()).not.toContain("Send a council message");
      expect((await app.request("/admin", { headers: { cookie: sam } })).status).toBe(200);
      expect((await app.request("/admin/roster.csv", { headers: { cookie: sam } })).status).toBe(200);
      expect((await app.request("/admin/officers", { headers: { cookie: sam } })).status).not.toBe(200);

      // Nothing they send changes anything.
      const before = await getMember(db, "1000001");
      expect((await post("/admin/roster/1000001", sam, { ...memberToRow(before!), first_name: "Changed" })).status).toBe(403);
      expect((await post("/admin/roster/1000001/dues", sam, { year: "2027" })).status).toBe(403);
      expect((await post("/admin/messages", sam, { title: "Hi", body: "There" })).status).toBe(403);
      expect((await post("/admin/roster/new", sam, { member_number: "1000099", first_name: "New", last_name: "Knight", degree: "1", dues_paid_through: "2026" })).status).toBe(403);
      expect(await getMember(db, "1000001")).toEqual(before);
      expect(await getMember(db, "1000099")).toBeUndefined();
      expect(await db.get("SELECT COUNT(*) AS n FROM messages")).toEqual({ n: 0 });

      // Their own account still works.
      const account = await (await app.request("/admin/account", { headers: { cookie: sam } })).text();
      expect(account).not.toContain("fieldset disabled");
      expect((await post("/admin/account/password", sam, { current: "sams own password", password: "sams newer password", again: "sams newer password" })).status).not.toBe(403);

      // Unticked, they can edit again.
      await post("/admin/officers/sam/permissions", admin, {});
      expect((await post("/admin/roster/1000001", sam, { ...memberToRow(before!), first_name: "Changed" })).status).toBe(303);
    });

    it("saves nightly backups, keeps 90 days and restores one through the preview", async () => {
      const files = new Map<string, string>();
      const store: BackupStore = {
        async put(k, b) { files.set(k, b); },
        async get(k) { return files.get(k); },
        async list(prefix) { return [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: files.get(key)!.length })); },
        async delete(keys) { keys.forEach((k) => files.delete(k)); },
      };
      app = createApp(db, { fetchText, backups: store });
      files.set("roster/2026-08-01.csv", "old");
      files.set("roster/2026-10-01.csv", "kept");
      const r = await runBackup(db, store);
      expect(r).toMatchObject({ date: "2026-12-11", members: 4, pending: 0, deleted: 1 });
      expect([...files.keys()].sort()).toEqual(["pending/2026-12-11.csv", "roster/2026-10-01.csv", "roster/2026-12-11.csv"]);
      expect(parseRoster(files.get("roster/2026-12-11.csv")!).members).toHaveLength(4);

      const { cookie: admin } = await officer();
      await db.run("UPDATE members SET last_name = 'Changed' WHERE member_number = '1000001'");
      const page = await (await app.request("/admin/roster/backups", { headers: { cookie: admin } })).text();
      expect(page).toContain("2026-12-11");
      expect(await (await app.request("/admin/roster/backups/2026-12-11/roster.csv", { headers: { cookie: admin } })).text()).toContain("Sample");
      expect((await app.request("/admin/roster/backups/2026-1/roster.csv", { headers: { cookie: admin } })).status).toBe(404);
      const restore = await post("/admin/roster/backups/2026-12-11/restore", admin);
      const previewUrl = restore.headers.get("location")!;
      expect(await (await app.request(previewUrl, { headers: { cookie: admin } })).text()).toContain("Changed");
      await post(`${previewUrl}/apply`, admin);
      expect((await getMember(db, "1000001"))!.lastName).toBe("Sample");
      expect((await history("1000001")).at(-1)!.action).toBe("restore");
    });

    /** Adds an officer and signs them in with their own password and two-step verification done. */
    const readyOfficer = async (by: string, username: string, ip: string) => {
      const added = await post("/admin/officers", by, { name: `Officer ${username}`, username });
      const temp = (await added.text()).match(/Temporary password: <code[^>]*>([a-z0-9-]+)<\/code>/)![1];
      const res = await app.request("https://app.example.test/admin/sign-in", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip }, body: form({ user: username, password: temp }) });
      const cookie = res.headers.get("set-cookie")!.split(";")[0];
      await post("/admin/account/password", cookie, { password: `${username} own password`, again: `${username} own password` });
      await post("/admin/account/two-factor/start", cookie);
      const secret = (await db.get<{ secret: string }>("SELECT secret FROM officer_two_factor WHERE username = ?", username))!.secret;
      expect((await post("/admin/account/two-factor/confirm", cookie, { code: totpCode(secret, totpStep()) })).status).toBe(200);
      return cookie;
    };

    it("makes officers admins, and only an admin can make or change an admin", async () => {
      const { cookie: shared } = await officer();
      const ann = await readyOfficer(shared, "ann", "10.3.0.1");
      const bob = await readyOfficer(shared, "bob", "10.3.0.2");
      await post("/admin/officers/bob/permissions", shared, { manage: "1" });
      expect(await (await app.request("/admin/officers", { headers: { cookie: bob } })).text()).not.toContain('name="admin"');
      // A manager can't make an admin, even by sending the box.
      await post("/admin/officers/ann/permissions", bob, { admin: "1" });
      expect((await db.get<{ is_admin: number }>("SELECT is_admin FROM officers WHERE username = 'ann'"))!.is_admin).toBe(0);

      const made = await post("/admin/officers/ann/permissions", shared, { admin: "1" });
      expect(decodeURIComponent(made.headers.get("location")!)).toContain("is an admin now");
      // An admin has every permission at once.
      expect(await (await app.request("/admin/roster", { headers: { cookie: ann } })).text()).toContain('href="/admin/roster/import"');
      expect((await app.request("/admin/roster/backups", { headers: { cookie: ann } })).status).toBe(200);
      expect((await post("/admin/roster/1000001/inactive", ann)).status).toBe(303);
      expect(await (await app.request("/admin/officers", { headers: { cookie: ann } })).text()).toContain('name="admin"');

      // A manager can't reset, remove or change an admin.
      expect(await (await app.request("/admin/officers", { headers: { cookie: bob } })).text()).toContain("Only an admin can change an admin.");
      await post("/admin/officers/ann/reset", bob);
      await post("/admin/officers/ann/delete", bob);
      await post("/admin/officers/ann/permissions", bob, {});
      expect(await db.get("SELECT is_admin, must_change_password FROM officers WHERE username = 'ann'")).toEqual({ is_admin: 1, must_change_password: 0 });
      // An admin can make another admin, but not change their own row.
      await post("/admin/officers/bob/permissions", ann, { admin: "1" });
      await post("/admin/officers/ann/permissions", ann, {});
      expect(await db.all("SELECT username, is_admin FROM officers ORDER BY username")).toEqual([{ username: "ann", is_admin: 1 }, { username: "bob", is_admin: 1 }]);
    });

    it("turns off the shared login once two admins are ready, and always keeps two admins", async () => {
      const { cookie: shared } = await officer();
      const ann = await readyOfficer(shared, "ann", "10.4.0.1");
      await post("/admin/officers/ann/permissions", shared, { admin: "1" });
      expect(await (await app.request("/admin/officers", { headers: { cookie: shared } })).text()).toContain("1 is ready now");
      expect((await post("/admin/officers/shared-login/off", shared)).status).toBe(400);
      // An admin who hasn't set up their own account yet doesn't count.
      await post("/admin/officers", shared, { name: "Officer cal", username: "cal" });
      await post("/admin/officers/cal/permissions", shared, { admin: "1" });
      expect((await post("/admin/officers/shared-login/off", ann)).status).toBe(400);
      const bob = await readyOfficer(shared, "bob", "10.4.0.2");
      expect((await post("/admin/officers/shared-login/off", bob)).status).toBe(403);
      await post("/admin/officers/bob/permissions", shared, { admin: "1" });

      const off = await post("/admin/officers/shared-login/off", ann);
      expect(decodeURIComponent(off.headers.get("location")!)).toContain("remove the ADMIN_PASSWORD secret");
      expect((await app.request("/admin", { headers: { cookie: shared } })).headers.get("location")).toBe("/admin/sign-in");
      expect((await officer("test-admin", false)).res.status).toBe(401);

      // Three admins: one can go, but not a second.
      expect((await post("/admin/officers/cal/delete", ann)).status).toBe(303);
      expect((await post("/admin/officers/bob/delete", ann)).status).toBe(409);
      expect((await post("/admin/officers/bob/permissions", ann, { import: "1" })).status).toBe(409);
      expect(await db.get("SELECT COUNT(*) AS n FROM officers WHERE is_admin = 1")).toEqual({ n: 2 });
      // A lost phone can still be reset; they keep being an admin and set it up again.
      expect((await post("/admin/officers/bob/two-factor-off", ann)).status).toBe(303);

      // With the secret removed, admins still sign in; a new ADMIN_PASSWORD turns the shared login back on.
      try {
        initConfig({ ...process.env, ADMIN_PASSWORD: "" });
        expect((await app.request("/admin/officers", { headers: { cookie: ann } })).status).toBe(200);
        expect(await (await app.request("/admin/officers", { headers: { cookie: ann } })).text()).toContain("secret is removed");
        initConfig({ ...process.env, ADMIN_PASSWORD: "test-admin" });
        expect((await officer("test-admin", false)).res.status).toBe(401);
        initConfig({ ...process.env, ADMIN_PASSWORD: "a-new-admin-pass" });
        expect((await officer("a-new-admin-pass", false)).res.status).toBe(303);
      } finally {
        initConfig(process.env);
      }
      // Back on the old ADMIN_PASSWORD it's off again, and an admin can turn it back on from the Officers tab.
      expect((await officer("test-admin", false)).res.status).toBe(401);
      expect((await post("/admin/officers/shared-login/on", ann)).status).toBe(303);
      expect((await officer()).res.status).toBe(303);
    });

    it("lets the main admin give officers Backups, which covers restoring but not importing a file", async () => {
      const files = new Map<string, string>();
      const store: BackupStore = {
        async put(k, b) { files.set(k, b); },
        async get(k) { return files.get(k); },
        async list(prefix) { return [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, size: files.get(key)!.length })); },
        async delete(keys) { keys.forEach((k) => files.delete(k)); },
      };
      app = createApp(db, { fetchText, backups: store });
      await runBackup(db, store);
      const { cookie: admin } = await officer();
      const sam = await secondOfficer(admin);
      expect((await app.request("/admin/roster/backups", { headers: { cookie: sam } })).status).toBe(403);
      expect((await post("/admin/roster/backups/now", sam)).status).toBe(403);
      expect((await app.request("/admin/roster/backups/2026-12-11/roster.csv", { headers: { cookie: sam } })).status).toBe(403);
      expect((await post("/admin/roster/backups/2026-12-11/restore", sam)).status).toBe(403);

      const granted = await post("/admin/officers/sam/permissions", admin, { backups: "1" });
      expect(decodeURIComponent(granted.headers.get("location")!)).toContain("can now use backups.");
      const list = await (await app.request("/admin/roster", { headers: { cookie: sam } })).text();
      expect(list).toContain('href="/admin/roster/backups"');
      expect(list).not.toContain('href="/admin/roster/import"');
      expect(await (await app.request("/admin/roster/backups", { headers: { cookie: sam } })).text()).toContain("2026-12-11");
      expect((await post("/admin/roster/backups/now", sam)).status).toBe(303);
      expect(await (await app.request("/admin/roster/backups/2026-12-11/roster.csv", { headers: { cookie: sam } })).text()).toContain("Sample");
      await db.run("UPDATE members SET last_name = 'Changed' WHERE member_number = '1000001'");
      const previewUrl = (await post("/admin/roster/backups/2026-12-11/restore", sam)).headers.get("location")!;
      expect(await (await app.request(previewUrl, { headers: { cookie: sam } })).text()).toContain("Changed");
      expect((await post(`${previewUrl}/apply`, sam)).status).toBe(303);
      expect((await getMember(db, "1000001"))!.lastName).toBe("Sample");
      expect((await history("1000001")).at(-1)).toMatchObject({ officer: "sam", action: "restore" });

      // Backups alone doesn't import a file.
      expect((await upload(sam, "Member Number,First Name,Last Name,Degree,Council\n1000012,New,Knight,3,6540")).status).toBe(403);
      expect(await (await app.request("/admin/officers", { headers: { cookie: admin } })).text()).toContain('name="backups" value="1" checked');
      await post("/admin/officers/sam/permissions", admin, {});
      expect((await app.request("/admin/roster/backups", { headers: { cookie: sam } })).status).toBe(403);
    });

    it("lets the main admin give officers Import roster and Manage officers, which apply at once", async () => {
      const { cookie: admin } = await officer();
      const sam = await secondOfficer(admin);
      const csv = "Member Number,First Name,Last Name,Degree,Council\n1000012,New,Knight,3,6540";
      expect((await app.request("/admin/roster/import", { headers: { cookie: sam } })).status).toBe(403);
      expect((await app.request("/admin/officers", { headers: { cookie: sam } })).status).toBe(403);
      expect((await post("/admin/officers/sam/permissions", sam, { import: "1", manage: "1" })).status).toBe(403);

      const page = await (await app.request("/admin/officers", { headers: { cookie: admin } })).text();
      expect(page).toContain('action="/admin/officers/sam/permissions"');
      const granted = await post("/admin/officers/sam/permissions", admin, { import: "1" });
      expect(decodeURIComponent(granted.headers.get("location")!)).toContain("can now import the roster.");
      const list = await (await app.request("/admin/roster", { headers: { cookie: sam } })).text();
      expect(list).toContain('href="/admin/roster/import"');
      expect(list).not.toContain('href="/admin/officers"');
      expect(list).not.toContain("/admin/roster/backups");
      expect((await app.request("/admin/roster/import", { headers: { cookie: sam } })).status).toBe(200);
      expect((await upload(sam, csv)).status).toBe(303);

      // Manage officers: the Officers tab, but never the main admin or their own row.
      await post("/admin/officers/sam/permissions", admin, { manage: "1" });
      expect((await upload(sam, csv)).status).toBe(403);
      const officers = await (await app.request("/admin/officers", { headers: { cookie: sam } })).text();
      expect(officers).toContain("This is you: Manage officers");
      expect(officers).not.toContain('action="/admin/officers/sam/permissions"');
      expect(officers).not.toContain('action="/admin/officers/officer/');
      const added = await post("/admin/officers", sam, { name: "Lee Warden", username: "lee" });
      expect(added.status).toBe(200);
      await post("/admin/officers/lee/permissions", sam, { import: "1", manage: "1" });
      expect(await db.get("SELECT can_import, can_manage_officers FROM officers WHERE username = 'lee'")).toEqual({ can_import: 1, can_manage_officers: 1 });
      await post("/admin/officers/sam/permissions", sam, { import: "1" });
      await post("/admin/officers/officer/delete", sam);
      await post("/admin/officers/officer/reset", sam);
      expect(await db.get("SELECT can_import, can_manage_officers FROM officers WHERE username = 'sam'")).toEqual({ can_import: 0, can_manage_officers: 1 });
      expect((await officer()).res.status).toBe(303);

      // Taking a permission away works on the next page they open.
      await post("/admin/officers/sam/permissions", admin, {});
      expect((await app.request("/admin/officers", { headers: { cookie: sam } })).status).toBe(403);
      expect((await post("/admin/officers/lee/delete", sam)).status).toBe(403);
    });

    it("explains how to set up backups when there's no bucket", async () => {
      const { cookie: admin } = await officer();
      expect(await (await app.request("/admin/roster/backups", { headers: { cookie: admin } })).text()).toContain("ROSTER_BACKUP_BUCKET");
    });

    it("shows each member's Wallet cards, app sign-in and every change on his page", async () => {
      const { cookie } = await officer();
      const before = await (await app.request("/admin/roster/1000001", { headers: { cookie } })).text();
      expect(before).toContain("Wallet and app");
      expect(before).toContain("hasn't added his card yet");
      expect(before).toContain("Not signed in to the app");

      const { token } = await (await verify("1000001", "Sample")).json();
      const pk = unzipSync(new Uint8Array(await (await app.request("/api/members/passes/council", { headers: { authorization: `Bearer ${token}` } })).arrayBuffer()));
      const pass = JSON.parse(strFromU8(pk["pass.json"]));
      await app.request(`/wallet/v1/devices/dev1/registrations/${pass.passTypeIdentifier}/${pass.serialNumber}`, {
        method: "POST", headers: { authorization: `ApplePass ${pass.authenticationToken}`, "content-type": "application/json" }, body: JSON.stringify({ pushToken: "abc" }) });
      await db.run("INSERT INTO app_devices (token, member_number, updated_at, platform) VALUES ('t1', '1000001', 1, 'android')");
      for (let i = 0; i < 55; i++) await post("/admin/roster/1000001", cookie, { first_name: "John", last_name: "Sample", middle_initial: i % 2 ? "Q" : "R", degree: "3", council_number: "6540", dues_paid_through: "2026", recurring_dues: "no" });

      const after = await (await app.request("/admin/roster/1000001", { headers: { cookie } })).text();
      expect(after).toContain("Council card");
      expect(after).toContain("On 1 device");
      expect(after).toContain("Signed in, most recently on");
      expect(after).toContain("1 Android");
      expect(after.match(/Edited/g)?.length).toBe(55);
    });

    it("shows dues by month, who owes years of dues and coming milestones on the Overview", async () => {
      const { cookie } = await officer();
      await db.run("UPDATE members SET first_degree_date = '2001-05-02', dues_assessment_balance = 30 WHERE member_number = '1000001'");
      await db.run("UPDATE members SET first_degree_date = '1977-03-12', dues_paid_through = 2024 WHERE member_number = '1000002'");
      await post("/admin/roster/1000001/dues", cookie, { year: "2027" });
      const before = (await getMember(db, "1000001"))!;
      await post("/admin/roster/1000001", cookie, { ...memberToRow(before), dues_assessment_balance: "5.00" });

      const overview = await (await app.request("/admin", { headers: { cookie } })).text();
      expect(overview).toMatch(/<td>Owes 2 years or more<\/td><td><div class="fill"[^>]*><\/div><\/td><td>1<\/td>/);
      expect(overview).toContain("Dues recorded by month");
      expect(overview).toMatch(/<td>Dec 2026<\/td><td><div class="fill"[^>]*><\/div><\/td><td>1<\/td>/);
      expect(overview).toMatch(/<td>Dec 2026<\/td><td><div class="fill"[^>]*><\/div><\/td><td>\$25\.00<\/td>/);
      expect(overview).toMatch(/John Q\. Sample|John Q Sample/);
      expect(overview).toContain("25 years in 2026");
      expect(overview).toContain("May 2, 2001");
      expect(overview).toContain("50 years in 2027");
    });

    it("lists who owes dues on the Overview, highest balance first, with the rest behind Show all", async () => {
      const { cookie } = await officer();
      await db.run("UPDATE members SET dues_assessment_balance = 12.5 WHERE member_number = '1000001'");
      await db.run("UPDATE members SET dues_assessment_balance = 80 WHERE member_number = '1000002'");
      await db.run("UPDATE members SET dues_assessment_balance = -5 WHERE member_number = '1000003'");
      const overview = await (await app.request("/admin", { headers: { cookie } })).text();
      const list = overview.slice(overview.indexOf("<h2>Who owes dues</h2>"));
      expect(list).toMatch(/1000002[^]*\$80\.00[^]*1000001[^]*\$12\.50/);
      expect(list.slice(0, list.indexOf("</div>"))).not.toContain("1000003");
      expect(list).not.toContain("Show all");
      expect(list).toContain('href="/admin/roster?balance=owes"');

      for (let i = 0; i < 16; i++) {
        await db.run("INSERT INTO members (member_number, first_name, last_name, council_number, degree, dues_paid_through, active, dues_assessment_balance, updated_at) VALUES (?, 'Test', ?, '6540', 1, 2025, 1, ?, 1)",
          `90000${String(i).padStart(2, "0")}`, `Owes${i}`, i + 1);
      }
      const longer = await (await app.request("/admin", { headers: { cookie } })).text();
      const rows = longer.slice(longer.indexOf("<h2>Who owes dues</h2>")).split("</table>")[0];
      expect(rows.match(/<tr hidden>/g)?.length).toBe(3);
      expect(longer).toContain("Show all 18");
    });

    it("carries Knights of other councils as guests: a plain card that never runs out, left out of counts, dues and notifications", async () => {
      const { cookie } = await officer();
      const peter = (await getMember(db, "1000002"))!; // 4th degree, paid through 2026
      const pj = (await getMember(db, "1000003"))!; // paid through 2025, so behind
      const before = await (await app.request("/admin", { headers: { cookie } })).text();
      expect(before).toMatch(/<strong>3<\/strong><div class="muted">active members<\/div>/);

      // A guest needs his own council's number.
      const same = await post("/admin/roster/1000003", cookie, { ...memberToRow(pj), guest: "yes" });
      expect(same.status).toBe(400);
      expect(await same.text()).toContain("a guest needs his own council&#39;s number, not 6540");
      expect((await post("/admin/roster/1000003", cookie, { ...memberToRow(pj), guest: "yes", council_number: "1111" })).status).toBe(303);
      expect((await post("/admin/roster/1000002", cookie, { ...memberToRow(peter), guest: "yes", council_number: "2222" })).status).toBe(303);
      expect(await getMember(db, "1000003")).toMatchObject({ guest: true, councilNumber: "1111", active: true });
      expect(duesCurrent((await getMember(db, "1000003"))!)).toBe(true);

      // The card: name, member number, his own council and his status, and nothing about this council's dues.
      const guest = (await getMember(db, "1000002"))!;
      const apple = buildPassJson(guest, "council", { serial: "s-1", auth_token: "t-1" }) as Record<string, any>;
      expect(apple.organizationName).toBe("Knights of Columbus Council 2222");
      expect(apple.expirationDate).toBeUndefined();
      expect(apple.generic.headerFields).toEqual([]);
      expect(apple.generic.secondaryFields.map((f: { value: string }) => f.value)).toEqual(["1000002", "2222"]);
      expect(apple.generic.auxiliaryFields).toEqual([{ key: "status", label: "STATUS", value: "Active" }]);
      expect(apple.generic.backFields.map((f: { key: string }) => f.key)).toEqual(["verify"]);
      expect(JSON.stringify(apple)).not.toMatch(/DUES|6540|SUPREME/);
      expect(apple.voided).toBe(false);
      expect((buildPassJson({ ...guest, active: false }, "council", { serial: "s-1", auth_token: "t-1" }) as Record<string, any>).voided).toBe(true);
      const google = buildGoogleObject(guest, "council", "s-1") as Record<string, any>;
      expect(google.textModulesData).toEqual([
        { id: "row2left", header: "MEMBER NO", body: "1000002" },
        { id: "row2right", header: "COUNCIL NO", body: "2222" },
        { id: "row3left", header: "STATUS", body: "Active" },
      ]);
      expect(google.validTimeInterval).toBeUndefined();
      expect(google.linksModuleData.uris.map((u: { id: string }) => u.id)).toEqual(["verify"]);

      // A 4th degree guest also gets the Assembly card, with his assembly's number, and the app hears he's a guest.
      const assemblyApple = buildPassJson(guest, "assembly", { serial: "s-2", auth_token: "t-2" }) as Record<string, any>;
      expect(assemblyApple.generic.secondaryFields.map((f: { value: string }) => f.value)).toEqual(["1000002", guest.assemblyNumber]);
      expect(assemblyApple.generic.auxiliaryFields).toEqual([{ key: "status", label: "STATUS", value: "Active" }]);
      expect(assemblyApple.expirationDate).toBeUndefined();
      expect((buildGoogleObject(guest, "assembly", "s-2") as Record<string, any>).textModulesData[1]).toEqual({ id: "row2right", header: "ASSEMBLY NO", body: guest.assemblyNumber });
      const { token } = await (await verify("1000002", "Example")).json();
      const me = await (await app.request("/api/members/me", { headers: { authorization: `Bearer ${token}` } })).json();
      expect(me.member).toMatchObject({ guest: true, duesCurrent: true, passes: ["council", "assembly"], councilNumber: "2222" });
      expect(me.duesMessage).toBeNull();
      const serial = (await db.get<{ serial: string }>("SELECT serial FROM passes WHERE member_number = '1000002' AND kind = 'council'"))!.serial;
      const check = await (await app.request(`/v/${serial}`)).text();
      expect(check).toContain("✓ Active");
      expect(check).toContain("Council 2222");
      expect(check).not.toContain("Dues paid");

      // His member page shows the Assembly card he can still add next to the Council card he has.
      const assemblyRows = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM passes WHERE member_number = '1000002' AND kind = 'assembly'");
      const memberPage = await (await app.request("/admin/roster/1000002", { headers: { cookie } })).text();
      expect(memberPage).toContain("Council card");
      expect(assemblyRows?.n).toBe(0);
      expect(memberPage).toMatch(/Assembly card \(4th degree\)<\/td><td class="muted">Not added yet/);

      // The Overview counts members only.
      const overview = await (await app.request("/admin", { headers: { cookie } })).text();
      expect(overview).toMatch(/<strong>1<\/strong><div class="muted">active members<\/div>/);
      expect(overview).toMatch(/<strong>2<\/strong><div class="muted">guests from other councils<\/div>/);
      expect(overview).toMatch(/<strong>0<\/strong><div class="muted">behind on dues<\/div>/);

      // The roster marks them, can show just them, and the member page has no dues button.
      const roster = await (await app.request("/admin/roster", { headers: { cookie } })).text();
      expect(roster).toContain("Guest, Council 1111");
      expect(roster).toContain('<option value="guest">Guests from other councils</option>');
      expect(roster).toContain("1 active members and 2 guests");
      expect(roster).toMatch(/data-tags="guest"/);
      const page = await (await app.request("/admin/roster/1000003", { headers: { cookie } })).text();
      expect(page).toContain("Guest from Council 1111");
      expect(page).not.toContain("Record 20");

      // Council message notifications skip a guest's phones.
      await db.run("INSERT INTO app_devices (token, member_number, updated_at, platform) VALUES ('guest-phone', '1000002', 1, 'ios'), ('member-phone', '1000001', 1, 'ios'), ('nobody', NULL, 1, 'ios')");
      expect((await db.all<{ token: string }>(`SELECT token FROM app_devices WHERE ${NOT_A_GUEST} ORDER BY token`)).map((r) => r.token)).toEqual(["member-phone", "nobody"]);

      // A re-import neither lists guests as missing nor clears the marking.
      const up = await upload(cookie, "Member Number,First Name,Last Name,Degree,Council\n1000002,Peter,Example,4,2222\n");
      const preview = await (await app.request(up.headers.get("location")!, { headers: { cookie } })).text();
      expect(preview).toMatch(/<strong>1<\/strong><div class="muted">not in the file<\/div>/);
      expect(preview).toMatch(/On the roster but not in the file<\/h2><table><tr><td>1000001<\/td>/);
      expect(preview).not.toMatch(/On the roster but not in the file[\s\S]*1000003/);
      await post(`${up.headers.get("location")}/apply`, cookie, { deactivate: "1" });
      expect(await getMember(db, "1000002")).toMatchObject({ guest: true, active: true });
      expect(await getMember(db, "1000003")).toMatchObject({ guest: true, active: true });
      expect((await getMember(db, "1000001"))!.active).toBe(false);
    });

    it("marks officers with their title, which goes on the council card, and previews the card beside the form", async () => {
      const { cookie } = await officer();
      const peter = (await getMember(db, "1000002"))!; // 4th degree
      const noTitle = await post("/admin/roster/1000002", cookie, { ...memberToRow(peter), officer: "yes", officer_title: "" });
      expect(noTitle.status).toBe(400);
      expect(await noTitle.text()).toContain("an officer needs at least one office");
      // The form sends a hidden "no" before the box, so a ticked box wins and an unticked one turns it off.
      const res = await app.request("/admin/roster/1000002", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([...Object.entries({ ...memberToRow(peter), officer_title: "Grand Knight" }).filter(([k]) => k !== "officer"), ["officer", "no"], ["officer", "yes"]]).toString() });
      expect(res.status).toBe(303);
      const gk = (await getMember(db, "1000002"))!;
      expect(gk).toMatchObject({ officer: true, officerTitle: "Grand Knight" });

      const council = buildPassJson(gk, "council", { serial: "s", auth_token: "t" }) as Record<string, any>;
      expect(council.generic.primaryFields[0]).toMatchObject({ label: "GRAND KNIGHT", value: "Peter Example Jr." });
      expect(council.generic.backFields.find((f: { key: string }) => f.key === "office")).toEqual({ key: "office", label: "Council office", value: "Grand Knight" });
      const assembly = buildPassJson(gk, "assembly", { serial: "s2", auth_token: "t2" }) as Record<string, any>;
      expect(assembly.generic.primaryFields[0].label).toBe("MEMBER"); // the offices are the council's
      const google = buildGoogleObject(gk, "council", "s") as Record<string, any>;
      expect(google.subheader.defaultValue.value).toMatch(/^Grand Knight/);

      const { token } = await (await verify("1000002", "Example")).json();
      const me = await (await app.request("/api/members/me", { headers: { authorization: `Bearer ${token}` } })).json();
      expect(me.member).toMatchObject({ officer: true, officerTitle: "Grand Knight" });

      const roster = await (await app.request("/admin/roster", { headers: { cookie } })).text();
      expect(roster).toContain('<span class="badge">Grand Knight</span>');
      expect(roster).toContain('<option value="officer">Officers</option>');
      expect(roster).toMatch(/data-tags="member officer /);

      const page = await (await app.request("/admin/roster/1000002", { headers: { cookie } })).text();
      expect(page).toContain('id="card-preview" data-url="/admin/roster/1000002/preview"');
      expect(page).toMatch(/class="w-label"[^>]*>GRAND KNIGHT<\/div><div class="w-name">Peter Example Jr\.<\/div>/);
      expect(page).toContain(" checked> Council officer");
      // Guest, Council officer and the offices come last in the form, and the form's markup closes evenly, so the
      // preview keeps the right-hand column.
      const form = page.slice(page.indexOf('<div class="split"><div><form'), page.indexOf('<aside id="card-preview"'));
      expect(form.indexOf('for="years_of_service_assembly"')).toBeLessThan(form.indexOf('for="guest"'));
      expect(form.indexOf('for="guest"')).toBeLessThan(form.indexOf("> Council officer"));
      expect(form.indexOf("> Council officer")).toBeLessThan(form.indexOf('id="officer-title-field"'));
      expect(form.indexOf('id="officer-title-field"')).toBeLessThan(form.indexOf('<button type="submit">'));
      // Only div.split is still open where the preview starts.
      expect(form.match(/<div\b/g)!.length).toBe(form.match(/<\/div>/g)!.length + 1);
      // The preview follows the form without saving it.
      const preview = await post("/admin/roster/1000002/preview", cookie, { ...memberToRow(gk), officer_title: "Deputy Grand Knight", first_name: "Pete" });
      expect(await preview.text()).toContain("DEPUTY GRAND KNIGHT</div><div class=\"w-name\">Pete Example Jr.");
      expect((await getMember(db, "1000002"))!.firstName).toBe("Peter");
      expect((await post("/admin/roster/new/preview", cookie, { first_name: "Sam" })).status).toBe(200);

      // Unticking the box takes the title off.
      await post("/admin/roster/1000002", cookie, { ...memberToRow(gk), officer: "no" });
      expect(await getMember(db, "1000002")).toMatchObject({ officer: false, officerTitle: "" });
      // A guest from another council can't be an officer here.
      const both = await post("/admin/roster/1000002", cookie, { ...memberToRow(gk), guest: "yes", council_number: "2222" });
      expect(both.status).toBe(400);
    });

    it("lets a member hold several offices: all on the back of the card and as roster badges, the highest first", async () => {
      const { cookie } = await officer();
      const peter = (await getMember(db, "1000002"))!;
      // The member form sends a box for each office plus Other offices.
      const res = await app.request("/admin/roster/1000002", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([...Object.entries({ ...memberToRow(peter), officer: "yes", officer_title: "" }),
          ["offices_form", "1"], ["office[]", "Trustee"], ["office[]", "Grand Knight"], ["office_other", "Webmaster, trustee"]]).toString() });
      expect(res.status).toBe(303);
      const held = (await getMember(db, "1000002"))!;
      expect(held.officerTitle).toBe("Grand Knight, Trustee, Webmaster");
      expect(officerTitles(held)).toEqual(["Grand Knight", "Trustee", "Webmaster"]);

      const council = buildPassJson(held, "council", { serial: "s", auth_token: "t" }) as Record<string, any>;
      // Too long for the line above his name, so his highest office shows there and all of them on the back.
      expect(council.generic.primaryFields[0].label).toBe("GRAND KNIGHT");
      expect(council.generic.backFields.find((f: { key: string }) => f.key === "office")).toEqual({ key: "office", label: "Council offices", value: "Grand Knight, Trustee, Webmaster" });
      const google = buildGoogleObject(held, "council", "s") as Record<string, any>;
      expect(JSON.stringify(google.textModulesData)).toContain("Grand Knight, Trustee, Webmaster");
      // Two short offices fit together.
      const two = { ...held, officerTitle: "Warden, Trustee" };
      expect((buildPassJson(two, "council", { serial: "s", auth_token: "t" }) as Record<string, any>).generic.primaryFields[0].label).toBe("WARDEN · TRUSTEE");

      const { token } = await (await verify("1000002", "Example")).json();
      const me = await (await app.request("/api/members/me", { headers: { authorization: `Bearer ${token}` } })).json();
      expect(me.member).toMatchObject({ officer: true, officerTitles: ["Grand Knight", "Trustee", "Webmaster"] });

      const roster = await (await app.request("/admin/roster", { headers: { cookie } })).text();
      for (const t of ["Grand Knight", "Trustee", "Webmaster"]) expect(roster).toContain(`<span class="badge">${t}</span>`);
      const page = await (await app.request("/admin/roster/1000002", { headers: { cookie } })).text();
      expect(page).toContain('name="office[]" value="Grand Knight" checked>');
      expect(page).toContain('name="office[]" value="Trustee" checked>');
      expect(page).toContain('name="office_other" value="Webmaster"');

      // An import can list several offices in officer_title, with commas or semicolons.
      const { members, errors } = parseRoster("member_number,first_name,last_name,degree,dues_paid_through,officer,officer_title\n1234567,Sam,Example,3,2026,yes,lecturer; Chancellor\n");
      expect(errors).toEqual([]);
      expect(members[0].officerTitle).toBe("Chancellor, Lecturer");
      const many = parseRoster('member_number,first_name,last_name,degree,dues_paid_through,officer,officer_title\n1234567,Sam,Example,3,2026,yes,"A, B, C, D, E, F, G"\n');
      expect(many.errors.join()).toContain("up to 6 offices");
    });

    it("gives a Sir Knight assembly offices, shown only on his Assembly card", async () => {
      const { cookie } = await officer();
      const peter = (await getMember(db, "1000002"))!; // 4th degree, Assembly card
      const res = await app.request("/admin/roster/1000002", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([...Object.entries({ ...memberToRow(peter), officer: "yes", officer_title: "" }),
          ["offices_form", "1"], ["office[]", "Trustee"],
          ["assembly_offices_form", "1"], ["assembly_office[]", "Faithful Scribe"], ["assembly_office[]", "Faithful Navigator"], ["assembly_office_other", "faithful navigator"]]).toString() });
      expect(res.status).toBe(303);
      const held = (await getMember(db, "1000002"))!;
      expect(held.assemblyOfficerTitle).toBe("Faithful Navigator, Faithful Scribe");
      expect(assemblyOfficerTitles(held)).toEqual(["Faithful Navigator", "Faithful Scribe"]);

      // The Assembly card has the assembly offices; the Council card has only the council's.
      const council = buildPassJson(held, "council", { serial: "s", auth_token: "t" }) as Record<string, any>;
      expect(council.generic.primaryFields[0].label).toBe("TRUSTEE");
      expect(council.generic.backFields.find((f: { key: string }) => f.key === "office")).toEqual({ key: "office", label: "Council office", value: "Trustee" });
      expect(JSON.stringify(council)).not.toContain("Faithful");
      const assembly = buildPassJson(held, "assembly", { serial: "s2", auth_token: "t2" }) as Record<string, any>;
      expect(assembly.generic.primaryFields[0].label).toBe("FAITHFUL NAVIGATOR"); // both don't fit above his name
      expect(assembly.generic.backFields.find((f: { key: string }) => f.key === "office")).toEqual({ key: "office", label: "Assembly offices", value: "Faithful Navigator, Faithful Scribe" });
      expect(JSON.stringify(assembly)).not.toContain("Trustee");
      const googleAssembly = buildGoogleObject(held, "assembly", "s2") as Record<string, any>;
      expect(googleAssembly.subheader.defaultValue.value).toMatch(/^Faithful Navigator/);
      expect(JSON.stringify(buildGoogleObject(held, "council", "s"))).not.toContain("Faithful");

      const { token } = await (await verify("1000002", "Example")).json();
      const me = await (await app.request("/api/members/me", { headers: { authorization: `Bearer ${token}` } })).json();
      expect(me.member).toMatchObject({ officerTitles: ["Trustee"], assemblyOfficerTitles: ["Faithful Navigator", "Faithful Scribe"] });

      const page = await (await app.request("/admin/roster/1000002", { headers: { cookie } })).text();
      expect(page).toMatch(/<fieldset id="assembly-office-field" class="offices">/);
      expect(page).toContain('name="assembly_office[]" value="Faithful Navigator" checked>');
      const roster = await (await app.request("/admin/roster", { headers: { cookie } })).text();
      expect(roster).toContain('<span class="badge">Faithful Navigator</span>');

      // A member who isn't 4th degree can't hold one: the box is hidden and the office isn't kept.
      const third = await getMember(db, "1000001");
      expect(third!.degree).toBeLessThan(4);
      const thirdPage = await (await app.request("/admin/roster/1000001", { headers: { cookie } })).text();
      expect(thirdPage).toMatch(/<fieldset id="assembly-office-field" class="offices" hidden>/);
      await app.request("/admin/roster/1000001", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([...Object.entries(memberToRow(third!)), ["assembly_offices_form", "1"], ["assembly_office[]", "Faithful Captain"]]).toString() });
      expect((await getMember(db, "1000001"))!.assemblyOfficerTitle).toBe("");
      // Dropping below 4th degree takes them off.
      await post("/admin/roster/1000002", cookie, { ...memberToRow(held), degree: "3", assembly_number: "" });
      expect((await getMember(db, "1000002"))!.assemblyOfficerTitle).toBe("");

      // An import can carry them too, for Sir Knights only.
      const { members, errors } = parseRoster("member_number,first_name,last_name,degree,assembly_number,dues_paid_through,assembly_officer_title\n1234567,Sam,Example,4,1234,2026,faithful pilot; Faithful Captain\n7654321,Tom,Example,3,,2026,Faithful Friar\n");
      expect(errors).toEqual([]);
      expect(members[0].assemblyOfficerTitle).toBe("Faithful Captain, Faithful Pilot");
      expect(members[1].assemblyOfficerTitle).toBe("");
    });

    it("downloads just the members shown, in the order shown", async () => {
      const { cookie } = await officer();
      const html = await (await app.request("/admin/roster", { headers: { cookie } })).text();
      expect(html).toContain('id="export"');
      const res = await app.request("/admin/roster.csv?only=1000002,1000001,9999999,1000002", { headers: { cookie } });
      expect(res.headers.get("content-disposition")).toContain("roster-shown-");
      const lines = (await res.text()).trim().split("\n");
      expect(lines.length).toBe(3);
      expect(lines[1]).toMatch(/^1000002,/);
      expect(lines[2]).toMatch(/^1000001,/);
      expect((await app.request("/admin/roster.csv?only=1000001")).status).not.toBe(200);
    });

    it("lets an admin set the dues grace period on the Settings tab, which keeps cards good into January", async () => {
      const { cookie: admin } = await officer();
      // An Apple card is out, so saving the grace period sends it again.
      const { token } = await (await verify("1000001", "Sample")).json();
      expect((await app.request("/api/members/passes/council", { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
      const before = (await db.get<{ updated_at: number }>("SELECT updated_at FROM passes WHERE member_number = '1000001'"))!.updated_at;

      const page = await (await app.request("/admin/settings", { headers: { cookie: admin } })).text();
      expect(page).toContain('href="/admin/settings" aria-current="page"');
      expect(page).toContain("No grace period.");
      expect(page).toContain("Cards paid through 2026 are good until December 31, 2026 at 11:59");
      expect(page).toContain('action="/admin/settings/grace"');

      const bad = await post("/admin/settings/grace", admin, { grace_days: "400" });
      expect(decodeURIComponent(bad.headers.get("location")!)).toContain("whole number of days from 0 to 180");

      vi.setSystemTime(Date.now() + 60_000);
      const saved = await post("/admin/settings/grace", admin, { grace_days: "31" });
      expect(saved.status).toBe(302);
      expect(decodeURIComponent(saved.headers.get("location")!)).toContain("Grace period set to 31 days.");
      expect((await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = 'dues_grace_days'"))!.value).toBe("31");
      expect((await db.get<{ updated_at: number }>("SELECT updated_at FROM passes WHERE member_number = '1000001'"))!.updated_at).toBeGreaterThan(before);
      expect(await (await app.request("/admin/settings", { headers: { cookie: admin } })).text()).toContain("Cards paid through 2026 are good until January 31, 2027 at 11:59");

      // Cards carry the new date.
      const pass = unzipSync(new Uint8Array(await (await app.request("/api/members/passes/council", { headers: { authorization: `Bearer ${token}` } })).arrayBuffer()));
      expect(JSON.parse(strFromU8(pass["pass.json"])).expirationDate).toBe("2027-01-31T23:59:59-06:00");

      // In January a member paid through 2026 can still sign in, and the Overview counts him as in the grace period.
      vi.setSystemTime(new Date("2027-01-15T18:00:00Z"));
      expect((await (await verify("1000001", "Sample")).json()).token).toBeTruthy();
      const { cookie: later } = await officer(); // a month on, the earlier sign-in has timed out
      const overview = await (await app.request("/admin", { headers: { cookie: later } })).text();
      expect(overview).toContain("in the dues grace period");
      expect(overview).toContain("paid for 2027");
      expect(await (await app.request("/admin/settings", { headers: { cookie: later } })).text()).toContain("Cards paid through 2026 are good until January 31, 2027");

      // After the grace period, he can't.
      vi.setSystemTime(new Date("2027-02-01T07:00:00Z"));
      expect((await (await verify("1000001", "Sample")).json()).token).toBeUndefined();

      // Another officer can see the setting but not change it.
      vi.setSystemTime(new Date("2027-01-15T18:05:00Z"));
      const sam = await secondOfficer((await officer()).cookie);
      const samPage = await (await app.request("/admin/settings", { headers: { cookie: sam } })).text();
      expect(samPage).toContain("Only an admin can change it.");
      expect(samPage).not.toContain('action="/admin/settings/grace"');
      expect(decodeURIComponent((await post("/admin/settings/grace", sam, { grace_days: "0" })).headers.get("location")!)).toContain("Only an admin");
      expect((await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = 'dues_grace_days'"))!.value).toBe("31");
      setGraceDays(undefined);
    });

    it("signs in a member who's behind without a card, and gives him the grace period when he taps I just paid my dues", async () => {
      const signIn = (allowPastDue?: boolean) =>
        app.request("/api/members/verify", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.3.0.${Math.random() * 250 | 0}` }, body: JSON.stringify({ memberNumber: "1000003", lastName: "OTesting", allowPastDue }) });
      // Older apps would show his card, so they still get the dues message.
      expect((await signIn()).status).toBe(402);
      const res = await signIn(true);
      expect(res.status).toBe(200);
      const body = await res.json();
      const auth = { authorization: `Bearer ${body.token}` };
      expect(body.member).toMatchObject({ duesCurrent: false, duesClaim: null, canClaimDuesPaid: false, graceDays: 0, verifyUrl: null });
      expect(body.duesMessage).toContain("paid through 2025");
      expect((await app.request("/api/members/passes/council", { headers: auth })).status).toBe(402);
      // With no grace period there's nothing to give.
      expect((await (await app.request("/api/members/dues-paid", { method: "POST", headers: auth })).json()).error).toBe("no_grace_period");

      const { cookie: admin } = await officer();
      await post("/admin/settings/grace", admin, { grace_days: "31" });
      try {
        const me = await (await app.request("/api/members/me", { headers: auth })).json();
        expect(me.member).toMatchObject({ duesCurrent: false, canClaimDuesPaid: true, graceDays: 31, verifyUrl: null });

        const claimed = await app.request("/api/members/dues-paid", { method: "POST", headers: auth });
        expect(claimed.status).toBe(200);
        const after = await claimed.json();
        expect(after.member).toMatchObject({ duesCurrent: true, canClaimDuesPaid: false, duesPaidThrough: 2025, validUntil: "2027-01-12T05:59:59.000Z" });
        expect(after.member.duesClaim.validUntil).toBe("2027-01-12T05:59:59.000Z");
        expect(after.member.verifyUrl).toMatch(/\/v\//);
        // Once a year he owes.
        expect((await app.request("/api/members/dues-paid", { method: "POST", headers: auth })).status).toBe(409);

        // His Wallet card is good to the end of the grace period and says the payment is being recorded.
        const pass = JSON.parse(strFromU8(unzipSync(new Uint8Array(await (await app.request("/api/members/passes/council", { headers: auth })).arrayBuffer()))["pass.json"]));
        expect(pass.expirationDate).toBe("2027-01-11T23:59:59-06:00");
        expect(JSON.stringify(pass.generic.backFields)).toContain("Dues payment being recorded");
        expect(await (await app.request(new URL(after.member.verifyUrl).pathname)).text()).toContain("Dues payment being recorded");

        // Officers see who tapped it.
        expect((await history("1000003")).at(-1)).toMatchObject({ officer: "app", action: "dues claim" });
        const memberPage = await (await app.request("/admin/roster/1000003", { headers: { cookie: admin } })).text();
        expect(memberPage).toContain("Tapped I just paid my dues in the app");
        expect(memberPage).toContain("his card is good until January 11, 2027");
        expect(await (await app.request("/admin/roster", { headers: { cookie: admin } })).text()).toContain("Says he just paid");
        expect(await (await app.request("/admin", { headers: { cookie: admin } })).text()).toContain("says he just paid, in the app");

        // After the grace period the card is held again, and he can't tap it again for the same year.
        vi.setSystemTime(new Date("2027-01-12T07:00:00Z"));
        const later = await (await app.request("/api/members/me", { headers: auth })).json();
        expect(later.member).toMatchObject({ duesCurrent: false, canClaimDuesPaid: false });
        expect(later.duesMessage).toContain("grace period for your card ended on January 11, 2027");
        expect((await app.request("/api/members/passes/council", { headers: auth })).status).toBe(402);

        // Recording his dues ends the claim, and his card goes by the year paid.
        const { cookie: officerLater } = await officer();
        expect((await post("/admin/roster/1000003/dues", officerLater, { year: "2027" })).status).toBe(303);
        const paid = await (await app.request("/api/members/me", { headers: auth })).json();
        expect(paid.member).toMatchObject({ duesCurrent: true, duesClaim: null, duesPaidThrough: 2027 });
      } finally {
        setGraceDays(undefined);
      }
    });

    it("pairs an Apple TV by the code it shows and keeps it paired until it's unpaired", async () => {
      const json = (path: string, body: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      expect((await app.request("/api/display")).status).toBe(401);
      expect((await app.request("/api/display", { headers: { authorization: "Bearer not-a-tv" } })).status).toBe(401);

      const start = await (await app.request("/api/display/pair/start", { method: "POST" })).json();
      expect(start).toMatchObject({ step: 30, digits: 6 });
      expect(start.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(await (await json("/api/display/pair/status", { request: start.request })).json()).toEqual({ status: "waiting" });

      const { cookie } = await officer();
      const pair = (code: string, name = "Parish hall TV") =>
        app.request("/admin/slides/tvs/pair", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: `code=${encodeURIComponent(code)}&name=${encodeURIComponent(name)}` });
      const code = totpCode(start.secret, totpStep());
      const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
      expect(decodeURIComponent((await pair(wrong)).headers.get("location")!)).toContain("doesn't match a TV waiting to pair");
      // Typed the way the TV shows it, with a space in the middle.
      expect(decodeURIComponent((await pair(`${code.slice(0, 3)} ${code.slice(3)}`)).headers.get("location")!)).toContain("Paired Parish hall TV");

      // The TV collects its token once.
      const paired = await (await json("/api/display/pair/status", { request: start.request })).json();
      expect(paired).toMatchObject({ status: "paired", name: "Parish hall TV" });
      expect(await (await json("/api/display/pair/status", { request: start.request })).json()).toEqual({ status: "expired" });
      const tv = { authorization: `Bearer ${paired.token}` };
      const feed = await app.request("/api/display", { headers: tv });
      expect(feed.status).toBe(200);
      expect(feed.headers.get("cache-control")).toContain("no-store");
      expect((await feed.json()).tvName).toBe("Parish hall TV");
      // Only the token's hash is kept.
      expect(await db.get("SELECT 1 FROM display_devices WHERE token_hash = ?", paired.token)).toBeUndefined();

      const tvs = await (await app.request("/admin/slides?view=tvs", { headers: { cookie } })).text();
      expect(tvs).toContain('href="/admin/slides?view=tvs" aria-current="page"');
      expect(tvs).toContain("Parish hall TV");
      const id = (await db.get<{ id: number }>("SELECT id FROM display_devices"))!.id;
      const form = (path: string, body = "") => app.request(path, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body });
      expect(decodeURIComponent((await form(`/admin/slides/tvs/${id}/rename`, "name=Narthex+TV")).headers.get("location")!)).toContain("Renamed the TV Narthex TV");
      expect((await (await app.request("/api/display", { headers: tv })).json()).tvName).toBe("Narthex TV");
      expect(decodeURIComponent((await form(`/admin/slides/tvs/${id}/unpair`)).headers.get("location")!)).toContain("Unpaired Narthex TV");
      expect(await (await app.request("/api/display", { headers: tv })).json()).toEqual({ error: "not_paired" });

      // A code stops working once its request runs out after 10 minutes.
      const late = await (await app.request("/api/display/pair/start", { method: "POST" })).json();
      vi.setSystemTime(Date.now() + 11 * 60_000);
      expect(decodeURIComponent((await pair(totpCode(late.secret, totpStep()))).headers.get("location")!)).toContain("doesn't match");
      expect(await (await json("/api/display/pair/status", { request: late.request })).json()).toEqual({ status: "expired" });

      // A code that matches two waiting TVs pairs neither.
      const a = await (await app.request("/api/display/pair/start", { method: "POST" })).json();
      await (await app.request("/api/display/pair/start", { method: "POST" })).json();
      await db.run("UPDATE display_pairings SET secret = ?", a.secret);
      expect(decodeURIComponent((await pair(totpCode(a.secret, totpStep()))).headers.get("location")!)).toContain("matches more than one TV");
      expect(await db.get("SELECT 1 FROM display_devices")).toBeUndefined();
    });

    it("lets officers choose the Apple TV display's slides on the Slides tab, with a preview", async () => {
      const { cookie: admin } = await officer();
      const page = await (await app.request("/admin/slides", { headers: { cookie: admin } })).text();
      expect(page).toContain('href="/admin/slides" aria-current="page"');
      expect(page).toContain('id="player"');
      expect(page).toContain('id="slides-data"');
      expect(page).toContain("Next Council Meeting");
      expect(page).toContain('href="/admin/slides?view=edit"');
      const edit = await (await app.request("/admin/slides?view=edit", { headers: { cookie: admin } })).text();
      expect(edit).toContain('name="show" value="join" checked');
      expect(edit).toContain('id="editor-data"');

      const save = (cookie: string, body: string) =>
        app.request("/admin/slides", { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body });
      const bad = await save(admin, "slide_seconds=2&show=meeting");
      expect(decodeURIComponent(bad.headers.get("location")!)).toContain("whole number from 5 to 120");

      // Another officer who isn't read only can change them, as on the Messages tab.
      const sam = await secondOfficer(admin);
      const saved = await save(sam, "slide_seconds=20&show=meeting&show=weeklyGroups");
      expect(decodeURIComponent(saved.headers.get("location")!)).toContain("20 seconds per slide, 2 of 9 kinds");
      const feed = await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json();
      expect(feed.slideSeconds).toBe(20);
      expect([...new Set(feed.slides.map((s: { type: string }) => s.type))]).toEqual(["meeting", "weeklyGroups"]);
      // Every slide carries its filled-in layout for the TV.
      expect(feed.slides[0].layout.parts.find((p: { id: string }) => p.id === "words").lines[0].text).toBe("Next Council Meeting");
      const after = await (await app.request("/admin/slides", { headers: { cookie: sam } })).text();
      expect(after).toContain("Turned off: Knight of the Month");
      await save(admin, "slide_seconds=20&show=meeting&show=weeklyGroups&show=join");

      // The preview's QR codes, only for web addresses and only for signed-in officers.
      const qr = await app.request(`/admin/slides/qr.svg?url=${encodeURIComponent("https://app.example.test/join")}`, { headers: { cookie: admin } });
      expect(qr.headers.get("content-type")).toBe("image/svg+xml");
      expect(await qr.text()).toMatch(/^<svg [^>]*viewBox="0 0 \d+ \d+"[^>]*><rect [^>]*\/><path d="M/);
      expect((await app.request("/admin/slides/qr.svg?url=javascript:alert(1)", { headers: { cookie: admin } })).status).toBe(400);
      expect((await app.request("/admin/slides/qr.svg?url=https://example.test")).status).toBe(303);

      // Pictures: several at once, PNG or JPEG only, optionally each as a slide.
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
      const upload = (cookie: string, files: [Uint8Array, string][], asSlide = false) => {
        const fd = new FormData();
        for (const [bytes, name] of files) fd.append("file", new File([bytes], name, { type: "image/png" }));
        if (asSlide) fd.append("as_slide", "1");
        return app.request("/admin/slides/pictures", { method: "POST", headers: { cookie }, body: fd });
      };
      const svg = new TextEncoder().encode("<svg onload=alert(1)>");
      expect(decodeURIComponent((await upload(admin, [[svg, "x.svg"]])).headers.get("location")!)).toContain("not a PNG or JPEG");
      const added = decodeURIComponent((await upload(admin, [[png, "QR code.png"], [svg, "bad.svg"]])).headers.get("location")!);
      expect(added).toContain("Added QR code.");
      expect(added).toContain("Skipped bad.svg (not a PNG or JPEG)");
      const library = await (await app.request("/admin/slides?view=pictures", { headers: { cookie: admin } })).text();
      expect(library).toContain("QR code");
      expect(library).toContain("Not on a slide");
      const qrId = Number(library.match(/\/api\/display\/pictures\/(\d+)/)![1]);
      const served = await app.request(`/api/display/pictures/${qrId}`);
      expect(served.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);
      expect((await app.request("/api/display/pictures/999")).status).toBe(404);

      // The editor saves a kind of slide's layout: the join slide's QR code from the library.
      const layoutPost = (cookie: string, key: string, fields: Record<string, string>) =>
        app.request(`/admin/slides/edit/${key}`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
      const join = {
        background: { style: "navy" },
        parts: [
          { id: "words", type: "text", x: 6, y: 42, w: 48, h: 50, align: "left", valign: "top", lines: [{ text: "Join Council {council}!", size: 4.4, color: "gold" }] },
          { id: "qr", type: "qr", x: 60, y: 6, w: 34, h: 74, source: "library", pictureId: qrId },
        ],
      };
      expect(decodeURIComponent((await layoutPost(admin, "join", { layout: "{nope" })).headers.get("location")!)).toContain("Couldn't read that layout");
      expect(decodeURIComponent((await layoutPost(admin, "join", { layout: JSON.stringify({ background: { style: "navy" }, parts: [{ id: "x", type: "text", x: 0, y: 0, w: 500, h: 10, align: "left", valign: "top", lines: [] }] }) })).headers.get("location")!)).toContain("Couldn't save that layout");
      expect(decodeURIComponent((await layoutPost(admin, "join", { layout: JSON.stringify(join) })).headers.get("location")!)).toContain("Saved the Calling all Cathedral Men! layout");
      let joinSlide = (await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json()).slides.at(-1);
      expect(joinSlide.type).toBe("join");
      expect(joinSlide.layout.parts[0].lines[0].text).toMatch(/^Join Council \d+!$/);
      expect(joinSlide.layout.parts[1].imageUrl).toMatch(new RegExp(`/api/display/pictures/${qrId}\\?v=\\d+$`));
      expect(await (await app.request("/admin/slides?view=pictures", { headers: { cookie: admin } })).text()).toContain("On Calling all Cathedral Men!");
      // Reset brings back the standard layout, which makes its own QR code.
      await post("/admin/slides/edit/join/reset", admin);
      joinSlide = (await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json()).slides.at(-1);
      expect(joinSlide.layout.parts.find((p: { type: string }) => p.type === "qr")).toMatchObject({ imageUrl: null, url: "https://app.example.test/join" });

      // A custom slide: made turned off, then saved with its own parts, placed first and shown.
      const made = decodeURIComponent((await post("/admin/slides/custom", admin)).headers.get("location")!);
      const customId = Number(made.match(/slide=custom-(\d+)/)![1]);
      expect((await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json()).slides.map((s: { type: string }) => s.type)).not.toContain("custom");
      const fish = { background: { style: "gradient" }, parts: [{ id: "t", type: "text", x: 10, y: 10, w: 80, h: 30, align: "center", valign: "center", lines: [{ text: "Fish fry Friday", size: 5, color: "gold" }] }] };
      expect(decodeURIComponent((await layoutPost(admin, `custom-${customId}`, { layout: JSON.stringify(fish), title: "Fish fry", after: "start", shown: "1" })).headers.get("location")!)).toContain("Saved Fish fry");
      const first = (await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json()).slides[0];
      expect(first).toMatchObject({ type: "custom", id: `custom-${customId}`, title: "Fish fry" });
      expect(first.layout.parts[0].lines[0].text).toBe("Fish fry Friday");
      expect(await (await app.request(`/admin/slides?view=edit&slide=custom-${customId}`, { headers: { cookie: admin } })).text()).toContain('value="Fish fry"');
      await post(`/admin/slides/custom/${customId}/delete`, admin);
      expect((await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json()).slides.map((s: { type: string }) => s.type)).not.toContain("custom");

      // A picture uploaded as a slide of its own; deleting the picture leaves the slide empty, not broken.
      await upload(admin, [[png, "Flyer.png"]], true);
      const flyer = (await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json()).slides.find((s: { type: string }) => s.type === "custom");
      expect(flyer.title).toBe("Flyer");
      const flyerId = Number(flyer.layout.parts[0].imageUrl.match(/pictures\/(\d+)/)[1]);
      await post(`/admin/slides/pictures/${flyerId}/delete`, admin);
      expect((await app.request(`/api/display/pictures/${flyerId}`)).status).toBe(404);
      expect((await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json()).slides.find((s: { type: string }) => s.type === "custom").layout.parts).toEqual([]);

      // A read-only officer sees the tab but can't change it.
      await post("/admin/officers/sam/permissions", admin, { readonly: "1" });
      expect((await app.request("/admin/slides?view=edit", { headers: { cookie: sam } })).status).toBe(200);
      expect((await save(sam, "slide_seconds=30&show=join")).status).toBe(403);
      expect((await upload(sam, [[png, "x.png"]])).status).toBe(403);
      expect((await layoutPost(sam, "join", { layout: JSON.stringify(join) })).status).toBe(403);
      expect((await post("/admin/slides/custom", sam)).status).toBe(403);
      expect((await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json()).slideSeconds).toBe(20);
    });

    it("moves pictures uploaded before the library into it, once", async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]).toString("base64");
      await db.run("INSERT INTO display_uploads (kind, content_type, data, updated_at) VALUES ('joinQr', 'image/png', ?, 1), ('meetingLogo', 'image/png', ?, 1)", png, png);
      await db.run("INSERT INTO display_picture_slides (title, content_type, data, shown, after, created_at, updated_at) VALUES ('Old flyer', 'image/png', ?, 1, 'start', 1, 1)", png);
      const feed = await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json();
      expect(feed.slides[0]).toMatchObject({ type: "custom", title: "Old flyer" });
      const join = feed.slides.find((s: { type: string }) => s.type === "join");
      expect(join.layout.parts.find((p: { type: string }) => p.type === "qr").imageUrl).toMatch(/\/api\/display\/pictures\/\d+/);
      expect(join.layout.parts.find((p: { id: string }) => p.id === "logo").imageUrl).toMatch(/\/api\/display\/pictures\/\d+/);
      expect((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM display_library"))!.n).toBe(3);
      expect((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM display_uploads"))!.n).toBe(0);
      await app.request("/api/display", { headers: await tvHeaders(app, db) });
      expect((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM display_library"))!.n).toBe(3);
    });
  });

});
