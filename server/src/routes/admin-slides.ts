import type { Hono } from "hono";
import { config } from "../config.js";
import type { DB } from "../db.js";
import {
  addCustomSlide, blankLayout, defaultLayout, deleteCustomSlide, isPlacement, layoutKey, LayoutSchema, listCustomSlides, MAX_CUSTOM_SLIDES, PLACEHOLDERS,
  PLACEMENTS, type Placement, picturesUsed, resetLayout, saveLayout, slideValues, updateCustomSlide, type Layout,
} from "../display-layouts.js";
import { addLibraryPicture, deleteLibraryPicture, libraryUrl, listLibrary, MAX_LIBRARY_PICTURES, MAX_PICTURE_BYTES, pictureTitle, sniffImage } from "../display-uploads.js";
import { loadDisplayParts } from "../feeds/display-feed.js";
import { emptyWidgetData, type Slide } from "../feeds/display.js";
import { displaySettings, MAX_SLIDE_SECONDS, MIN_SLIDE_SECONDS, saveDisplaySettings, SLIDE_KINDS, type SlideKind } from "../settings.js";
import { esc } from "../util/html.js";
import { type AdminEnv, officerPage } from "./admin-auth.js";
import { assetUrl } from "./icons.js";
import { qrSvg } from "../util/qr.js";
import { zoneFormatter } from "../util/time.js";
import { listDevices, MAX_TV_NAME, pairByCode, renameDevice, unpairDevice } from "../display-devices.js";
import { sharedLimiter } from "../rate-limits.js";
import { EDITOR_SCRIPT, PLAYER_SCRIPT, RENDERER_SCRIPT, SLIDE_STYLE } from "./slides-client.js";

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

const placementLabel = (p: Placement) => (p === "start" ? "First" : p === "end" ? "Last" : `After ${KINDS[p].label}`);
const placementSelect = (current: Placement) =>
  `<select id="after" name="after">${PLACEMENTS.map((p) => `<option value="${p}"${p === current ? " selected" : ""}>${esc(placementLabel(p))}</option>`).join("")}</select>`;

/** The same pages the Apple TV shows: monthly gatherings in pages of up to three boxes, kept even. */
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
  return slides.flatMap((s): Slide[] => (s.type === "monthlyGroups" ? chunks(s.items).map((items) => ({ ...s, items })) : [s]));
}

/** Content to fill a kind of slide with in the editor when the website has none for it right now. */
function sampleSlide(kind: SlideKind): Slide {
  switch (kind) {
    case "meeting":
      return { type: "meeting", id: "sample", heading: "Next Council Meeting", date: "Thursday, January 21, 2027", time: "7:00 PM", location: "", start: "", imageUrl: null };
    case "weeklyGroups":
      return { type: "weeklyGroups", id: "sample", heading: "Weekly Cathedral Men's Groups", subheading: "All men are invited!", days: [{ weekday: "Monday", items: [{ title: "A men's group", time: "7:00 PM", location: "", imageUrl: null }] }, { weekday: "Saturday", items: [{ title: "Another group", time: "6:30 AM", location: "", imageUrl: null }] }] };
    case "monthlyGroups":
      return { type: "monthlyGroups", id: "sample", heading: "Monthly at the Cathedral", subheading: "All men are invited!", items: [{ title: "A monthly gathering", when: "1st Wednesday of the month", time: "7:00 PM", next: "Wednesday, February 3, 2027", location: "", imageUrl: null }] };
    case "event":
      return { type: "event", id: "sample", title: "An upcoming event", date: "Sunday, January 24, 2027", time: "9:00 AM", location: "Parish hall", summary: "What the event is about, from the calendar.", imageUrl: null, start: "" };
    case "join":
      return { type: "join", id: "sample", heading: "", body: "", url: `${config.publicUrl}/join`, qrImageUrl: null, logoUrl: null };
    default:
      return { type: "award", id: "sample", kind, heading: KINDS[kind].label, period: kind.endsWith("Month") ? "January 2027" : "", name: null, displayName: null, imageUrl: null, text: "The news post's words about the winner appear here.", note: kind === "knightOfMonth" ? "A Mass will be offered on behalf of our Brother Knight." : kind === "familyOfMonth" ? "A Mass will be offered on behalf of this family." : null, link: "" };
  }
}

/** JSON for a script tag: nothing in it can close the tag. */
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

type View = "edit" | "preview" | "pictures" | "tvs";

const when = (s: number) => zoneFormatter(config.council.timeZone, { dateStyle: "medium", timeStyle: "short" }).format(new Date(s * 1000));

/** The Slides tab: what the Apple TV display shows. Every officer can see it; officers who aren't read only change it. */
export function slidesRoutes(admin: Hono<AdminEnv>, db: DB, fetchText: (url: string) => Promise<string>) {
  admin.get("/slides", async (c) => {
    const o = c.get("officer");
    const q = c.req.query("view");
    const view: View = q === "edit" || q === "pictures" || q === "tvs" ? q : "preview";
    const ok = c.req.query("ok");
    const error = c.req.query("error");
    const subtab = (v: View, label: string) => `<a href="/admin/slides${v === "preview" ? "" : `?view=${v}`}"${v === view ? ' aria-current="page"' : ""}>${label}</a>`;
    const page = (body: string) => c.html(
      officerPage(
        o,
        "slides",
        "Slides",
        `${SLIDE_STYLE}<nav class="subtabs">${subtab("edit", "Edit")}${subtab("preview", "Preview")}${subtab("pictures", "Pictures")}${subtab("tvs", "TVs")}</nav>${ok ? `<div class="card ok">${esc(ok)}</div>` : ""}${error ? `<div class="card"><p class="bad">${esc(error)}</p></div>` : ""}${body}`,
      ),
    );

    if (view === "tvs") {
      const tvs = await listDevices(db);
      const rows = tvs.map((d) => `<tr><td><strong>${esc(d.name)}</strong><br><span class="muted">Paired ${esc(when(d.pairedAt))}${d.pairedBy ? ` by ${esc(d.pairedBy)}` : ""} · ${d.lastSeenAt ? `last asked for slides ${esc(when(d.lastSeenAt))}` : "hasn't asked for slides yet"}</span>
          <form method="post" action="/admin/slides/tvs/${d.id}/rename" class="tv-rename"><label for="tv-name-${d.id}" class="sr-only">Name</label><input id="tv-name-${d.id}" name="name" maxlength="${MAX_TV_NAME}" required value="${esc(d.name)}"><button type="submit" class="btn secondary">Rename</button></form></td>
        <td class="actions"><form method="post" action="/admin/slides/tvs/${d.id}/unpair"><button type="submit" class="btn secondary danger" onclick="return confirm(${esc(JSON.stringify(`Unpair ${d.name}? It stops showing slides and shows a pairing code instead.`))})">Unpair</button></form></td></tr>`).join("");
      return page(`<style>.tv-rename{display:flex;gap:8px;align-items:center;margin-top:8px}.tv-rename input{max-width:18em;margin:0}.tv-rename button{margin:0}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}</style>
        <div class="card"><h2>Pair a TV</h2>
        <p class="muted">Open Cathedral Knights on the Apple TV. It shows a six-digit code that changes every 30 seconds. Type the code it shows now and a name for the TV. The TV starts the slides within a few seconds and stays paired until you unpair it.</p>
        <form method="post" action="/admin/slides/tvs/pair">
          <div class="row"><div><label for="code">Code on the TV</label><input id="code" name="code" inputmode="numeric" autocomplete="off" pattern="[0-9 ]{6,7}" maxlength="7" required placeholder="123 456" style="max-width:10em"></div>
          <div><label for="name">Name for the TV</label><input id="name" name="name" maxlength="${MAX_TV_NAME}" required placeholder="Parish hall TV"></div></div>
          <button type="submit">Pair</button>
        </form></div>
        <div class="card"><h2>Paired TVs</h2>
        ${tvs.length ? `<table>${rows}</table><p class="muted">An unpaired TV stops showing slides the next time it asks for them, within about 15 minutes, and shows a pairing code instead.</p>` : "<p>No TVs are paired yet.</p>"}</div>`);
    }

    const settings = await displaySettings(db);
    const parts = await loadDisplayParts(db, fetchText).catch(() => null);
    const library = parts?.library ?? (await listLibrary(db));
    const custom = parts?.custom ?? (await listCustomSlides(db));
    let body = "";

    if (view === "preview") {
      const feed = parts?.feed ?? null;
      const shown = feed ? pages(feed.slides).filter((s) => s.layout) : [];
      const off = SLIDE_KINDS.filter((k) => !settings.show[k]).map((k) => KINDS[k].label);
      body = `<div class="card span"><h2>Preview</h2>
        <p class="muted">What the Apple TV display shows now, ${shown.length} ${shown.length === 1 ? "page" : "pages"} at ${settings.slideSeconds} seconds each.${off.length ? ` Turned off: ${esc(off.join(", "))}.` : ""} The TV picks up changes, on the website or here, within about 15 minutes.</p>
        ${!feed
          ? `<p class="bad">Couldn't read the council website just now, so there's nothing to preview. The TV keeps showing its last slides.</p>`
          : shown.length
            ? `<div class="player" id="player"></div>
              <div class="player-bar"><button type="button" class="btn secondary" id="player-prev">Previous</button><button type="button" class="btn secondary" id="player-pause">Pause</button><button type="button" class="btn secondary" id="player-next">Next</button><span class="muted" id="player-count"></span></div>
              <script type="application/json" id="slides-data">${scriptJson(shown)}</script>${RENDERER_SCRIPT(assetUrl("logo.svg"))}${PLAYER_SCRIPT(settings.slideSeconds)}`
            : `<p>No slides to show right now. Turn on more kinds of slide, make a custom slide, or post events and news on the website.</p>`}
      </div>`;
    } else if (view === "pictures") {
      const used = new Map<number, string[]>();
      const note = (id: number, where: string) => used.set(id, [...(used.get(id) ?? []), where]);
      for (const k of SLIDE_KINDS) if (parts?.layouts[k]) for (const id of picturesUsed(parts.layouts[k]!)) note(id, KINDS[k].label);
      for (const s of custom) for (const id of picturesUsed(s.layout)) note(id, s.title);
      // Council messages can show a library picture too.
      for (const r of await db.all<{ picture_id: number; title: string }>("SELECT picture_id, title FROM messages WHERE picture_id IS NOT NULL")) {
        note(Number(r.picture_id), `the message “${r.title}”`);
      }
      body = `<div class="card"><h2>Pictures</h2>
        <p class="muted">Pictures for the slides: QR codes, logos, flyers or whole slides made somewhere else. Pick them in the editor on the Edit tab. PNG or JPEG, up to 1.4 MB each (whole slides look best at 1920 × 1080 pixels), up to ${MAX_LIBRARY_PICTURES} pictures.</p>
        ${library.length < MAX_LIBRARY_PICTURES ? `<form method="post" action="/admin/slides/pictures" enctype="multipart/form-data">
          <label for="picture-files">Upload pictures</label>
          <input id="picture-files" name="file" type="file" accept="image/png,image/jpeg" multiple required>
          <label class="check" style="margin-top:10px"><input type="checkbox" name="as_slide" value="1"> Also make each one a slide of its own</label>
          <button type="submit">Upload</button>
        </form>` : `<p class="muted">That's as many pictures as the library keeps. Delete one to add another.</p>`}
        </div>
        <div class="card">${library.length ? `<div class="pictures-grid">${library.map((p) => {
          const where = used.get(p.id) ?? [];
          return `<div><img src="${esc(libraryUrl(config.publicUrl, p))}" alt="${esc(p.title)}" loading="lazy"><p><strong>${esc(p.title)}</strong><br><span class="muted">${where.length ? `On ${esc([...new Set(where)].join(", "))}` : "Not on a slide"}</span></p>
            <form method="post" action="/admin/slides/pictures/${p.id}/delete"${where.length ? ` onsubmit="return confirm('This picture is in use. Delete it anyway?')"` : ""}><button type="submit" class="btn secondary danger">Delete</button></form></div>`;
        }).join("")}</div>` : `<p>No pictures yet.</p>`}</div>`;
    } else {
      // The editor, for one kind of slide or one custom slide.
      const key = c.req.query("slide") ?? "meeting";
      const customId = key.startsWith("custom-") ? Number(key.slice(7)) : null;
      const customSlide = customId ? custom.find((s) => s.id === customId) : undefined;
      const kind = (SLIDE_KINDS as readonly string[]).includes(key) ? (key as SlideKind) : customSlide ? null : "meeting";
      const editKey = kind ?? `custom-${customSlide!.id}`;
      const layout: Layout = kind ? (parts?.layouts[kind] ?? defaultLayout(kind)) : customSlide!.layout;
      const current = kind ? parts?.built.find((s) => layoutKey(s) === kind) : undefined;
      const slide: Slide = kind ? (current ?? sampleSlide(kind)) : { type: "custom", id: editKey, title: customSlide!.title };
      const editorData = {
        layout,
        slideType: slide.type,
        values: slideValues(slide, config.council.number),
        placeholders: PLACEHOLDERS[kind ?? "custom"],
        photo: slide.type === "award" || slide.type === "event" ? slide.imageUrl : null,
        hasPhoto: slide.type === "award" || slide.type === "event",
        days: slide.type === "weeklyGroups" ? slide.days : [],
        items: slide.type === "monthlyGroups" ? slide.items : [],
        meetingLogoUrl: parts?.meetingLogoUrl ?? null,
        widgets: parts?.widgets ?? emptyWidgetData(),
        joinUrl: parts?.joinUrl ?? `${config.publicUrl}/join`,
        pictures: library.map((p) => ({ id: p.id, title: p.title, url: libraryUrl(config.publicUrl, p) })),
      };
      const link = (k: string, label: string, off: boolean) => `<a href="/admin/slides?view=edit&amp;slide=${esc(k)}"${k === editKey ? ' aria-current="page"' : ""}${off ? ' class="off" title="Turned off"' : ""}>${esc(label)}</a>`;
      const saved = kind ? !!parts?.layouts[kind] : true;
      body = `<div class="card span"><h2>Edit a slide</h2>
        <div class="slide-list">${SLIDE_KINDS.map((k) => link(k, KINDS[k].label, !settings.show[k])).join("")}${custom.map((s) => link(`custom-${s.id}`, s.title, !s.shown)).join("")}</div>
        ${custom.length < MAX_CUSTOM_SLIDES ? `<form method="post" action="/admin/slides/custom" style="margin:0 0 14px"><button type="submit" class="btn secondary" style="margin:0">New custom slide</button></form>` : ""}
        <p class="muted">${kind
          ? `${esc(KINDS[kind].from)} ${current ? "Shown with what's on the website now." : "Nothing on the website for this slide right now, so it's shown with sample words."}${saved ? "" : " This is today's layout; nothing is saved for it yet."}`
          : "A slide of your own: add text, pictures, QR codes and widgets."} Drag a part to move it and its gold corner to resize it. Text gets smaller to fit its part, on the TV too.</p>
        <div class="editor"><div><div id="editor-canvas"></div></div><div class="ed-panel" id="editor-panel"></div></div>
        <form method="post" action="/admin/slides/edit/${esc(editKey)}" id="editor-form">
          <input type="hidden" name="layout" id="layout-json" value="">
          ${customSlide ? `<div class="row"><div><label for="title">Name</label><input id="title" name="title" maxlength="80" required value="${esc(customSlide.title)}"></div>
            <div><label for="after">Show it</label>${placementSelect(customSlide.after)}</div></div>
            <label class="check" style="margin-top:12px"><input type="checkbox" name="shown" value="1"${customSlide.shown ? " checked" : ""}> Show this slide</label>` : ""}
          <button type="submit">Save</button>
        </form>
        ${kind && saved ? `<form method="post" action="/admin/slides/edit/${esc(editKey)}/reset" onsubmit="return confirm('Go back to the standard layout for this slide?')"><button type="submit" class="btn secondary">Reset to the standard layout</button></form>` : ""}
        ${customSlide ? `<form method="post" action="/admin/slides/custom/${customSlide.id}/delete" onsubmit="return confirm('Delete this slide?')"><button type="submit" class="btn secondary danger">Delete this slide</button></form>` : ""}
        <script type="application/json" id="editor-data">${scriptJson(editorData)}</script>${RENDERER_SCRIPT(assetUrl("logo.svg"))}${EDITOR_SCRIPT}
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
      </div>`;
    }

    return page(body);
  });

  // The QR codes the preview and editor show where the TV makes its own: only for a web address, as the TV does.
  admin.get("/slides/qr.svg", (c) => {
    const url = (c.req.query("url") ?? "").trim();
    if (!/^https?:\/\/\S+$/i.test(url) || url.length > 500) return c.text("Not a web address", 400);
    return c.body(qrSvg(url), 200, { "content-type": "image/svg+xml", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
  });

  const back = (view: View, extra = "") => `/admin/slides${view === "preview" ? "?" : `?view=${view}&`}${extra}`;

  admin.post("/slides", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const seconds = Number(String(f.slide_seconds ?? "").trim());
    if (!Number.isInteger(seconds) || seconds < MIN_SLIDE_SECONDS || seconds > MAX_SLIDE_SECONDS) {
      return c.redirect(back("edit", `error=${encodeURIComponent(`Seconds per slide must be a whole number from ${MIN_SLIDE_SECONDS} to ${MAX_SLIDE_SECONDS}.`)}`));
    }
    const picked = new Set((Array.isArray(f.show) ? f.show : f.show === undefined ? [] : [f.show]).map(String));
    const show = Object.fromEntries(SLIDE_KINDS.map((k) => [k, picked.has(k)])) as Record<SlideKind, boolean>;
    await saveDisplaySettings(db, { slideSeconds: seconds, show });
    const count = SLIDE_KINDS.filter((k) => show[k]).length;
    const note = count === 0
      ? "Saved. Every kind of slide is turned off, so the TV shows only custom slides, or the council's shield and name."
      : `Saved: ${seconds} seconds per slide, ${count} of ${SLIDE_KINDS.length} kinds of slide shown. The TV picks this up within about 15 minutes.`;
    return c.redirect(back("edit", `ok=${encodeURIComponent(note)}`));
  });

  admin.post("/slides/edit/:key", async (c) => {
    const key = c.req.param("key");
    const f = await c.req.parseBody();
    const fail = (why: string) => c.redirect(back("edit", `slide=${encodeURIComponent(key)}&error=${encodeURIComponent(why)}`));
    let raw: unknown;
    try {
      raw = JSON.parse(String(f.layout ?? ""));
    } catch {
      return fail("Couldn't read that layout. Please try again.");
    }
    const parsed = LayoutSchema.safeParse(raw);
    if (!parsed.success) return fail("Couldn't save that layout. Check each part's numbers and try again.");
    const done = (note: string) => c.redirect(back("edit", `slide=${encodeURIComponent(key)}&ok=${encodeURIComponent(note)}`));
    if ((SLIDE_KINDS as readonly string[]).includes(key)) {
      await saveLayout(db, key as SlideKind, parsed.data);
      return done(`Saved the ${KINDS[key as SlideKind].label} layout. The TV picks it up within about 15 minutes.`);
    }
    const id = key.startsWith("custom-") ? Number(key.slice(7)) : NaN;
    const title = String(f.title ?? "").trim().slice(0, 80) || "Custom slide";
    const after = String(f.after ?? "end");
    const shown = f.shown === "1";
    if (!Number.isInteger(id) || !(await updateCustomSlide(db, id, { title, shown, after: isPlacement(after) ? after : "end", layout: parsed.data }))) return c.redirect(back("edit"));
    return done(shown ? `Saved ${title}. The TV picks it up within about 15 minutes.` : `Saved ${title}. It's turned off, so the TV doesn't show it.`);
  });

  admin.post("/slides/edit/:key/reset", async (c) => {
    const key = c.req.param("key");
    if (!(SLIDE_KINDS as readonly string[]).includes(key)) return c.redirect(back("edit"));
    await resetLayout(db, key as SlideKind);
    return c.redirect(back("edit", `slide=${key}&ok=${encodeURIComponent(`${KINDS[key as SlideKind].label} is back to the standard layout.`)}`));
  });

  admin.post("/slides/custom", async (c) => {
    if ((await listCustomSlides(db)).length >= MAX_CUSTOM_SLIDES) return c.redirect(back("edit", `error=${encodeURIComponent(`The display keeps up to ${MAX_CUSTOM_SLIDES} custom slides. Delete one to add another.`)}`));
    const id = await addCustomSlide(db, "New slide", blankLayout(), "end", false);
    return c.redirect(back("edit", `slide=custom-${id}&ok=${encodeURIComponent("Made a new slide. It's turned off until you tick Show this slide and save.")}`));
  });

  admin.post("/slides/custom/:id/delete", async (c) => {
    const id = Number(c.req.param("id"));
    if (Number.isInteger(id)) await deleteCustomSlide(db, id);
    return c.redirect(back("edit", `ok=${encodeURIComponent("Deleted the slide.")}`));
  });

  admin.post("/slides/pictures", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const files = (Array.isArray(f.file) ? f.file : [f.file]).filter((x): x is File => x instanceof File && x.size > 0);
    const fail = (why: string) => c.redirect(back("pictures", `error=${encodeURIComponent(why)}`));
    if (!files.length) return fail("Choose a picture to upload.");
    let room = MAX_LIBRARY_PICTURES - (await listLibrary(db)).length;
    const asSlide = f.as_slide === "1";
    const added: string[] = [];
    const skipped: string[] = [];
    for (const file of files) {
      if (room <= 0) { skipped.push(`${file.name} (the library is full)`); continue; }
      if (file.size > MAX_PICTURE_BYTES) { skipped.push(`${file.name} (over 1.4 MB)`); continue; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = sniffImage(bytes);
      if (!type) { skipped.push(`${file.name} (not a PNG or JPEG)`); continue; }
      const title = pictureTitle(file.name);
      const pid = await addLibraryPicture(db, title, type, bytes);
      if (asSlide && (await listCustomSlides(db)).length < MAX_CUSTOM_SLIDES) {
        await addCustomSlide(db, title, { background: { style: "navy" }, parts: [{ id: "picture", type: "image", x: 3, y: 4, w: 94, h: 92, source: "library", pictureId: pid, fallback: "none" }] });
      }
      added.push(title);
      room--;
    }
    if (!added.length) return fail(`Nothing was uploaded: ${skipped.join(", ")}.`);
    const note = `Added ${added.join(", ")}${asSlide ? " as slides" : ""}.${skipped.length ? ` Skipped ${skipped.join(", ")}.` : ""}`;
    return c.redirect(back("pictures", `ok=${encodeURIComponent(note)}`));
  });

  // Pairing and unpairing Apple TVs. Tries are limited per officer, so a code can't be guessed from a stolen sign-in.
  const pairLimit = sharedLimiter(db, "display-pair-code", 20, 15 * 60);
  admin.post("/slides/tvs/pair", async (c) => {
    const o = c.get("officer");
    const f = await c.req.parseBody();
    const fail = (why: string) => c.redirect(back("tvs", `error=${encodeURIComponent(why)}`));
    if (!(await pairLimit(o.username))) return fail("That's a lot of codes in a few minutes. Wait 15 minutes and try again.");
    const name = String(f.name ?? "").trim().slice(0, MAX_TV_NAME);
    if (!name) return fail("Give the TV a name, like Parish hall TV.");
    const result = await pairByCode(db, String(f.code ?? ""), name, o.name);
    if (result === "ambiguous") return fail("That code matches more than one TV waiting to pair. Wait for the TV to show its next code and type that one.");
    if (result === "no_match") return fail("That code doesn't match a TV waiting to pair. Check the code on the TV (it changes every 30 seconds) and try again. If the TV says its code has run out, press the remote's Select button for a new one.");
    return c.redirect(back("tvs", `ok=${encodeURIComponent(`Paired ${name}. It starts the slides within a few seconds and then shows in the list below.`)}`));
  });

  admin.post("/slides/tvs/:id/rename", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const name = String(f.name ?? "");
    if (!Number.isInteger(id) || !(await renameDevice(db, id, name))) return c.redirect(back("tvs", `error=${encodeURIComponent("Give the TV a name.")}`));
    return c.redirect(back("tvs", `ok=${encodeURIComponent(`Renamed the TV ${name.trim().slice(0, MAX_TV_NAME)}.`)}`));
  });

  admin.post("/slides/tvs/:id/unpair", async (c) => {
    const id = Number(c.req.param("id"));
    const name = Number.isInteger(id) ? await unpairDevice(db, id) : undefined;
    if (!name) return c.redirect(back("tvs"));
    return c.redirect(back("tvs", `ok=${encodeURIComponent(`Unpaired ${name}. It stops showing slides within about 15 minutes and shows a pairing code instead.`)}`));
  });

  admin.post("/slides/pictures/:id/delete", async (c) => {
    const id = Number(c.req.param("id"));
    if (Number.isInteger(id)) await deleteLibraryPicture(db, id);
    return c.redirect(back("pictures", `ok=${encodeURIComponent("Deleted the picture. Slides that showed it now use the website's picture, the shield or the TV's own QR code.")}`));
  });
}
