import { config } from "../config.js";
import type { DB } from "../db.js";
import { displaySettings } from "../settings.js";
import { eventTitleKey, expandCalendar, type ListedEvent, listedEvents, listedEventUrl } from "./calendar.js";
import { awardsFromEntry, buildSlides, latestAwards, meetingPicture, pagePictures, picturePages, saveAwards, type Slide, widgetData, type WidgetData } from "./display.js";
import { defaultLayout, layoutKey, listCustomSlides, moveOldUploads, pictureUrls, resolveLayout, savedLayouts, widgetSources } from "../display-layouts.js";
import { type CustomSlideRow, type Layout } from "../display-layouts.js";
import { type LibraryPicture, listLibrary } from "../display-uploads.js";
import type { SlideKind } from "../settings.js";
import { parseNewsEntries } from "./news.js";

/** The website's events page, which lists each upcoming event with its link and picture. */
export const eventsPageUrl = () => `${config.council.website.replace(/\/$/, "")}/events`;

export interface DisplayFeed {
  generatedAt: string;
  timeZone: string;
  council: { name: string; number: string; website: string };
  slideSeconds: number;
  refreshSeconds: number;
  slides: Slide[];
}

/**
 * The Apple TV display's loop, as /api/display serves it and the dashboard's Slides tab previews it: built from the
 * council's calendar and news posts on the website, with the Slides tab's settings. Either feed can be down: the award
 * winners already saved and whatever the other feed gives still come through. Null when both feeds are down and
 * nothing is left to show.
 */
export async function loadDisplay(db: DB, fetchText: (url: string) => Promise<string>): Promise<DisplayFeed | null> {
  return (await loadDisplayParts(db, fetchText)).feed;
}

/** What the Slides tab's editor needs besides the feed: the slides before their layouts, and what layouts are filled with. */
export interface DisplayParts {
  feed: DisplayFeed | null;
  built: Slide[];
  library: LibraryPicture[];
  layouts: Partial<Record<SlideKind, Layout>>;
  custom: CustomSlideRow[];
  meetingLogoUrl: string | null;
  joinUrl: string;
  /** What the widgets can list right now. */
  widgets: WidgetData;
}

export async function loadDisplayParts(db: DB, fetchText: (url: string) => Promise<string>): Promise<DisplayParts> {
  const tz = config.council.timeZone;
  const from = new Date(Date.now() - 2 * 3_600_000);
  const to = new Date(Date.now() + 45 * 86_400_000);
  const [ics, xml, settings, eventsHtml] = await Promise.all([
    fetchText(config.feeds.calendar).catch((e) => {
      console.error("display: calendar feed failed", e);
      return null;
    }),
    fetchText(config.feeds.news).catch((e) => {
      console.error("display: news feed failed", e);
      return null;
    }),
    displaySettings(db),
    // The website's events page: each event's real page and its picture, which the calendar feed doesn't carry.
    fetchText(eventsPageUrl()).catch((e) => {
      console.error("display: events page failed", e);
      return null;
    }),
  ]);
  const listed = eventsHtml ? listedEvents(eventsHtml, config.council.website) : new Map<string, ListedEvent>();
  const events = ics ? expandCalendar(ics, { from, to, defaultTimeZone: tz, eventUrl: listedEventUrl(listed, config.council.website), includeRepeat: true }) : [];
  // Events on the events page take their picture from there; their pages aren't read one by one.
  const fromListing = new Map<string, string | null>();
  for (const e of events) {
    const l = listed.get(eventTitleKey(e.title));
    if (l && e.url) fromListing.set(e.url, l.imageUrl);
  }
  const entries = xml ? parseNewsEntries(xml, config.council.website) : [];
  if (xml) await saveAwards(db, entries.flatMap(awardsFromEntry));
  const awards = await latestAwards(db);
  await moveOldUploads(db);
  const [library, layouts, custom] = await Promise.all([listLibrary(db), savedLayouts(db), listCustomSlides(db)]);
  // Pictures from the website's pages: newer posts only carry a small copy in the feed, and events carry none.
  const sources = widgetSources([...Object.values(layouts), ...custom.filter((c) => c.shown).map((c) => c.layout)]);
  const pages = picturePages(events, awards, settings.show, new Date(), sources).filter((p) => !fromListing.has(p));
  const pictures = await pagePictures(db, pages, fetchText, 6);
  for (const [url, image] of fromListing) pictures.set(url, image);
  const widgets: WidgetData = widgetData(events, entries.map((e) => e.item), pictures, { timeZone: tz });
  const joinUrl = `${config.publicUrl}/join`;
  const built = buildSlides(events, awards, pictures, {
    timeZone: tz,
    councilName: config.council.name,
    councilNumber: config.council.number,
    joinUrl,
    show: settings.show,
    customSlides: custom.filter((c) => c.shown).map((c) => ({ id: String(c.id), title: c.title, after: c.after })),
  });
  // Each slide carries its layout, filled in with its content, for the TV and the preview to draw.
  const ctx = { council: config.council.number, pictureUrl: pictureUrls(library, config.publicUrl), meetingLogoUrl: meetingPicture(events, pictures), joinUrl, widgets };
  const customLayouts = new Map(custom.map((c) => [`custom-${c.id}`, c.layout]));
  const slides: Slide[] = built.map((s) => {
    const key = layoutKey(s);
    const layout = key ? (layouts[key] ?? defaultLayout(key)) : customLayouts.get(s.id);
    return layout ? { ...s, layout: resolveLayout(layout, s, ctx) } : s;
  });
  const parts = { built, library, layouts, custom, meetingLogoUrl: ctx.meetingLogoUrl, joinUrl, widgets };
  if (!ics && !xml && !slides.length) return { feed: null, ...parts };
  const feed: DisplayFeed = {
    generatedAt: new Date().toISOString(),
    timeZone: tz,
    council: { name: config.council.name, number: config.council.number, website: config.council.website },
    slideSeconds: settings.slideSeconds,
    refreshSeconds: config.display.refreshSeconds,
    slides,
  };
  return { feed, ...parts };
}
