import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DB } from "../src/db.js";
import { openSqlite as openDb } from "../src/platform/node-sqlite.js";
import { describeRepeat, expandCalendar } from "../src/feeds/calendar.js";
import { parseNews, parseNewsEntries } from "../src/feeds/news.js";
import { awardDisplayName, awardName, awardsFromEntry, buildSlides, latestAwards, pagePicture, pagePictures, picturePages, placePictureSlides, saveAwards, type PictureSlide } from "../src/feeds/display.js";
import { createApp } from "../src/app.js";
import { initConfig } from "../src/config.js";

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

  it("places picture slides first, last or after a kind of slide", () => {
    const pic = (id: string, after: PictureSlide["after"]): PictureSlide => ({ id, title: id, imageUrl: `https://app.example.test/api/display/pictures/${id}?v=1`, after });
    const placed = placePictureSlides(slides, [pic("a", "end"), pic("b", "start"), pic("c", "knightOfMonth"), pic("d", "knightOfMonth"), pic("e", "familyOfYear")]);
    expect(placed.map((s) => (s.type === "picture" ? s.id : s.type))).toEqual([
      "picture-b", "meeting", "award", "picture-c", "picture-d", "award", "award",
      // No Family of the Year slide right now: it goes where that slide would be.
      "picture-e", "weeklyGroups", "monthlyGroups", "event", "join", "picture-a",
    ]);
    expect(placePictureSlides([], [pic("a", "meeting")]).map((s) => s.type)).toEqual(["picture"]);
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
  let db: DB;
  let fetched: string[];
  let newsDown = false;
  const fetchText = async (url: string) => {
    fetched.push(url);
    if (url.endsWith(".ics")) return fx("calendar-display.ics");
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
  });
  afterEach(() => vi.useRealTimers());

  it("serves the loop and keeps the winners when the news feed is down", async () => {
    const app = createApp(db, { fetchText });
    const res = await app.request("/api/display");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ timeZone: "America/Chicago", slideSeconds: 12, refreshSeconds: 900 });
    expect(body.slides.filter((s: { type: string }) => s.type === "award")).toHaveLength(3);
    expect(body.slides.at(-1)).toMatchObject({ type: "join", url: "https://app.example.test/join" });
    // The newer posts' pages were read for their full-size photo; the older post's photo was already in the feed.
    expect(fetched).toContain("https://example.test/news/january-2027-knight-of-the-month-announced");
    expect(fetched).not.toContain("https://example.test/news/november-2026-family-of-the-month-announced");

    newsDown = true;
    const again = await (await app.request("/api/display")).json();
    expect(again.slides.filter((s: { type: string }) => s.type === "award")).toHaveLength(3);
  });
});
