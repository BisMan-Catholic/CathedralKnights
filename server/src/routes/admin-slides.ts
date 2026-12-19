import type { Hono } from "hono";
import type { DB } from "../db.js";
import { loadDisplay } from "../feeds/display-feed.js";
import type { Slide } from "../feeds/display.js";
import { config } from "../config.js";
import {
  addPictureSlide, deletePictureSlide, deleteUpload, getUpload, isPicturePlacement, isUploadKind, listPictureSlides, MAX_PICTURE_SLIDE_BYTES, MAX_PICTURE_SLIDES,
  MAX_UPLOAD_BYTES, PICTURE_PLACEMENTS, saveUpload, sniffImage, updatePictureSlide, type UploadKind, uploadUrls,
} from "../display-uploads.js";
import type { PicturePlacement } from "../feeds/display.js";
import { displaySettings, MAX_SLIDE_SECONDS, MIN_SLIDE_SECONDS, saveDisplaySettings, SLIDE_KINDS, type SlideKind } from "../settings.js";
import { esc } from "../util/html.js";
import { type AdminEnv, officerPage } from "./admin-auth.js";

/** What each kind of slide is called on the Slides tab, and where its content comes from. */
const KINDS: Record<SlideKind, { label: string; from: string }> = {
  meeting: { label: "Next Council Meeting", from: "The next calendar event named Council Meeting." },
  knightOfMonth: { label: "Knight of the Month", from: "The newest news post titled like “January 2027 Knight of the Month announced”." },
  familyOfMonth: { label: "Family of the Month", from: "The newest news post titled like “January 2027 Family of the Month announced”." },
  knightOfYear: { label: "Knight of the Year", from: "The newest news post titled like “2026 Knight of the Year announced”." },
  familyOfYear: { label: "Family of the Year", from: "The newest news post titled like “2026 Family of the Year announced”." },
  weeklyGroups: { label: "Weekly men's groups", from: "Calendar events that repeat every week, by day." },
  monthlyGroups: { label: "Monthly gatherings", from: "Calendar events that repeat every month." },
  event: { label: "Upcoming events", from: "The next six one-time calendar events, each with its picture from the website." },
  join: { label: "Calling all Cathedral Men!", from: "The council meeting logo and a QR code that opens the Tap to Join page." },
};

const UPLOADS: Record<UploadKind, { label: string; about: string }> = {
  joinQr: { label: "Join slide QR code", about: "Shown on Calling all Cathedral Men!. Without one, the TV makes a QR code that opens the Tap to Join page." },
  meetingLogo: { label: "Council meeting logo", about: "Shown on Next Council Meeting and Calling all Cathedral Men!. Without one, they use the meeting's picture on the website." },
};

/** Where a picture slide can go, as the Slides tab names it. */
const placementLabel = (p: PicturePlacement) => (p === "start" ? "First" : p === "end" ? "Last" : `After ${KINDS[p].label}`);
const placementSelect = (id: string, current: PicturePlacement) =>
  `<select id="${id}" name="after">${PICTURE_PLACEMENTS.map((p) => `<option value="${p}"${p === current ? " selected" : ""}>${esc(placementLabel(p))}</option>`).join("")}</select>`;

/** The same pages the Apple TV shows: the week's groups on one page, monthly gatherings in pages of up to three boxes, kept even. */
function pages(slides: Slide[]): Slide[] {
  const chunks = <T>(items: T[]): T[][] => {
    if (items.length <= 3) return items.length ? [items] : [];
    const count = Math.ceil(items.length / 3);
    const base = Math.floor(items.length / count);
    const extra = items.length % count;
    const out: T[][] = [];
    let start = 0;
    for (let i = 0; i < count; i++) {
      const size = base + (i < extra ? 1 : 0);
      out.push(items.slice(start, start + size));
      start += size;
    }
    return out;
  };
  return slides.flatMap((s): Slide[] => {
    if (s.type === "monthlyGroups") return chunks(s.items).map((items) => ({ ...s, items }));
    return [s];
  });
}

const img = (url: string | null, cls: string) => (url ? `<img class="${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "");

/**
 * One slide, drawn roughly as the TV draws it, scaled to the preview's width. Every slide has the same margins; the
 * player's script shrinks a slide's type and pictures (the --s scale) until everything fits inside them, as the TV does.
 */
function slideHtml(s: Slide, councilNumber: string): string {
  const sponsor = `<p class="tv-sponsor">Sponsored by: Council ${esc(councilNumber)}</p>`;
  const slide = (background: string, layout: string, content: string) =>
    `<div class="tv ${background}"><div class="tv-in"><div class="tv-c ${layout}">${content}</div></div></div>`;
  switch (s.type) {
    case "meeting":
      return slide("tv-gradient", "tv-row", `<div class="tv-grow"><p class="tv-h gold">${esc(s.heading)}</p><p class="tv-l gold">Day: ${esc(s.date)}</p><p class="tv-l gold">Meeting Time: ${esc(s.time)}</p>${s.location ? `<p class="tv-m gold">${esc(s.location)}</p>` : ""}</div>${img(s.imageUrl, "tv-logo")}`);
    case "award": {
      const words = `<p class="tv-h">${esc(s.heading)}</p>${s.period ? `<p class="tv-l">${esc(s.period)}</p>` : ""}${s.text ? `<p class="tv-m gold tv-text">${esc(s.text)}</p>` : s.displayName ? `<p class="tv-l gold">${esc(s.displayName)}</p>` : '<p class="tv-m muted-tv">No name found in the post</p>'}${s.note ? `<p class="tv-s">${esc(s.note)}</p>` : ""}`;
      return s.imageUrl ? slide("tv-navy", "tv-row", `${img(s.imageUrl, "tv-photo")}<div class="tv-grow">${words}</div>`) : slide("tv-navy", "tv-col", words);
    }
    case "weeklyGroups":
      return slide("tv-gradient", "tv-col", `<p class="tv-h gold">${esc(s.heading)}</p><p class="tv-m gold">${esc(s.subheading)}</p><div class="tv-boxes tv-week">${s.days
        .map((d) => `<div class="tv-box"><p class="tv-m gold">${esc(d.weekday)}</p>${d.items.map((i) => `<div class="tv-item">${img(i.imageUrl, "tv-group-logo")}<p class="tv-xs gold">${esc(i.title)}<br><i>${esc(i.time)}</i></p></div>`).join("")}</div>`)
        .join("")}</div>${sponsor}`);
    case "monthlyGroups":
      return slide("tv-gradient", "tv-col", `<p class="tv-h gold">${esc(s.heading)}</p><p class="tv-m gold">${esc(s.subheading)}</p><div class="tv-boxes">${s.items
        .map((i) => `<div class="tv-box">${img(i.imageUrl, "tv-group-logo")}<p class="tv-s gold">${esc(i.when)}</p><p class="tv-m">${esc(i.title)}</p><p class="tv-s gold"><i>${esc(i.time)}</i></p><p class="tv-xs">Next: ${esc(i.next)}</p></div>`)
        .join("")}</div>${sponsor}`);
    case "event":
      return slide("tv-gradient", "tv-row tv-event", `${img(s.imageUrl, "tv-flyer")}<div${s.imageUrl ? ' class="tv-grow"' : ' class="tv-center"'}><p class="tv-xs gold">UPCOMING EVENT</p><p class="tv-h gold">${esc(s.title)}</p><p class="tv-m">${esc(s.time ? `${s.date} · ${s.time}` : s.date)}</p>${s.location ? `<p class="tv-s">${esc(s.location)}</p>` : ""}${s.summary ? `<p class="tv-xs">${esc(s.summary)}</p>` : ""}</div>`);
    case "join":
      return slide("tv-navy", "tv-row", `<div class="tv-grow">${img(s.logoUrl, "tv-join-logo")}<p class="tv-h">${esc(s.heading)}</p><p class="tv-l">${esc(s.body)}</p></div><div class="tv-join-qr">${s.qrImageUrl ? `<img class="tv-qr" src="${esc(s.qrImageUrl)}" alt="">` : '<div class="tv-qr">QR code</div>'}<p class="tv-m">Scan to join today!</p>${s.qrImageUrl ? "" : `<p class="tv-xs muted-tv">Made for ${esc(s.url)}</p>`}</div>`);
    case "picture":
      return `<div class="tv tv-navy"><div class="tv-in tv-pic"><img src="${esc(s.imageUrl)}" alt="${esc(s.title)}" loading="lazy"></div></div>`;
  }
}

const PREVIEW_STYLE = `<style>
.tv{position:relative;aspect-ratio:16/9;container-type:inline-size;border-radius:12px;overflow:hidden;color:#fff;font-family:Georgia,"Times New Roman",serif;line-height:1.25;text-align:center}
.tv-in{--s:1;position:absolute;inset:0;padding:4cqw 6cqw;display:flex;flex-direction:column;justify-content:center;overflow:hidden}
.tv-c{flex:none;width:100%}.tv p{margin:0 0 calc(1cqw*var(--s))}.tv-navy{background:#0b2a55}.tv-gradient{background:linear-gradient(to top right,#0b2a55 50%,rgba(226,179,60,.9))}
.tv-row{display:flex;align-items:center;gap:calc(4cqw*var(--s));text-align:left}.tv-col{display:flex;flex-direction:column;align-items:center}.tv-center{text-align:center;flex:1}.tv-grow{flex:1;min-width:0}
.tv-h{font-size:calc(4.6cqw*var(--s))}.tv-l{font-size:calc(3.2cqw*var(--s))}.tv-m{font-size:calc(2.5cqw*var(--s))}.tv-s{font-size:calc(1.9cqw*var(--s))}.tv-xs{font-size:calc(1.5cqw*var(--s))}.gold{color:#e2b33c}.muted-tv{opacity:.7}
.tv-text{white-space:pre-line}.tv-photo{max-height:calc(46cqw*var(--s));max-width:calc(34cqw*var(--s));border-radius:.8cqw;flex:none}.tv-flyer{max-height:calc(48cqw*var(--s));max-width:43%;border-radius:.8cqw;flex:none}
.tv-boxes{display:flex;gap:calc(3cqw*var(--s));justify-content:center;margin:calc(1.6cqw*var(--s)) 0;width:100%}.tv-box{flex:0 1 26cqw;min-width:0;padding:calc(1.6cqw*var(--s));border-radius:1.6cqw;background:#0b2a55;border:.2cqw solid rgba(226,179,60,.55);box-shadow:0 0 1.6cqw rgba(226,179,60,.55)}
.tv-box{overflow-wrap:break-word}.tv-week{gap:calc(1.4cqw*var(--s))}.tv-week .tv-box>.tv-m{font-size:calc(2cqw*var(--s))}.tv-week .tv-box{flex:1 1 0;max-width:24cqw;padding:calc(1.2cqw*var(--s)) calc(.8cqw*var(--s))}.tv-item{margin-top:calc(.8cqw*var(--s))}
.tv-group-logo{display:block;margin:0 auto calc(.4cqw*var(--s));max-width:100%;max-height:calc(9cqw*var(--s));object-fit:contain;border-radius:.6cqw}.tv-logo{max-height:calc(40cqw*var(--s));max-width:32cqw;object-fit:contain;flex:none}
.tv-join-logo{display:block;max-height:calc(14cqw*var(--s));max-width:100%;object-fit:contain;margin-bottom:calc(1.5cqw*var(--s))}.tv-join-qr{flex:none;display:flex;flex-direction:column;align-items:center}
.uploads img.current{max-width:160px;max-height:160px;display:block;margin:6px 0;border-radius:8px;background:#fff}
.tv-sponsor{font-size:calc(1.9cqw*var(--s));color:#e2b33c;margin-top:calc(.6cqw*var(--s))!important}.tv-qr{width:calc(30cqw*var(--s));height:calc(30cqw*var(--s));padding:calc(1cqw*var(--s));object-fit:contain;background:#fff;color:#0b2a55;border-radius:.8cqw;display:flex;align-items:center;justify-content:center;font:600 calc(1.6cqw*var(--s)) sans-serif;margin-bottom:calc(1.2cqw*var(--s))}
.tv-pic{align-items:center;padding:3cqw 4cqw}.tv-pic img{max-width:100%;max-height:100%;min-height:0;object-fit:contain;border-radius:.6cqw}
.player .tv{display:none}.player .tv.on{display:block}.player-bar{display:flex;align-items:center;gap:10px;margin-top:10px}.player-bar button{margin:0;padding:8px 14px;font-size:15px}
.kinds label.check{margin:8px 0 2px}.kinds .muted{margin:0 0 6px 26px}
.pictures img.current{max-width:240px;max-height:135px;display:block;margin:6px 0;border-radius:6px;background:#0b2a55}.pictures .picture{border-top:1px solid rgba(127,127,127,.2);padding-top:10px;margin-top:12px}
.pictures .picture form{display:inline-block;margin-right:8px}.pictures select{max-width:22em}
</style>`;

/** Shows one page at a time and moves on every few seconds, like the TV; Previous, Pause and Next do what the remote does. */
const PLAYER_SCRIPT = (seconds: number) => `<script>(() => {
  const player = document.getElementById("player");
  if (!player) return;
  const slides = [...player.querySelectorAll(".tv")];
  const count = document.getElementById("player-count");
  const pause = document.getElementById("player-pause");
  let i = 0, paused = false, timer;
  // Shrinks a slide's type and pictures in small steps until all of it fits inside the margins, like the TV.
  const fit = (slide) => {
    const inner = slide.querySelector(".tv-in"), content = slide.querySelector(".tv-c");
    if (!inner || !content) return;
    const style = getComputedStyle(inner);
    const room = inner.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    let scale = 1;
    inner.style.setProperty("--s", "1");
    while (scale > 0.32 && (content.offsetHeight > room + 1 || content.scrollWidth > content.clientWidth + 1)) {
      scale -= 0.04;
      inner.style.setProperty("--s", scale.toFixed(2));
    }
  };
  const show = (n) => { i = (n + slides.length) % slides.length; slides.forEach((s, k) => s.classList.toggle("on", k === i)); count.textContent = (i + 1) + " of " + slides.length; fit(slides[i]); };
  // A picture that loads after the slide is shown changes its size, so fit it again.
  player.addEventListener("load", (e) => { const slide = e.target.closest && e.target.closest(".tv"); if (slide && slide.classList.contains("on")) fit(slide); }, true);
  window.addEventListener("resize", () => fit(slides[i]));
  const start = () => { clearInterval(timer); if (!paused && slides.length > 1) timer = setInterval(() => show(i + 1), ${seconds * 1000}); };
  document.getElementById("player-prev").onclick = () => { show(i - 1); start(); };
  document.getElementById("player-next").onclick = () => { show(i + 1); start(); };
  pause.onclick = () => { paused = !paused; pause.textContent = paused ? "Play" : "Pause"; start(); };
  show(0); start();
})();</script>`;

/** The Slides tab: what the Apple TV display shows. Every officer can see it; officers who aren't read only change it. */
export function slidesRoutes(admin: Hono<AdminEnv>, db: DB, fetchText: (url: string) => Promise<string>) {
  admin.get("/slides", async (c) => {
    const o = c.get("officer");
    const settings = await displaySettings(db);
    const uploaded = await uploadUrls(db, config.publicUrl);
    const pictureSlides = await listPictureSlides(db);
    const feed = await loadDisplay(db, fetchText).catch(() => null);
    const shown = feed ? pages(feed.slides) : [];
    const off = SLIDE_KINDS.filter((k) => !settings.show[k]).map((k) => KINDS[k].label);
    const ok = c.req.query("ok");
    const error = c.req.query("error");
    const preview = !feed
      ? `<p class="bad">Couldn't read the council website just now, so there's nothing to preview. The TV keeps showing its last slides.</p>`
      : shown.length
        ? `<div class="player" id="player">${shown.map((s) => slideHtml(s, feed.council.number)).join("")}</div>
          <div class="player-bar"><button type="button" class="btn secondary" id="player-prev">Previous</button><button type="button" class="btn secondary" id="player-pause">Pause</button><button type="button" class="btn secondary" id="player-next">Next</button><span class="muted" id="player-count"></span></div>
          ${PLAYER_SCRIPT(settings.slideSeconds)}`
        : `<p>No slides to show right now. Turn on more kinds of slide, or post events and news on the website.</p>`;
    return c.html(
      officerPage(
        o,
        "slides",
        "Slides",
        `${PREVIEW_STYLE}${ok ? `<div class="card ok">${esc(ok)}</div>` : ""}${error ? `<div class="card"><p class="bad">${esc(error)}</p></div>` : ""}
        <div class="card"><h2>Preview</h2>
          <p class="muted">What the Apple TV display shows now, ${shown.length} ${shown.length === 1 ? "page" : "pages"} at ${settings.slideSeconds} seconds each.${off.length ? ` Turned off: ${esc(off.join(", "))}.` : ""} The TV picks up changes, on the website or here, within about 15 minutes.</p>
          ${preview}
        </div>
        <div class="card uploads"><h2>Pictures for the slides</h2>
          <p class="muted">PNG or JPEG, up to 1 MB.</p>
          ${(Object.keys(UPLOADS) as UploadKind[]).map((k) => `<h3>${esc(UPLOADS[k].label)}</h3><p class="muted">${esc(UPLOADS[k].about)}</p>
            ${uploaded[k] ? `<img class="current" src="${esc(uploaded[k]!)}" alt="${esc(UPLOADS[k].label)}">
              <form method="post" action="/admin/slides/upload/${k}/delete"><button type="submit" class="btn secondary danger" style="margin-top:4px">Remove</button></form>` : ""}
            <form method="post" action="/admin/slides/upload/${k}" enctype="multipart/form-data">
              <label for="file-${k}">${uploaded[k] ? "Replace it" : "Upload"}</label>
              <input id="file-${k}" name="file" type="file" accept="image/png,image/jpeg" required>
              <button type="submit">Upload</button>
            </form>`).join("")}
        </div>
        <div class="card pictures"><h2>Picture slides</h2>
          <p class="muted">Whole slides made somewhere else, like a flyer or a slide from Proclaim, shown on the whole screen. PNG or JPEG, up to 1.4 MB each, best at 1920 × 1080 pixels; up to ${MAX_PICTURE_SLIDES} pictures.</p>
          ${pictureSlides.map((p) => `<div class="picture">
            <img class="current" src="${esc(`${config.publicUrl}/api/display/pictures/${p.id}?v=${p.updatedAt}`)}" alt="${esc(p.title)}">
            <p><strong>${esc(p.title)}</strong> · ${p.shown ? esc(placementLabel(p.after)) : '<span class="muted">Turned off</span>'}</p>
            <form method="post" action="/admin/slides/pictures/${p.id}">
              <label for="after-${p.id}">Show it</label>${placementSelect(`after-${p.id}`, p.after)}
              <label class="check" style="margin-top:10px"><input type="checkbox" name="shown" value="1"${p.shown ? " checked" : ""}> Show this slide</label>
              <button type="submit" class="btn secondary" style="margin-top:8px">Save</button>
            </form><form method="post" action="/admin/slides/pictures/${p.id}/delete"><button type="submit" class="btn secondary danger" style="margin-top:8px">Remove</button></form>
          </div>`).join("")}
          ${pictureSlides.length < MAX_PICTURE_SLIDES ? `<form method="post" action="/admin/slides/pictures" enctype="multipart/form-data"${pictureSlides.length ? ' class="picture"' : ""}>
            <label for="picture-file">Add a picture slide</label>
            <input id="picture-file" name="file" type="file" accept="image/png,image/jpeg" required>
            <label for="picture-after">Show it</label>${placementSelect("picture-after", "end")}
            <button type="submit">Upload</button>
          </form>` : `<p class="muted">That's the most picture slides the display keeps. Remove one to add another.</p>`}
        </div>
        <div class="card"><h2>Display settings</h2>
          <p>The slides come from the council website, so officers post events and news there as usual.${settings.fromDashboard ? "" : ' <span class="muted">Not saved here yet, so these come from the server setup.</span>'}</p>
          <form method="post" action="/admin/slides">
            <label for="slide_seconds">Seconds per slide (${MIN_SLIDE_SECONDS} to ${MAX_SLIDE_SECONDS})</label>
            <input id="slide_seconds" name="slide_seconds" type="number" min="${MIN_SLIDE_SECONDS}" max="${MAX_SLIDE_SECONDS}" step="1" required value="${settings.slideSeconds}" style="max-width:10em">
            <fieldset class="offices kinds"><legend>Slides to show</legend>
              ${SLIDE_KINDS.map((k) => `<label class="check"><input type="checkbox" name="show" value="${k}"${settings.show[k] ? " checked" : ""}> ${esc(KINDS[k].label)}</label><p class="muted">${esc(KINDS[k].from)}</p>`).join("")}
            </fieldset>
            <button type="submit">Save</button>
          </form>
        </div>`,
      ),
    );
  });

  admin.post("/slides", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const seconds = Number(String(f.slide_seconds ?? "").trim());
    if (!Number.isInteger(seconds) || seconds < MIN_SLIDE_SECONDS || seconds > MAX_SLIDE_SECONDS) {
      return c.redirect(`/admin/slides?error=${encodeURIComponent(`Seconds per slide must be a whole number from ${MIN_SLIDE_SECONDS} to ${MAX_SLIDE_SECONDS}.`)}`);
    }
    const picked = new Set((Array.isArray(f.show) ? f.show : f.show === undefined ? [] : [f.show]).map(String));
    const show = Object.fromEntries(SLIDE_KINDS.map((k) => [k, picked.has(k)])) as Record<SlideKind, boolean>;
    await saveDisplaySettings(db, { slideSeconds: seconds, show });
    const count = SLIDE_KINDS.filter((k) => show[k]).length;
    const note = count === 0
      ? "Saved. Every kind of slide is turned off, so the TV shows only the council's shield and name."
      : `Saved: ${seconds} seconds per slide, ${count} of ${SLIDE_KINDS.length} kinds of slide shown. The TV picks this up within about 15 minutes.`;
    return c.redirect(`/admin/slides?ok=${encodeURIComponent(note)}`);
  });

  admin.post("/slides/upload/:kind", async (c) => {
    const kind = c.req.param("kind");
    if (!isUploadKind(kind)) return c.redirect("/admin/slides");
    const f = await c.req.parseBody();
    const file = f.file;
    const fail = (why: string) => c.redirect(`/admin/slides?error=${encodeURIComponent(why)}`);
    if (!(file instanceof File) || !file.size) return fail("Choose a picture to upload.");
    if (file.size > MAX_UPLOAD_BYTES) return fail("That picture is over 1 MB. Save it smaller and try again.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffImage(bytes);
    if (!type) return fail("That file isn't a PNG or JPEG picture.");
    await saveUpload(db, kind, type, bytes);
    return c.redirect(`/admin/slides?ok=${encodeURIComponent(`Saved the ${UPLOADS[kind].label.toLowerCase()}. The TV picks it up within about 15 minutes.`)}`);
  });

  admin.post("/slides/pictures", async (c) => {
    const f = await c.req.parseBody();
    const file = f.file;
    const fail = (why: string) => c.redirect(`/admin/slides?error=${encodeURIComponent(why)}`);
    if ((await listPictureSlides(db)).length >= MAX_PICTURE_SLIDES) return fail(`The display keeps up to ${MAX_PICTURE_SLIDES} picture slides. Remove one to add another.`);
    if (!(file instanceof File) || !file.size) return fail("Choose a picture to upload.");
    if (file.size > MAX_PICTURE_SLIDE_BYTES) return fail("That picture is over 1.4 MB. Save it smaller, or as a JPEG, and try again.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffImage(bytes);
    if (!type) return fail("That file isn't a PNG or JPEG picture.");
    const after = String(f.after ?? "end");
    const title = (file.name || "Picture slide").replace(/\.[a-z0-9]{2,5}$/i, "").trim().slice(0, 80) || "Picture slide";
    await addPictureSlide(db, title, type, bytes, isPicturePlacement(after) ? after : "end");
    return c.redirect(`/admin/slides?ok=${encodeURIComponent(`Added the picture slide ${title}. The TV picks it up within about 15 minutes.`)}`);
  });

  admin.post("/slides/pictures/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const after = String(f.after ?? "end");
    const shown = f.shown === "1";
    if (!Number.isInteger(id) || !(await updatePictureSlide(db, id, { shown, after: isPicturePlacement(after) ? after : "end" }))) return c.redirect("/admin/slides");
    return c.redirect(`/admin/slides?ok=${encodeURIComponent(shown ? "Saved the picture slide. The TV picks it up within about 15 minutes." : "Turned off the picture slide.")}`);
  });

  admin.post("/slides/pictures/:id/delete", async (c) => {
    const id = Number(c.req.param("id"));
    if (Number.isInteger(id)) await deletePictureSlide(db, id);
    return c.redirect(`/admin/slides?ok=${encodeURIComponent("Removed the picture slide.")}`);
  });

  admin.post("/slides/upload/:kind/delete", async (c) => {
    const kind = c.req.param("kind");
    if (!isUploadKind(kind)) return c.redirect("/admin/slides");
    if (await getUpload(db, kind)) await deleteUpload(db, kind);
    return c.redirect(`/admin/slides?ok=${encodeURIComponent(`Removed the ${UPLOADS[kind].label.toLowerCase()}.`)}`);
  });
}
