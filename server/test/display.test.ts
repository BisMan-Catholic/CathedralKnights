import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DB } from "../src/db.js";
import { openSqlite as openDb } from "../src/platform/node-sqlite.js";
import { describeRepeat, eventTitleKey, expandCalendar, listedEvents, listedEventUrl } from "../src/feeds/calendar.js";
import { parseNews, parseNewsEntries } from "../src/feeds/news.js";
import { awardDisplayName, awardName, awardsFromEntry, buildSlides, latestAwards, pagePicture, pagePictures, picturePages, placeCustomSlides, saveAwards, widgetData, type CustomSlide } from "../src/feeds/display.js";
import { addCustomSlide, defaultLayout, fillLine, LayoutSchema, resolveLayout, widgetSources, type Layout } from "../src/display-layouts.js";
import { createApp } from "../src/app.js";
import { initConfig } from "../src/config.js";
import { tvHeaders } from "./tv.js";

const fx = (n: string) => readFileSync(join(__dirname, "fixtures", n), "utf8");
const NOW = new Date("2026-12-19T03:00:00Z"); // Friday evening, Dec 18, in Bismarck

describe("news photos", () => {
  it("reads newer posts' featured image and older posts' picture in the text", () => {
    const items = parseNews(fx("news-display.xml"), "https://example.test");
    expect(items[0].imageUrl).toBe("https://example.test/thumb/pictures-news/2026/12/sample%20family.png");
    expect(items[2].imageUrl).toBe("https://example.test/pictures/2026/10/old-style.png");
    expect(items[5].imageUrl).toBeNull();
  });
});

describe("awards from news posts", () => {
  const entries = parseNewsEntries(fx("news-display.xml"), "https://example.test");
  const awards = entries.flatMap(awardsFromEntry);

  it("reads the month or year and who was chosen", () => {
    const byKey = Object.fromEntries(awards.map((a) => [`${a.kind}|${a.period}`, a]));
    expect(byKey["familyOfMonth|2027-01"].name).toBe("First Sample Family and Second Sample Family");
    expect(byKey["familyOfMonth|2027-01"].label).toBe("January 2027");
    expect(byKey["knightOfMonth|2027-01"].name).toBe("Sample Person");
    expect(byKey["familyOfMonth|2026-11"].name).toBe("Old Style Family");
    expect(byKey["familyOfMonth|2026-11"].textImageUrl).toBe("https://example.test/pictures/2026/10/old-style.png");
    expect(byKey["knightOfYear|2026"].name).toBe("Father Sample Priest");
    expect(byKey["knightOfMonth|2025-05"].name).toBe("Combined Knight");
    expect(byKey["familyOfMonth|2025-05"].name).toBe("Combined Sample family");
    expect(awards.some((a) => a.link.endsWith("/picnic"))).toBe(false);
  });

  it("finds names in the other ways posts word them", () => {
    expect(awardName("Congratulations to the Sample Family on being our Family of the Year!", "family", false)).toBe("Sample Family");
    expect(awardName("Sir Knight Sample Person was selected as Knight of the Month.", "knight", false)).toBe("Sample Person");
    expect(awardName("Thanks to everyone who came.", "knight", false)).toBeNull();
  });

  it("puts Knight in front of a Knight's name, but not a priest's", () => {
    expect(awardDisplayName("knightOfMonth", "Sample Person")).toBe("Knight Sample Person");
    expect(awardDisplayName("knightOfYear", "Father Sample Priest")).toBe("Father Sample Priest");
    expect(awardDisplayName("familyOfMonth", "Sample Family")).toBe("Sample Family");
  });

  it("keeps winners after they leave the feed, and the newest of each kind", async () => {
    const db = openDb(":memory:");
    await saveAwards(db, awards);
    await saveAwards(db, awards); // nothing changed: no writes, same rows
    // A later feed without the older posts still leaves them saved.
    await saveAwards(db, awards.filter((a) => a.period.startsWith("2027")));
    const latest = await latestAwards(db);
    expect(latest.map((a) => `${a.kind}|${a.period}`).sort()).toEqual(["familyOfMonth|2027-01", "familyOfYear|2025", "knightOfMonth|2027-01", "knightOfYear|2026"].filter((k) => !k.startsWith("familyOfYear")));
    expect((await db.all("SELECT * FROM display_awards")).length).toBe(6);
  });
});

describe("pictures on website pages", () => {
  it("takes the first uploaded picture and skips the site's icon", () => {
    const html = `<header><img src="https://files.example.test/1/pictures/2021/7/apple-touch-icon.png?t=1"></header>
      <main><img alt="The Foxhole" src="https://files.example.test/1/pictures/2026/12/The%20Foxhole.jpeg?t=2"></main>`;
    expect(pagePicture(html, "https://example.test/events/the-foxhole")).toBe("https://files.example.test/1/pictures/2026/12/The%20Foxhole.jpeg?t=2");
    // An event's own picture counts, even the council's shield (the meeting's logo).
    expect(pagePicture(`<img src="/pictures/2026/12/shield-1024-2.png">`, "https://example.test/events/x")).toBe("https://example.test/pictures/2026/12/shield-1024-2.png");
    expect(pagePicture(`<img src="/images/spacer.gif">`, "https://example.test/events/x")).toBeNull();
  });

  it("remembers each page's picture and reads only a few pages at a time", async () => {
    const db = openDb(":memory:");
    const fetched: string[] = [];
    const fetchText = async (url: string) => {
      fetched.push(url);
      if (url.endsWith("/gone")) throw new Error("404");
      return `<img src="/pictures/2026/12/${url.split("/").pop()}.jpg">`;
    };
    const pages = ["https://example.test/events/a", "https://example.test/events/b", "https://example.test/events/gone"];
    const first = await pagePictures(db, pages, fetchText, 2);
    expect(fetched).toHaveLength(2);
    expect(first.get("https://example.test/events/a")).toBe("https://example.test/pictures/2026/12/a.jpg");
    const second = await pagePictures(db, pages, fetchText, 2);
    expect(fetched).toHaveLength(3); // only the page not read yet
    expect(second.get("https://example.test/events/b")).toBe("https://example.test/pictures/2026/12/b.jpg");
    expect(second.get("https://example.test/events/gone")).toBeNull();
  });

  it("looks again within the hour for a page without a picture, and the next day for one with", async () => {
    const db = openDb(":memory:");
    let picture = "";
    const fetched: string[] = [];
    const fetchText = async (url: string) => {
      fetched.push(url);
      return url.endsWith("/movie") ? picture : `<img src="/pictures/2026/12/forge.jpg">`;
    };
    const pages = ["https://example.test/events/movie", "https://example.test/events/forge"];
    await pagePictures(db, pages, fetchText, 6);
    expect(fetched).toHaveLength(2);
    // An officer adds the event's logo; two hours later only that page is read again.
    picture = `<img src="/pictures/2026/12/movie.jpg">`;
    await db.run("UPDATE display_pictures SET checked_at = checked_at - 7200");
    const later = await pagePictures(db, pages, fetchText, 6);
    expect(fetched.slice(2)).toEqual(["https://example.test/events/movie"]);
    expect(later.get("https://example.test/events/movie")).toBe("https://example.test/pictures/2026/12/movie.jpg");
    // A day on, the page with a picture is read again too, in case it changed.
    await db.run("UPDATE display_pictures SET checked_at = checked_at - 86401");
    await pagePictures(db, pages, fetchText, 6);
    expect(fetched.slice(3).sort()).toEqual(pages.slice().sort());
  });
});

describe("the website's events page", () => {
  const listed = listedEvents(fx("events-page.html"), "https://example.test");

  it("takes each event's own page and its full-size picture", () => {
    expect(listed.get(eventTitleKey("The Foxhole"))).toEqual({
      url: "https://example.test/men#tabContent_7714915",
      imageUrl: "https://files.example.test/29526/pictures/2026/12/The%20Foxhole.jpeg?t=1797355259000",
    });
    // A repeating event's dated page becomes its page, and a lazy-loaded picture still counts.
    expect(listed.get(eventTitleKey("The Forge"))).toEqual({
      url: "https://example.test/events/the-forge",
      imageUrl: "https://files.example.test/29526/pictures/2026/12/The%20Forge.jpeg?t=1797355310000",
    });
    expect(listed.get(eventTitleKey("Help at the pantry"))).toEqual({ url: "https://example.test/events/help-at-the-pantry", imageUrl: null });
  });

  it("matches titles however the apostrophe is written, and skips menus and buttons", () => {
    expect(listed.get(eventTitleKey("Men\u2019s Movie Night"))).toEqual({
      url: "https://example.test/men#tabContent_7714909",
      imageUrl: "https://files.example.test/29526/pictures/2026/12/Mens%20Movie%20Night-1.jpeg?t=1797356156000",
    });
    expect([...listed.keys()].sort()).toEqual(["help at the pantry", "men's movie night", "the forge", "the foxhole"]);
  });

  it("works out the page from the title for events the page doesn't list", () => {
    const url = listedEventUrl(listed, "https://example.test");
    expect(url("Men's Movie Night")).toBe("https://example.test/men#tabContent_7714909");
    expect(url("Knights Breakfast")).toBe("https://example.test/events/knights-breakfast");
  });
});

describe("repeat rules in words", () => {
  it("describes eCatholic's patterns", () => {
    expect(describeRepeat("FREQ=WEEKLY;BYDAY=SA")).toEqual({ frequency: "weekly", label: "Every Saturday" });
    expect(describeRepeat("FREQ=MONTHLY;BYDAY=SU;BYSETPOS=4")).toEqual({ frequency: "monthly", label: "4th Sunday of the month" });
    expect(describeRepeat("FREQ=MONTHLY;BYDAY=1WE")).toEqual({ frequency: "monthly", label: "1st Wednesday of the month" });
    expect(describeRepeat("FREQ=MONTHLY;BYDAY=-1FR")).toEqual({ frequency: "monthly", label: "Last Friday of the month" });
    expect(describeRepeat("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU").frequency).toBe("other");
  });

  it("leaves the app's events as they were unless asked", () => {
    const from = new Date("2026-12-18T00:00:00Z");
    const to = new Date("2027-01-31T00:00:00Z");
    expect(expandCalendar(fx("calendar-display.ics"), { from, to, defaultTimeZone: "America/Chicago" })[0]).not.toHaveProperty("repeat");
  });
});

describe("display slides", () => {
  const events = expandCalendar(fx("calendar-display.ics"), {
    from: new Date(NOW.getTime() - 2 * 3_600_000),
    to: new Date(NOW.getTime() + 45 * 86_400_000),
    defaultTimeZone: "America/Chicago",
    eventUrl: (t) => `https://example.test/events/${t.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    includeRepeat: true,
  });
  const awards = parseNewsEntries(fx("news-display.xml"), "https://example.test").flatMap(awardsFromEntry);
  const latest = ["knightOfMonth", "familyOfMonth", "knightOfYear"].map((k) => awards.filter((a) => a.kind === k).sort((a, b) => b.period.localeCompare(a.period))[0]);
  const pictures = new Map<string, string | null>([
    ["https://example.test/news/january-2027-knight-of-the-month-announced", "https://files.example.test/pictures/2026/12/sample.jpeg"],
    ["https://example.test/events/4th-sunday-of-advent-breakfast", "https://files.example.test/pictures/2026/12/breakfast.jpeg"],
    ["https://example.test/events/the-forge", "https://files.example.test/pictures/2026/12/forge.jpeg"],
    ["https://example.test/events/men-s-movie-night", "https://files.example.test/pictures/2026/12/movie.jpeg"],
    ["https://example.test/events/monthly-council-meeting", "https://files.example.test/pictures/2026/12/shield.png"],
  ]);
  const slides = buildSlides(events, latest, pictures, { timeZone: "America/Chicago", councilName: "Council", councilNumber: "0000", joinUrl: "https://app.example.test/join", now: NOW });

  it("puts the slides in the order the council used", () => {
    expect(slides.map((s) => s.type)).toEqual(["meeting", "award", "award", "award", "weeklyGroups", "monthlyGroups", "event", "join"]);
  });

  it("shows the next council meeting, not the officers' meeting", () => {
    const m = slides[0];
    expect(m.type === "meeting" && m).toMatchObject({ heading: "Next Council Meeting", date: "Thursday, January 21, 2027", time: "7:00 PM", imageUrl: "https://files.example.test/pictures/2026/12/shield.png" });
    // A logo uploaded on the Slides tab comes first.
    const uploaded = buildSlides(events, [], pictures, { timeZone: "America/Chicago", councilName: "C", councilNumber: "0", joinUrl: "https://app.example.test/join", joinQrImageUrl: "https://app.example.test/api/display/uploads/joinQr?v=1", meetingLogoUrl: "https://app.example.test/api/display/uploads/meetingLogo?v=1", now: NOW });
    expect(uploaded[0]).toMatchObject({ type: "meeting", imageUrl: "https://app.example.test/api/display/uploads/meetingLogo?v=1" });
    expect(uploaded.at(-1)).toMatchObject({ type: "join", qrImageUrl: "https://app.example.test/api/display/uploads/joinQr?v=1", logoUrl: "https://app.example.test/api/display/uploads/meetingLogo?v=1" });
  });

  it("puts the Knights' meeting logo on the join slide, even with the meeting slide turned off", () => {
    expect(slides.at(-1)).toMatchObject({ type: "join", logoUrl: "https://files.example.test/pictures/2026/12/shield.png" });
    const show = { meeting: false };
    const noMeeting = buildSlides(events, [], pictures, { timeZone: "America/Chicago", councilName: "C", councilNumber: "0", joinUrl: "https://app.example.test/join", show, now: NOW });
    expect(noMeeting.map((s) => s.type)).not.toContain("meeting");
    expect(noMeeting.at(-1)).toMatchObject({ type: "join", logoUrl: "https://files.example.test/pictures/2026/12/shield.png" });
    expect(picturePages(events, [], show, NOW)).toContain("https://example.test/events/monthly-council-meeting");
  });

  it("places custom slides first, last or after a kind of slide", () => {
    const own = (id: string, after: CustomSlide["after"]): CustomSlide => ({ id, title: id, after });
    const placed = placeCustomSlides(slides, [own("a", "end"), own("b", "start"), own("c", "knightOfMonth"), own("d", "knightOfMonth"), own("e", "familyOfYear")]);
    expect(placed.map((s) => (s.type === "custom" ? s.id : s.type))).toEqual([
      "custom-b", "meeting", "award", "custom-c", "custom-d", "award", "award",
      // No Family of the Year slide right now: it goes where that slide would be.
      "custom-e", "weeklyGroups", "monthlyGroups", "event", "join", "custom-a",
    ]);
    expect(placeCustomSlides([], [own("a", "meeting")]).map((s) => s.type)).toEqual(["custom"]);
  });

  it("fills each kind of slide's standard layout with its content", () => {
    const ctx = { council: "0000", pictureUrl: (id: number | undefined) => (id === 7 ? "https://app.example.test/api/display/pictures/7?v=1" : null), meetingLogoUrl: "https://files.example.test/pictures/2026/12/shield.png", joinUrl: "https://app.example.test/join" };
    const meeting = resolveLayout(defaultLayout("meeting"), slides[0], ctx);
    expect(meeting.background.style).toBe("gradient");
    const words = meeting.parts.find((p) => p.id === "words");
    // The meeting has no location, so its line is left out.
    expect(words?.type === "text" && words.lines.map((l) => l.text)).toEqual(["Next Council Meeting", "Day:  Thursday, January 21, 2027", "Meeting Time:  7:00 PM"]);
    expect(meeting.parts.find((p) => p.id === "logo")).toMatchObject({ type: "image", imageUrl: "https://files.example.test/pictures/2026/12/shield.png" });

    const knight = slides.find((s) => s.type === "award" && s.kind === "knightOfMonth")!;
    const award = resolveLayout(defaultLayout("knightOfMonth"), knight, ctx);
    expect(award.parts.find((p) => p.id === "photo")).toMatchObject({ imageUrl: "https://files.example.test/pictures/2026/12/sample.jpeg" });
    const awardWords = award.parts.find((p) => p.id === "words");
    expect(awardWords?.type === "text" && awardWords.lines[0].text).toBe("Knight of the Month");
    expect(awardWords?.type === "text" && awardWords.lines[2].color).toBe("gold");

    const week = resolveLayout(defaultLayout("weeklyGroups"), slides.find((s) => s.type === "weeklyGroups")!, ctx);
    expect(week.parts.map((p) => p.type)).toEqual(["text", "groups", "text"]);
    expect(week.parts[2].type === "text" && week.parts[2].lines[0].text).toBe("Sponsored by: Council 0000");

    const join = resolveLayout(defaultLayout("join"), slides.at(-1)!, ctx);
    expect(join.parts.find((p) => p.type === "qr")).toMatchObject({ imageUrl: null, url: "https://app.example.test/join" });
    // A QR code picture from the library, and a deleted one falling back to the Tap to Join page.
    const withQr = { ...defaultLayout("join"), parts: defaultLayout("join").parts.map((p) => (p.type === "qr" ? { ...p, source: "library" as const, pictureId: 7 } : p)) };
    expect(resolveLayout(withQr, slides.at(-1)!, ctx).parts.find((p) => p.type === "qr")).toMatchObject({ imageUrl: "https://app.example.test/api/display/pictures/7?v=1", url: null });
    const gone = { ...withQr, parts: withQr.parts.map((p) => (p.type === "qr" ? { ...p, pictureId: 8 } : p)) };
    expect(resolveLayout(gone, slides.at(-1)!, ctx).parts.find((p) => p.type === "qr")).toMatchObject({ imageUrl: null, url: "https://app.example.test/join" });
  });

  it("draws custom slides from their own parts", () => {
    const ctx = { council: "0000", pictureUrl: () => null, meetingLogoUrl: null, joinUrl: "https://app.example.test/join" };
    const slide = { type: "custom" as const, id: "custom-1", title: "Fish fry" };
    const layout = {
      background: { style: "picture" as const, pictureId: 3 },
      parts: [
        { id: "t", type: "text" as const, x: 10, y: 10, w: 80, h: 20, align: "center" as const, valign: "top" as const, lines: [{ text: "Fish fry, Council {council}", size: 4, color: "gold" as const }, { text: "{heading}", size: 2, color: "white" as const }] },
        { id: "hid", type: "text" as const, x: 0, y: 0, w: 10, h: 10, hidden: true, align: "left" as const, valign: "top" as const, lines: [{ text: "Hidden", size: 2, color: "white" as const }] },
        { id: "q", type: "qr" as const, x: 70, y: 50, w: 20, h: 40, source: "link" as const, url: "https://example.test/fish" },
        { id: "g", type: "groups" as const, x: 0, y: 0, w: 10, h: 10 },
      ],
    };
    const r = resolveLayout(layout, slide, ctx);
    // The deleted background picture falls back to navy; hidden parts and group boxes off a group slide are left out.
    expect(r.background).toEqual({ style: "navy", imageUrl: null });
    expect(r.parts.map((p) => p.id)).toEqual(["t", "q"]);
    expect(r.parts[0].type === "text" && r.parts[0].lines.map((l) => l.text)).toEqual(["Fish fry, Council 0000"]);
    expect(r.parts[1]).toMatchObject({ url: "https://example.test/fish" });
    expect(fillLine("Day: {date}", {})).toBeNull();
    expect(fillLine("Plain words", {})).toBe("Plain words");
    expect(LayoutSchema.safeParse({ background: { style: "navy" }, parts: [{ id: "x", type: "text", x: 0, y: 0, w: 0, h: 10, align: "left", valign: "top", lines: [] }] }).success).toBe(false);
  });

  describe("widgets", () => {
    const news = parseNews(fx("news-display.xml"), "https://example.test");
    const data = widgetData(events, news, pictures, { timeZone: "America/Chicago", now: NOW });
    const ctx = { council: "0000", pictureUrl: () => null, meetingLogoUrl: null, joinUrl: null, widgets: data };
    const slide = { type: "custom" as const, id: "custom-1", title: "Wednesday groups" };
    const widget = (settings: Record<string, unknown>) => {
      const layout = LayoutSchema.parse({ background: { style: "navy" }, parts: [{ id: "w", type: "widget", x: 5, y: 20, w: 90, h: 70, source: "weekly", count: 6, pictures: true, look: "cards", ...settings }] });
      return resolveLayout(layout, slide, ctx).parts[0];
    };

    it("lists this week's groups from Monday, each at its time", () => {
      expect(data.weekly.map((i) => [i.title, i.when])).toEqual([
        ["The Forge", "Every Monday · 7:00 PM"],
        ["Reasonable Faith", "Every Wednesday · 6:00 PM"],
        ["Dads in Prayer", "Every Wednesday · 8:30 PM"],
        ["The Foxhole", "Every Saturday · 6:30 AM"],
      ]);
      expect(data.monthly.map((i) => i.title)).toEqual(["1st Wed. Votive Mass for St. Joseph", "Men's Movie Night"]);
      expect(data.events.map((i) => [i.title, i.when])).toEqual([["4th Sunday of Advent Breakfast", "Sunday, December 20 · 6:00 AM"]]);
      expect(data.news.length).toBeGreaterThan(0);
      expect(data.news[0].weekday).toBeNull();
    });

    it("shows only the day it's set to, with just the time", () => {
      expect(widget({ weekday: 3 })).toMatchObject({
        type: "widget",
        look: "cards",
        empty: null,
        items: [
          { title: "Reasonable Faith", detail: "6:00 PM", place: "", imageUrl: null },
          { title: "Dads in Prayer", detail: "8:30 PM", place: "", imageUrl: null },
        ],
      });
      const monday = widget({ weekday: 1, look: "list" });
      expect(monday).toMatchObject({ look: "list", items: [{ title: "The Forge", imageUrl: "https://files.example.test/pictures/2026/12/forge.jpeg" }] });
      expect(widget({ weekday: 1, pictures: false })).toMatchObject({ items: [{ title: "The Forge", imageUrl: null }] });
    });

    it("picks by words in the title and how many, and says what it was told when nothing matches", () => {
      expect(widget({ match: "FAITH" })).toMatchObject({ items: [{ title: "Reasonable Faith", detail: "Every Wednesday · 6:00 PM" }] });
      expect(widget({ count: 2 }).type === "widget" && (widget({ count: 2 }) as { items: unknown[] }).items).toHaveLength(2);
      expect(widget({ weekday: 2, empty: "No groups on Tuesday this week." })).toMatchObject({ items: [], empty: "No groups on Tuesday this week." });
      // Without a line for nothing, the widget isn't drawn.
      expect(widget({ weekday: 2 })).toBeUndefined();
      expect(LayoutSchema.safeParse({ background: { style: "navy" }, parts: [{ id: "w", type: "widget", x: 0, y: 0, w: 10, h: 10, source: "weekly", count: 13, pictures: true, look: "cards" }] }).success).toBe(false);
    });

    it("looks up the pictures a widget needs even with that kind of slide turned off", () => {
      const layout: Layout = { background: { style: "navy" }, parts: [{ id: "w", type: "widget", x: 0, y: 0, w: 10, h: 10, source: "weekly", count: 6, pictures: true, look: "list" }] };
      const sources = widgetSources([layout]);
      expect([...sources]).toEqual(["weekly"]);
      const off = { weeklyGroups: false, monthlyGroups: false, event: false };
      expect(picturePages(events, [], off, NOW)).not.toContain("https://example.test/events/the-forge");
      expect(picturePages(events, [], off, NOW, sources)).toContain("https://example.test/events/the-forge");
      expect(widgetSources([{ ...layout, parts: [{ ...layout.parts[0], pictures: false } as Layout["parts"][number]] }]).size).toBe(0);
    });
  });

  it("uses the full-size picture from the post's page, else the feed's", () => {
    const knight = slides.find((s) => s.type === "award" && s.kind === "knightOfMonth");
    expect(knight).toMatchObject({ heading: "Knight of the Month", period: "January 2027", displayName: "Knight Sample Person", imageUrl: "https://files.example.test/pictures/2026/12/sample.jpeg",
      text: "Brother Knight Sample Person has been chosen as the January Knight of the Month!" });
    const family = slides.find((s) => s.type === "award" && s.kind === "familyOfMonth");
    expect(family).toMatchObject({ imageUrl: "https://example.test/thumb/pictures-news/2026/12/sample%20family.png" });
    const year = slides.find((s) => s.type === "award" && s.kind === "knightOfYear");
    expect(year).toMatchObject({ heading: "2026 Knight of the Year", period: "", displayName: "Father Sample Priest", note: null });
  });

  it("lays out this week's groups by day from Monday", () => {
    const w = slides.find((s) => s.type === "weeklyGroups");
    expect(w?.type === "weeklyGroups" && w.days).toEqual([
      { weekday: "Monday", items: [{ title: "The Forge", time: "7:00 PM", location: "", imageUrl: "https://files.example.test/pictures/2026/12/forge.jpeg" }] },
      { weekday: "Wednesday", items: [{ title: "Reasonable Faith", time: "6:00 PM", location: "", imageUrl: null }, { title: "Dads in Prayer", time: "8:30 PM", location: "", imageUrl: null }] },
      { weekday: "Saturday", items: [{ title: "The Foxhole", time: "6:30 AM", location: "Basement Room #3", imageUrl: null }] },
    ]);
  });

  it("lists monthly gatherings with when they happen", () => {
    const m = slides.find((s) => s.type === "monthlyGroups");
    expect(m?.type === "monthlyGroups" && m.items.map((i) => [i.title, i.when, i.time, i.imageUrl])).toEqual([
      ["1st Wed. Votive Mass for St. Joseph", "1st Wednesday of the month", "6:45 AM", null],
      ["Men's Movie Night", "4th Sunday of the month", "7:30 PM", "https://files.example.test/pictures/2026/12/movie.jpeg"],
    ]);
  });

  it("gives one-time events their picture and a short description", () => {
    const e = slides.find((s) => s.type === "event");
    expect(e).toMatchObject({ title: "4th Sunday of Advent Breakfast", date: "Sunday, December 20, 2026", time: "6:00 AM", imageUrl: "https://files.example.test/pictures/2026/12/breakfast.jpeg", summary: "Help serve breakfast after every Mass. Sign up to volunteer." });
  });

  it("asks for each group's, the meeting's and each event's page once", () => {
    const pages = picturePages(events, latest, {}, NOW);
    expect(pages).toContain("https://example.test/events/monthly-council-meeting");
    expect(pages).toContain("https://example.test/events/the-forge");
    expect(pages).toContain("https://example.test/events/men-s-movie-night");
    expect(pages).toContain("https://example.test/events/4th-sunday-of-advent-breakfast");
    expect(pages).not.toContain("https://example.test/events/monthly-officer-meeting");
    expect(new Set(pages).size).toBe(pages.length);
    expect(picturePages(events, latest, { weeklyGroups: false }, NOW)).not.toContain("https://example.test/events/the-forge");
  });

  it("drops a month award once its month is long past", () => {
    const old = buildSlides([], [awards.find((a) => a.period === "2026-11")!], new Map(), { timeZone: "America/Chicago", councilName: "C", councilNumber: "0", joinUrl: null, now: new Date("2027-03-15T12:00:00Z") });
    expect(old).toEqual([]);
  });
});

describe("GET /api/display", () => {
  // The council website in the test configuration; the events page fixture's own links are moved onto it.
  const SITE = "https://cathedralknights.church";
  const eventsFixture = () => fx("events-page.html").replaceAll("https://example.test", SITE);
  let db: DB;
  let fetched: string[];
  let newsDown = false;
  let eventsPage: string | null = null;
  const fetchText = async (url: string) => {
    fetched.push(url);
    if (url.endsWith(".ics")) return fx("calendar-display.ics");
    if (url === `${SITE}/events`) {
      if (eventsPage === null) throw new Error("down");
      return eventsPage;
    }
    if (url.includes("newsRSS")) {
      if (newsDown) throw new Error("down");
      return fx("news-display.xml");
    }
    return `<img src="https://files.example.test/1/pictures/2026/12/${url.split("/").pop()}.jpeg">`;
  };

  beforeEach(() => {
    initConfig(process.env);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    db = openDb(":memory:");
    fetched = [];
    newsDown = false;
    eventsPage = null;
  });
  afterEach(() => vi.useRealTimers());

  it("serves the loop and keeps the winners when the news feed is down", async () => {
    const app = createApp(db, { fetchText });
    const res = await app.request("/api/display", { headers: await tvHeaders(app, db) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ timeZone: "America/Chicago", slideSeconds: 12, refreshSeconds: 900 });
    expect(body.slides.filter((s: { type: string }) => s.type === "award")).toHaveLength(3);
    expect(body.slides.at(-1)).toMatchObject({ type: "join", url: "https://app.example.test/join" });
    // The newer posts' pages were read for their full-size photo; the older post's photo was already in the feed.
    expect(fetched).toContain("https://example.test/news/january-2027-knight-of-the-month-announced");
    expect(fetched).not.toContain("https://example.test/news/november-2026-family-of-the-month-announced");

    newsDown = true;
    const again = await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json();
    expect(again.slides.filter((s: { type: string }) => s.type === "award")).toHaveLength(3);
  });

  it("takes event pictures from the website's events page instead of reading each event's page", async () => {
    eventsPage = eventsFixture();
    const app = createApp(db, { fetchText });
    const body = await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json();
    type Item = { title: string; imageUrl: string | null };
    const monthly: Item[] = body.slides.find((s: { type: string }) => s.type === "monthlyGroups").items;
    expect(monthly.find((i) => i.title === "Men's Movie Night")?.imageUrl).toBe("https://files.example.test/29526/pictures/2026/12/Mens%20Movie%20Night-1.jpeg?t=1797356156000");
    const weekly: Item[] = body.slides.find((s: { type: string }) => s.type === "weeklyGroups").days.flatMap((d: { items: Item[] }) => d.items);
    expect(weekly.find((i) => i.title === "The Forge")?.imageUrl).toBe("https://files.example.test/29526/pictures/2026/12/The%20Forge.jpeg?t=1797355310000");
    // Listed events' pages aren't read; the others still are.
    expect(fetched).toContain(`${SITE}/events`);
    expect(fetched.filter((u) => /men#tabContent|\/events\/(the-forge|men-s-movie-night)/.test(u))).toEqual([]);
    expect(fetched).toContain(`${SITE}/events/reasonable-faith`);
  });

  it("fills a custom slide's widget with that day's groups and their logos", async () => {
    eventsPage = eventsFixture();
    await addCustomSlide(db, "Saturday men's group", {
      background: { style: "gradient" },
      parts: [{ id: "w", type: "widget", x: 6, y: 20, w: 88, h: 70, source: "weekly", weekday: 6, count: 4, pictures: true, look: "cards" }],
    });
    const app = createApp(db, { fetchText });
    const body = await (await app.request("/api/display", { headers: await tvHeaders(app, db) })).json();
    const custom = body.slides.find((s: { type: string }) => s.type === "custom");
    expect(custom.layout.parts).toEqual([
      { id: "w", type: "widget", x: 6, y: 20, w: 88, h: 70, look: "cards", empty: null, items: [
        { title: "The Foxhole", detail: "6:30 AM", place: "Basement Room #3", imageUrl: "https://files.example.test/29526/pictures/2026/12/The%20Foxhole.jpeg?t=1797355259000" },
      ] },
    ]);
  });

  it("links events to the pages the events page gives them in the app's events list", async () => {
    eventsPage = eventsFixture();
    const app = createApp(db, { fetchText });
    const { events } = await (await app.request("/api/events?days=60")).json();
    const url = (t: string) => events.find((e: { title: string }) => e.title === t)?.url;
    expect(url("Men's Movie Night")).toBe(`${SITE}/men#tabContent_7714909`);
    expect(url("Reasonable Faith")).toBe(`${SITE}/events/reasonable-faith`);
  });
});
