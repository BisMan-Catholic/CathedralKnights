import { config } from "../config.js";
import type { DB } from "../db.js";
import { displaySettings } from "../settings.js";
import { expandCalendar, websiteEventUrl } from "./calendar.js";
import { awardsFromEntry, buildSlides, latestAwards, pagePictures, picturePages, saveAwards, type Slide } from "./display.js";
import { shownPictureSlides, uploadUrls } from "../display-uploads.js";
import { parseNewsEntries } from "./news.js";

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
  const tz = config.council.timeZone;
  const from = new Date(Date.now() - 2 * 3_600_000);
  const to = new Date(Date.now() + 45 * 86_400_000);
  const [ics, xml, settings] = await Promise.all([
    fetchText(config.feeds.calendar).catch((e) => {
      console.error("display: calendar feed failed", e);
      return null;
    }),
    fetchText(config.feeds.news).catch((e) => {
      console.error("display: news feed failed", e);
      return null;
    }),
    displaySettings(db),
  ]);
  const events = ics ? expandCalendar(ics, { from, to, defaultTimeZone: tz, eventUrl: websiteEventUrl(config.council.website), includeRepeat: true }) : [];
  if (xml) await saveAwards(db, parseNewsEntries(xml, config.council.website).flatMap(awardsFromEntry));
  const awards = await latestAwards(db);
  // Pictures from the website's pages: newer posts only carry a small copy in the feed, and events carry none.
  const [pictures, uploads, pictureSlides] = await Promise.all([
    pagePictures(db, picturePages(events, awards, settings.show), fetchText, 6),
    uploadUrls(db, config.publicUrl),
    shownPictureSlides(db, config.publicUrl),
  ]);
  const slides = buildSlides(events, awards, pictures, {
    timeZone: tz,
    councilName: config.council.name,
    councilNumber: config.council.number,
    joinUrl: `${config.publicUrl}/join`,
    joinQrImageUrl: uploads.joinQr ?? null,
    meetingLogoUrl: uploads.meetingLogo ?? null,
    show: settings.show,
    pictureSlides,
  });
  if (!ics && !xml && !slides.length) return null;
  return {
    generatedAt: new Date().toISOString(),
    timeZone: tz,
    council: { name: config.council.name, number: config.council.number, website: config.council.website },
    slideSeconds: settings.slideSeconds,
    refreshSeconds: config.display.refreshSeconds,
    slides,
  };
}
