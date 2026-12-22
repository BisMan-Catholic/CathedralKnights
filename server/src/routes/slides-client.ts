/**
 * The Slides tab's browser code: one renderer that draws a slide's filled-in layout the way the Apple TV does (parts
 * placed by percentages, each part's text shrunk until it fits its box), the preview player, and the slide editor.
 * Written with String.raw so the regular expressions keep their backslashes; the code itself uses no template literals.
 */

export const SLIDE_STYLE = `<style>
.tv{position:relative;aspect-ratio:16/9;container-type:inline-size;border-radius:12px;overflow:hidden;color:#fff;font-family:Georgia,"Times New Roman",serif;line-height:1.25;background:#0b2a55;background-size:cover;background-position:center}
.tv-navy{background-color:#0b2a55}.tv-gradient{background:linear-gradient(to top right,#0b2a55 50%,rgba(226,179,60,.9))}.tv-picture{background-color:#0b2a55}
.tv-part{position:absolute;overflow:hidden;--s:1}.tv-lines{display:flex;flex-direction:column;min-height:100%}.tv-lines p{margin:0 0 calc(.6cqw*var(--s))}.tv-lines p:last-child{margin-bottom:0}
.tv-v-center>:first-child{margin-top:auto}.tv-v-center>:last-child{margin-bottom:auto!important}.tv-v-bottom>:first-child{margin-top:auto}
.tv-white{color:#fff}.tv-gold{color:#e2b33c}.tv-navy-text{color:#0b2a55}.tv-text p{white-space:pre-line;overflow-wrap:break-word}
.tv-image img{width:100%;height:100%;object-fit:contain;border-radius:.6cqw;display:block}
.tv-qr{display:flex;justify-content:center;align-items:flex-start}.tv-qr-box{height:100%;max-width:100%;aspect-ratio:1;background:#fff;border-radius:.8cqw;padding:4%;display:flex;align-items:center;justify-content:center;color:#0b2a55;font:600 1.4cqw sans-serif;text-align:center;overflow:hidden}.tv-qr-box img{width:100%;height:100%;object-fit:contain}
.tv-boxes{display:flex;gap:calc(2.6cqw*var(--s));justify-content:center;align-items:flex-start;width:100%;text-align:center}
.tv-box{flex:0 1 26cqw;min-width:0;padding:calc(1.4cqw*var(--s));border-radius:1.6cqw;background:#0b2a55;border:.2cqw solid rgba(226,179,60,.55);box-shadow:0 0 1.6cqw rgba(226,179,60,.55);overflow-wrap:break-word}
.tv-box p{margin:0 0 calc(.5cqw*var(--s))}.tv-week{gap:calc(1.2cqw*var(--s))}.tv-week .tv-box{flex:1 1 0;max-width:24cqw;padding:calc(1cqw*var(--s)) calc(.7cqw*var(--s))}.tv-item{margin-top:calc(.7cqw*var(--s))}
.tv-group-logo{display:block;margin:0 auto calc(.4cqw*var(--s));max-width:100%;max-height:calc(9cqw*var(--s));object-fit:contain;border-radius:.6cqw}
.tv-wcards{display:grid;gap:calc(2cqw*var(--s));justify-content:center;align-items:start;width:100%;text-align:center}.tv-wcards .tv-box{padding:calc(1.2cqw*var(--s))}
.tv-wlist{display:flex;flex-direction:column;gap:calc(1.2cqw*var(--s));width:100%}.tv-wrow{display:flex;align-items:center;gap:calc(1.4cqw*var(--s))}.tv-wrow img{flex:0 0 auto;width:calc(10cqw*var(--s));max-height:calc(8cqw*var(--s));object-fit:contain;border-radius:.6cqw}
.tv-wrow div{min-width:0;overflow-wrap:break-word}.tv-widget p{margin:0 0 calc(.3cqw*var(--s))}.tv-wempty{text-align:center;font-style:italic}
.player .tv{display:none}.player .tv.on{display:block}.player-bar{display:flex;align-items:center;gap:10px;margin-top:10px}.player-bar button{margin:0;padding:8px 14px;font-size:15px}
.subtabs{display:flex;gap:6px;margin:0 0 14px}.subtabs a{padding:7px 14px;border-radius:10px;border:1px solid var(--accent);color:var(--accent);text-decoration:none;font-weight:600;font-size:15px}.subtabs a[aria-current]{background:var(--accent);color:#fff}
@media (prefers-color-scheme:dark){.subtabs a[aria-current]{color:#0e1117}}
.kinds label.check{margin:8px 0 2px}.kinds .muted{margin:0 0 6px 26px}
.slide-list{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}.slide-list a{font-size:14px;padding:5px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);text-decoration:none}.slide-list a[aria-current]{background:var(--navy);color:#fff;border-color:var(--navy)}
.slide-list a.off{opacity:.6}
/* The preview and the editor fill the page's width at the TV's 16:9 shape, no taller than the window, and shrink with it. */.player .tv,#editor-canvas .tv{width:min(100%,calc((100svh - 32px) * 16 / 9));margin:0 auto}.player-bar{justify-content:center}.editor{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}.editor>:first-child{position:sticky;top:12px}main.grid>.card.span:has(.editor){overflow:visible}.ed-panel{max-height:calc(100svh - 24px);overflow-y:auto;padding-right:4px}@media (max-width:900px){.editor{grid-template-columns:1fr}.editor>:first-child{position:static}.ed-panel{max-height:none;overflow:visible}}
.ed-part img{pointer-events:none}.ed-part{cursor:move;outline:1px dashed rgba(255,255,255,.35);touch-action:none}.ed-part.ed-selected{outline:2px solid #e2b33c;overflow:visible;z-index:5}.ed-hidden{opacity:.3}
.ed-handle{position:absolute;right:-7px;bottom:-7px;width:14px;height:14px;background:#e2b33c;border-radius:3px;cursor:nwse-resize}
.ed-panel label{margin:8px 0 2px;font-size:13px}.ed-panel input,.ed-panel select,.ed-panel textarea{padding:6px 8px;font-size:14px;border-radius:7px}.ed-panel textarea{min-height:52px}
.ed-panel .boxes{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}.ed-panel .line{border-top:1px solid rgba(127,127,127,.25);padding-top:6px;margin-top:8px}
.ed-panel .row3{display:grid;grid-template-columns:1fr 1fr auto;gap:6px;align-items:end}.ed-panel button{margin:8px 6px 0 0;padding:7px 10px;font-size:14px}
.pictures-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px}.pictures-grid img{width:100%;aspect-ratio:16/9;object-fit:contain;background:#0b2a55;border-radius:8px}
.pictures-grid form{display:inline}.pictures-grid .btn{margin-top:6px;padding:6px 10px;font-size:14px}
</style>`;

/** Draws filled-in layouts (from the server, or from the editor) into the page. */
export const RENDERER_SCRIPT = (shieldUrl: string) =>
  `<script>window.CK_SHIELD = ${JSON.stringify(shieldUrl)};</script><script>` +
  String.raw`(() => {
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const fs = (size) => "calc(" + size + "cqw * var(--s))";
  const picture = (url, cls) => { const img = el("img", cls); img.src = url; img.alt = ""; img.referrerPolicy = "no-referrer"; return img; };
  function groups(slide) {
    const wrap = el("div", "tv-boxes");
    if (slide.type === "weeklyGroups") {
      wrap.classList.add("tv-week");
      (slide.days || []).forEach((d) => {
        const box = el("div", "tv-box");
        const day = el("p", "tv-gold", d.weekday); day.style.fontSize = fs(2); box.append(day);
        d.items.forEach((i) => {
          const item = el("div", "tv-item");
          if (i.imageUrl) item.append(picture(i.imageUrl, "tv-group-logo"));
          const t = el("p", "tv-gold"); t.style.fontSize = fs(1.5);
          t.append(document.createTextNode(i.title), el("br"), el("i", "", i.time));
          item.append(t); box.append(item);
        });
        wrap.append(box);
      });
    } else if (slide.type === "monthlyGroups") {
      (slide.items || []).forEach((i) => {
        const box = el("div", "tv-box");
        if (i.imageUrl) box.append(picture(i.imageUrl, "tv-group-logo"));
        const lines = [[i.when, 1.9, "tv-gold"], [i.title, 2.1, "tv-white"], [i.time, 1.8, "tv-gold", true], ["Next: " + i.next, 1.5, "tv-white"]];
        lines.forEach((l) => { const p = el("p", l[2], l[0]); p.style.fontSize = fs(l[1]); if (l[3]) p.style.fontStyle = "italic"; box.append(p); });
        wrap.append(box);
      });
    }
    return wrap;
  }
  // A widget: its entries in boxes (cards) or one under another (list), or what it says when there are none.
  function widget(p) {
    const lines = (i) => [[i.title, 2.1, "tv-gold"], [i.detail, 1.8, "tv-white", true], [i.place, 1.4, "tv-white"]].filter((l) => l[0]).map((l) => {
      const n = el("p", l[2], l[0]); n.style.fontSize = fs(l[1]); if (l[3]) n.style.fontStyle = "italic"; if (l[1] < 1.5) n.style.opacity = ".85"; return n;
    });
    if (!p.items.length) { const n = el("p", "tv-gold tv-wempty", p.empty || ""); n.style.fontSize = fs(2.4); const w = el("div"); w.append(n); return w; }
    if (p.look === "list") {
      const list = el("div", "tv-wlist");
      p.items.forEach((i) => { const row = el("div", "tv-wrow"); if (i.imageUrl) row.append(picture(i.imageUrl)); const words = el("div"); words.append(...lines(i)); row.append(words); list.append(row); });
      return list;
    }
    const n = p.items.length;
    const cols = n <= 4 ? n : Math.min(6, Math.ceil(n / 2));
    const grid = el("div", "tv-wcards");
    grid.style.gridTemplateColumns = "repeat(" + cols + ", minmax(0, " + (cols <= 3 ? 26 : 20) + "cqw))";
    p.items.forEach((i) => { const box = el("div", "tv-box"); if (i.imageUrl) box.append(picture(i.imageUrl, "tv-group-logo")); box.append(...lines(i)); grid.append(box); });
    return grid;
  }
  function partNode(p, slide) {
    const n = el("div", "tv-part tv-" + p.type);
    n.style.left = p.x + "%"; n.style.top = p.y + "%"; n.style.width = p.w + "%"; n.style.height = p.h + "%";
    n.dataset.id = p.id;
    if (p.type === "text") {
      n.style.textAlign = p.align;
      const inner = el("div", "tv-lines tv-v-" + p.valign);
      p.lines.forEach((l) => {
        const line = el("p", l.color === "navy" ? "tv-navy-text" : "tv-" + l.color, l.text);
        line.style.fontSize = fs(l.size);
        if (l.italic) line.style.fontStyle = "italic";
        if (l.dim) line.style.opacity = ".45";
        inner.append(line);
      });
      n.append(inner);
    } else if (p.type === "image") {
      const img = picture(p.imageUrl || window.CK_SHIELD);
      if (!p.imageUrl && !p.shield) img.style.opacity = ".25";
      n.append(img);
    } else if (p.type === "qr") {
      const box = el("div", "tv-qr-box");
      if (p.imageUrl) box.append(picture(p.imageUrl));
      else if (p.url && /^https?:\/\/\S+$/i.test(p.url)) box.append(picture("/admin/slides/qr.svg?url=" + encodeURIComponent(p.url)));
      else box.append(el("span", "", "QR code: enter a web address"));
      n.append(box);
    } else if (p.type === "groups") {
      n.append(groups(slide));
    } else if (p.type === "widget") {
      n.append(widget(p));
    }
    return n;
  }
  function draw(host, slide, extraClass) {
    const L = slide.layout;
    const tv = el("div", "tv tv-" + L.background.style + (extraClass ? " " + extraClass : ""));
    if (L.background.imageUrl) tv.style.backgroundImage = "url(" + JSON.stringify(L.background.imageUrl) + ")";
    L.parts.forEach((p) => tv.append(partNode(p, slide)));
    host.append(tv);
    return tv;
  }
  // Each part's text and boxes get smaller in small steps until they fit inside the part, as on the TV.
  function fit(tv) {
    tv.querySelectorAll(".tv-text, .tv-groups, .tv-widget").forEach((n) => {
      const inner = n.firstElementChild;
      if (!inner) return;
      let s = 1;
      n.style.setProperty("--s", "1");
      while (s > 0.26 && (inner.offsetHeight > n.clientHeight + 1 || inner.scrollWidth > n.clientWidth + 1)) {
        s -= 0.04;
        n.style.setProperty("--s", s.toFixed(2));
      }
    });
  }
  window.ckSlides = { el, draw, partNode, fit };
})();</script>`;

/** Shows one page at a time and moves on every few seconds, like the TV; Previous, Pause and Next do what the remote does. */
export const PLAYER_SCRIPT = (seconds: number) =>
  `<script>window.CK_SECONDS = ${seconds};</script><script>` +
  String.raw`(() => {
  const player = document.getElementById("player");
  if (!player) return;
  const data = JSON.parse(document.getElementById("slides-data").textContent);
  const slides = data.map((s) => window.ckSlides.draw(player, s));
  const count = document.getElementById("player-count");
  const pause = document.getElementById("player-pause");
  let i = 0, paused = false, timer;
  const show = (n) => {
    i = (n + slides.length) % slides.length;
    slides.forEach((s, k) => s.classList.toggle("on", k === i));
    count.textContent = (i + 1) + " of " + slides.length;
    window.ckSlides.fit(slides[i]);
  };
  const start = () => { clearInterval(timer); if (!paused && slides.length > 1) timer = setInterval(() => show(i + 1), window.CK_SECONDS * 1000); };
  document.getElementById("player-prev").onclick = () => { show(i - 1); start(); };
  document.getElementById("player-next").onclick = () => { show(i + 1); start(); };
  pause.onclick = () => { paused = !paused; pause.textContent = paused ? "Play" : "Pause"; start(); };
  // A picture that loads after the slide is shown changes its size, so fit it again.
  player.addEventListener("load", (e) => { const tv = e.target.closest && e.target.closest(".tv"); if (tv && tv.classList.contains("on")) window.ckSlides.fit(tv); }, true);
  window.addEventListener("resize", () => window.ckSlides.fit(slides[i]));
  show(0); start();
})();</script>`;

/** The slide editor: drag a part to move it, drag its corner to resize it, and change its words and look on the right. */
export const EDITOR_SCRIPT = String.raw`<script>(() => {
  const data = JSON.parse(document.getElementById("editor-data").textContent);
  const { el } = window.ckSlides;
  const host = document.getElementById("editor-canvas");
  const panel = document.getElementById("editor-panel");
  const field = document.getElementById("layout-json");
  let layout = data.layout;
  let selected = null;
  const slideData = { type: data.slideType, days: data.days, items: data.items };
  const pictureUrl = (id) => { const p = data.pictures.find((x) => x.id === id); return p ? p.url : null; };
  const fill = (text) => {
    const names = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    if (!names.length) return { text };
    if (names.every((n) => !data.values[n])) return { text, dim: true };
    return { text: text.replace(/\{(\w+)\}/g, (_, n) => data.values[n] || "").trim() };
  };
  function resolvePart(p) {
    const base = { id: p.id, type: p.type, x: p.x, y: p.y, w: p.w, h: p.h };
    if (p.type === "text") return Object.assign(base, { align: p.align, valign: p.valign, lines: p.lines.map((l) => { const f = fill(l.text); return { text: f.text, size: l.size, color: l.color, italic: l.italic, dim: f.dim }; }) });
    if (p.type === "image") {
      const url = p.source === "photo" ? data.photo : p.source === "logo" ? data.meetingLogoUrl : p.source === "library" ? pictureUrl(p.pictureId) : null;
      return Object.assign(base, { imageUrl: url, shield: !url && (p.source === "shield" || (p.fallback || (p.source === "logo" ? "shield" : "none")) === "shield") });
    }
    if (p.type === "qr") { const img = p.source === "library" ? pictureUrl(p.pictureId) : null; return Object.assign(base, { imageUrl: img, url: img ? null : p.source === "link" ? (p.url || "") : data.joinUrl }); }
    if (p.type === "widget") {
      // The same choosing as the server's widgetEntries.
      const words = (p.match || "").trim().toLowerCase();
      const items = (data.widgets[p.source] || [])
        .filter((i) => p.weekday === undefined || i.weekday === p.weekday)
        .filter((i) => !words || i.title.toLowerCase().includes(words))
        .slice(0, p.count)
        .map((i) => ({ title: i.title, detail: p.weekday === undefined ? i.when : i.time, place: i.place, imageUrl: p.pictures ? i.imageUrl : null }));
      return Object.assign(base, { look: p.look, items: items, empty: items.length ? null : ((p.empty || "").trim() || "(Nothing matches right now, so this widget won't show.)") });
    }
    return base;
  }
  function render() {
    host.innerHTML = "";
    const bg = layout.background;
    const bgUrl = bg.style === "picture" ? pictureUrl(bg.pictureId) : null;
    const tv = window.ckSlides.draw(host, { type: data.slideType, layout: { background: { style: bg.style === "picture" && !bgUrl ? "navy" : bg.style, imageUrl: bgUrl }, parts: [] } });
    layout.parts.forEach((p) => {
      const n = window.ckSlides.partNode(resolvePart(p), slideData);
      n.classList.add("ed-part");
      if (p.hidden) n.classList.add("ed-hidden");
      if (selected === p.id) { n.classList.add("ed-selected"); n.append(el("span", "ed-handle")); }
      n.addEventListener("pointerdown", (e) => startDrag(e, p));
      tv.append(n);
    });
    window.ckSlides.fit(tv);
    field.value = JSON.stringify(layout);
  }
  const snap = (v) => Math.round(v * 2) / 2;
  function startDrag(e, p) {
    e.preventDefault();
    const resize = e.target.classList.contains("ed-handle");
    if (selected !== p.id) { selected = p.id; render(); renderPanel(); }
    const rect = host.firstElementChild.getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY, start = { x: p.x, y: p.y, w: p.w, h: p.h };
    const move = (ev) => {
      const dx = (ev.clientX - sx) / rect.width * 100, dy = (ev.clientY - sy) / rect.height * 100;
      if (resize) { p.w = Math.max(2, snap(start.w + dx)); p.h = Math.max(2, snap(start.h + dy)); }
      else { p.x = snap(start.x + dx); p.y = snap(start.y + dy); }
      render(); syncBox(p);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  function syncBox(p) { ["x", "y", "w", "h"].forEach((k) => { const i = panel.querySelector("[data-box=" + k + "]"); if (i) i.value = p[k]; }); }
  const labeled = (text, input) => { const wrap = el("div"); const l = el("label", "", text); wrap.append(l, input); return wrap; };
  const number = (value, step, onInput) => { const i = el("input"); i.type = "number"; i.step = step; i.value = value; i.addEventListener("input", () => { const v = parseFloat(i.value); if (!isNaN(v)) { onInput(v); render(); } }); return i; };
  const select = (options, value, onChange) => {
    const s = el("select");
    options.forEach((o) => { const opt = el("option", "", o[1]); opt.value = String(o[0]); if (String(o[0]) === String(value)) opt.selected = true; s.append(opt); });
    s.addEventListener("change", () => { onChange(s.value); render(); renderPanel(); });
    return s;
  };
  const button = (text, onClick, cls) => { const b = el("button", "btn secondary" + (cls ? " " + cls : ""), text); b.type = "button"; b.addEventListener("click", onClick); return b; };
  const pictureOptions = () => data.pictures.length ? data.pictures.map((p) => [p.id, p.title]) : [["", "No pictures yet: add some on the Pictures tab"]];
  const newId = (prefix) => { let n = 1; while (layout.parts.some((p) => p.id === prefix + "-" + n)) n++; return prefix + "-" + n; };
  function addPart(part) { layout.parts.push(part); selected = part.id; render(); renderPanel(); }
  function renderPanel() {
    panel.innerHTML = "";
    const bg = layout.background;
    panel.append(el("h3", "", "Background"));
    panel.append(select([["navy", "Navy"], ["gradient", "Navy and gold"], ["picture", "A picture"]], bg.style, (v) => { bg.style = v; if (v === "picture" && !bg.pictureId && data.pictures[0]) bg.pictureId = data.pictures[0].id; }));
    if (bg.style === "picture") panel.append(labeled("Picture", select(pictureOptions(), bg.pictureId || "", (v) => { bg.pictureId = Number(v) || undefined; })));
    const p = layout.parts.find((x) => x.id === selected);
    if (!p) {
      panel.append(el("p", "muted", "Click a part of the slide to change it, drag it to move it, or add a part."));
    } else {
      panel.append(el("h3", "", { text: "Text", image: "Picture", qr: "QR code", groups: "Group boxes", widget: "Widget" }[p.type]));
      const boxes = el("div", "boxes");
      [["x", "Left %"], ["y", "Top %"], ["w", "Width %"], ["h", "Height %"]].forEach((b) => { const i = number(p[b[0]], 0.5, (v) => { p[b[0]] = v; }); i.dataset.box = b[0]; boxes.append(labeled(b[1], i)); });
      panel.append(boxes);
      const hide = el("input"); hide.type = "checkbox"; hide.checked = !!p.hidden;
      hide.addEventListener("change", () => { if (hide.checked) p.hidden = true; else delete p.hidden; render(); });
      const hideLabel = el("label", "check"); hideLabel.append(hide, document.createTextNode(" Hide this part")); panel.append(hideLabel);
      if (p.type === "text") {
        panel.append(labeled("Line up", select([["left", "Left"], ["center", "Center"], ["right", "Right"]], p.align, (v) => { p.align = v; })));
        panel.append(labeled("Up and down", select([["top", "Top"], ["center", "Middle"], ["bottom", "Bottom"]], p.valign, (v) => { p.valign = v; })));
        p.lines.forEach((l, k) => {
          const box = el("div", "line");
          const ta = el("textarea"); ta.value = l.text; ta.maxLength = 800;
          ta.addEventListener("input", () => { l.text = ta.value; render(); });
          box.append(labeled("Line " + (k + 1), ta));
          const row = el("div", "row3");
          row.append(labeled("Size", number(l.size, 0.1, (v) => { l.size = Math.min(15, Math.max(0.5, v)); })));
          row.append(labeled("Color", select([["white", "White"], ["gold", "Gold"], ["navy", "Navy"]], l.color, (v) => { l.color = v; })));
          const it = el("input"); it.type = "checkbox"; it.checked = !!l.italic;
          it.addEventListener("change", () => { if (it.checked) l.italic = true; else delete l.italic; render(); });
          const itl = el("label", "check"); itl.style.marginTop = "0"; itl.append(it, document.createTextNode(" Italic")); row.append(itl);
          box.append(row);
          if (p.lines.length > 1) box.append(button("Remove line", () => { p.lines.splice(k, 1); render(); renderPanel(); }, "danger"));
          panel.append(box);
        });
        if (p.lines.length < 12) panel.append(button("Add a line", () => { p.lines.push({ text: "", size: 2.4, color: "white" }); render(); renderPanel(); }));
        panel.append(el("p", "muted", "Words in braces fill in from the website: " + data.placeholders.map((n) => "{" + n + "}").join(", ") + ". A line left with only empty ones isn't shown."));
      } else if (p.type === "image") {
        const sources = [["logo", "Council meeting picture on the website"], ["shield", "The council's shield"], ["library", "A picture from the Pictures tab"]];
        if (data.hasPhoto) sources.unshift(["photo", "This slide's photo from the website"]);
        panel.append(labeled("Picture", select(sources, p.source, (v) => { p.source = v; if (v === "library" && !p.pictureId && data.pictures[0]) p.pictureId = data.pictures[0].id; })));
        if (p.source === "library") panel.append(labeled("Which picture", select(pictureOptions(), p.pictureId || "", (v) => { p.pictureId = Number(v) || undefined; })));
        panel.append(labeled("Without a picture", select([["shield", "Show the shield"], ["none", "Show nothing"]], p.fallback || (p.source === "logo" ? "shield" : "none"), (v) => { p.fallback = v; })));
      } else if (p.type === "qr") {
        panel.append(labeled("QR code", select([["join", "Opens the Tap to Join page"], ["link", "Opens another web address"], ["library", "A QR code picture from the Pictures tab"]], p.source, (v) => { p.source = v; if (v === "library" && !p.pictureId && data.pictures[0]) p.pictureId = data.pictures[0].id; })));
        if (p.source === "link") { const u = el("input"); u.type = "url"; u.placeholder = "https://"; u.value = p.url || ""; u.maxLength = 500; u.addEventListener("input", () => { p.url = u.value; render(); }); panel.append(labeled("Web address", u)); }
        if (p.source === "library") panel.append(labeled("Which picture", select(pictureOptions(), p.pictureId || "", (v) => { p.pictureId = Number(v) || undefined; })));
      } else if (p.type === "widget") {
        panel.append(labeled("Shows", select([["weekly", "Weekly groups"], ["monthly", "Monthly gatherings"], ["events", "Upcoming events"], ["news", "News"]], p.source, (v) => { p.source = v; if (v === "news") delete p.weekday; })));
        if (p.source !== "news") {
          const days = [["", "Any day"], [1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]];
          panel.append(labeled("Day", select(days, p.weekday === undefined ? "" : p.weekday, (v) => { if (v === "") delete p.weekday; else p.weekday = Number(v); })));
        }
        const m = el("input"); m.value = p.match || ""; m.maxLength = 60; m.placeholder = "Any title";
        m.addEventListener("input", () => { if (m.value.trim()) p.match = m.value; else delete p.match; render(); });
        panel.append(labeled("Only titles with", m));
        panel.append(labeled("How many, up to", number(p.count, 1, (v) => { p.count = Math.min(12, Math.max(1, Math.round(v))); })));
        panel.append(labeled("Look", select([["cards", "Boxes side by side"], ["list", "A list"]], p.look, (v) => { p.look = v; })));
        const pic = el("input"); pic.type = "checkbox"; pic.checked = !!p.pictures;
        pic.addEventListener("change", () => { p.pictures = pic.checked; render(); });
        const picLabel = el("label", "check"); picLabel.append(pic, document.createTextNode(" Show their pictures from the website")); panel.append(picLabel);
        const e = el("input"); e.value = p.empty || ""; e.maxLength = 120; e.placeholder = "Leave empty to show nothing";
        e.addEventListener("input", () => { if (e.value.trim()) p.empty = e.value; else delete p.empty; render(); });
        panel.append(labeled("When nothing matches, say", e));
        panel.append(el("p", "muted", "Fills itself from the website's calendar or news each time the slides refresh."));
      } else {
        panel.append(el("p", "muted", "The website's groups, laid out in boxes inside this part."));
      }
      if (p.type !== "groups") panel.append(button("Remove this part", () => { layout.parts = layout.parts.filter((x) => x !== p); selected = null; render(); renderPanel(); }, "danger"));
    }
    panel.append(el("h3", "", "Add a part"));
    panel.append(button("Text", () => addPart({ id: newId("text"), type: "text", x: 20, y: 40, w: 60, h: 20, align: "center", valign: "center", lines: [{ text: "New text", size: 3, color: "white" }] })));
    panel.append(button("Picture", () => addPart({ id: newId("picture"), type: "image", x: 35, y: 25, w: 30, h: 50, source: data.pictures.length ? "library" : "shield", pictureId: data.pictures.length ? data.pictures[0].id : undefined, fallback: "none" })));
    panel.append(button("QR code", () => addPart({ id: newId("qr"), type: "qr", x: 70, y: 25, w: 24, h: 50, source: "join" })));
    panel.append(button("Widget", () => addPart({ id: newId("widget"), type: "widget", x: 6, y: 22, w: 88, h: 66, source: "weekly", count: 6, pictures: true, look: "cards" })));
  }
  document.addEventListener("keydown", (e) => {
    const p = layout.parts.find((x) => x.id === selected);
    if (!p || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const d = { ArrowLeft: ["x", -0.5], ArrowRight: ["x", 0.5], ArrowUp: ["y", -0.5], ArrowDown: ["y", 0.5] }[e.key];
    if (!d) return;
    e.preventDefault(); p[d[0]] = snap(p[d[0]] + d[1]); render(); syncBox(p);
  });
  host.addEventListener("load", () => window.ckSlides.fit(host.firstElementChild), true);
  // The slide gets bigger or smaller with the window, so fit its text again.
  window.addEventListener("resize", () => window.ckSlides.fit(host.firstElementChild));
  render(); renderPanel();
})();</script>`;
