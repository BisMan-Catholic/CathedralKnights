/**
 * Each officer's own arrangement of the Overview's report cards: their order, how many columns wide each is, and which
 * are hidden. Officers change it with Arrange on the Overview; it changes nothing for anyone else.
 */
import type { Hono } from "hono";
import { type DB, now } from "../db.js";
import type { AdminEnv } from "./admin-auth.js";

/** The Overview's reports, in their default order. Ids are saved in layouts, so keep them once released. */
export const OVERVIEW_REPORTS = ["roster", "dues", "milestones", "details", "owes", "app"] as const;
export type OverviewReport = (typeof OVERVIEW_REPORTS)[number];
const isReport = (v: unknown): v is OverviewReport => (OVERVIEW_REPORTS as readonly unknown[]).includes(v);

export const MAX_WIDTH = 3;

export interface OverviewLayout {
  order: OverviewReport[];
  widths: Partial<Record<OverviewReport, number>>;
  hidden: OverviewReport[];
}

export const defaultLayout = (): OverviewLayout => ({ order: [...OVERVIEW_REPORTS], widths: {}, hidden: [] });

/** Keeps only known reports and widths of 2 or 3 columns; a report the saved order lacks (a new one) goes at the end. */
export function cleanLayout(raw: unknown): OverviewLayout {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const order = [...new Set(Array.isArray(v.order) ? v.order.filter(isReport) : [])];
  for (const r of OVERVIEW_REPORTS) if (!order.includes(r)) order.push(r);
  const widths: OverviewLayout["widths"] = {};
  if (v.widths && typeof v.widths === "object") {
    for (const [k, w] of Object.entries(v.widths as Record<string, unknown>)) {
      const n = Number(w);
      if (isReport(k) && Number.isInteger(n) && n >= 2 && n <= MAX_WIDTH) widths[k] = n;
    }
  }
  const hidden = [...new Set(Array.isArray(v.hidden) ? v.hidden.filter(isReport) : [])];
  return { order, widths, hidden };
}

export async function loadLayout(db: DB, username: string): Promise<OverviewLayout> {
  const row = await db.get<{ overview: string }>("SELECT overview FROM officer_layouts WHERE username = ?", username);
  if (!row?.overview) return defaultLayout();
  try {
    return cleanLayout(JSON.parse(row.overview));
  } catch {
    return defaultLayout();
  }
}

/** Puts each report's card in the officer's order, marked with its id and width, hidden ones kept for Arrange. */
export function arrangeCards(layout: OverviewLayout, cards: Record<OverviewReport, string>): string {
  return layout.order
    .map((id) => {
      const width = layout.widths[id] ?? 1;
      const hidden = layout.hidden.includes(id) ? " hidden" : "";
      return `<div class="card report" data-report="${id}" data-width="${width}"${hidden}>${cards[id]}</div>`;
    })
    .join("\n");
}

/**
 * Saves or resets the signed-in officer's layout. Under /admin/account/ because it's their own view, so a read-only
 * officer can arrange theirs too, and it's open whichever tabs they have.
 */
export function overviewLayoutRoutes(admin: Hono<AdminEnv>, db: DB) {
  admin.post("/account/overview-layout", async (c) => {
    const username = c.get("officer").username;
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_layout" }, 400);
    }
    if (body && typeof body === "object" && (body as { reset?: unknown }).reset === true) {
      await db.run("DELETE FROM officer_layouts WHERE username = ?", username);
      return c.json({ ok: true, layout: defaultLayout() });
    }
    const layout = cleanLayout(body);
    await db.run(
      "INSERT INTO officer_layouts (username, overview, updated_at) VALUES (?, ?, ?) ON CONFLICT (username) DO UPDATE SET overview = excluded.overview, updated_at = excluded.updated_at",
      username, JSON.stringify(layout), now(),
    );
    return c.json({ ok: true, layout });
  });
}

/**
 * Arrange on the Overview: drag a card (or use Earlier and Later), pick how many columns wide it is, hide or show it,
 * then Done saves. Cancel puts the page back as it was. Runs in the browser, not the Worker.
 */
export const ARRANGE_SCRIPT = `<script>(() => {
  const main = document.querySelector("main.grid");
  const bar = document.getElementById("arrange-bar");
  if (!main || !bar) return;
  const cards = () => [...main.querySelectorAll(".card.report")];
  const pack = () => window.ckPack && window.ckPack();
  const $ = (sel) => bar.querySelector(sel);
  let dragged = null;

  function tools(card) {
    const t = document.createElement("div");
    t.className = "arrange-tools";
    const w = Number(card.dataset.width) || 1;
    const hidden = card.classList.contains("off");
    t.innerHTML = '<span class="grip" aria-hidden="true">⠿</span>' +
      '<button type="button" data-act="earlier">Earlier</button><button type="button" data-act="later">Later</button>' +
      '<label>Width <select data-act="width">' + [1, 2, 3].map((n) => '<option value="' + n + '"' + (n === w ? " selected" : "") + ">" + n + (n === 1 ? " column" : " columns") + "</option>").join("") + "</select></label>" +
      '<button type="button" data-act="hide">' + (hidden ? "Show" : "Hide") + "</button>";
    t.addEventListener("click", (e) => {
      const act = e.target.dataset && e.target.dataset.act;
      if (act === "earlier" && card.previousElementSibling && card.previousElementSibling.classList.contains("report")) main.insertBefore(card, card.previousElementSibling);
      else if (act === "later" && card.nextElementSibling && card.nextElementSibling.classList.contains("report")) main.insertBefore(card.nextElementSibling, card);
      else if (act === "hide") { card.classList.toggle("off"); e.target.textContent = card.classList.contains("off") ? "Show" : "Hide"; }
      else return;
      if (act !== "hide") e.target.focus();
      pack();
    });
    t.querySelector("select").addEventListener("change", (e) => { card.dataset.width = e.target.value; pack(); });
    card.prepend(t);
  }

  function start() {
    main.classList.add("arranging");
    bar.querySelector(".idle").hidden = true;
    bar.querySelector(".busy").hidden = false;
    for (const card of cards()) {
      if (card.hidden) { card.hidden = false; card.classList.add("off"); }
      card.draggable = true;
      tools(card);
    }
    pack();
  }

  function layout() {
    const all = cards();
    const widths = {};
    for (const c of all) if (Number(c.dataset.width) > 1) widths[c.dataset.report] = Number(c.dataset.width);
    return { order: all.map((c) => c.dataset.report), widths, hidden: all.filter((c) => c.classList.contains("off")).map((c) => c.dataset.report) };
  }

  async function save(body) {
    const note = $(".note");
    note.textContent = "Saving…";
    try {
      const res = await fetch("/admin/account/overview-layout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
      if (!res.ok) throw new Error(String(res.status));
      location.reload();
    } catch {
      note.textContent = "Couldn't save. Check your connection and try again.";
    }
  }

  main.addEventListener("dragstart", (e) => {
    const card = e.target.closest && e.target.closest(".card.report");
    if (!main.classList.contains("arranging") || !card) return;
    dragged = card;
    card.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", card.dataset.report);
  });
  main.addEventListener("dragover", (e) => {
    const over = e.target.closest && e.target.closest(".card.report");
    if (!dragged || !over || over === dragged) return;
    e.preventDefault();
    const r = over.getBoundingClientRect();
    const before = e.clientY - r.top < r.height / 2;
    main.insertBefore(dragged, before ? over : over.nextElementSibling);
    pack();
  });
  main.addEventListener("drop", (e) => { if (dragged) e.preventDefault(); });
  main.addEventListener("dragend", () => { if (dragged) dragged.classList.remove("dragging"); dragged = null; pack(); });

  $("[data-arrange=start]").addEventListener("click", start);
  $("[data-arrange=done]").addEventListener("click", () => save(layout()));
  $("[data-arrange=cancel]").addEventListener("click", () => location.reload());
  $("[data-arrange=reset]").addEventListener("click", () => { if (confirm("Put your Overview back the way it comes?")) save({ reset: true }); });
})();</script>`;

/** The bar above the reports with Arrange, and Done, Cancel and Reset while arranging. */
export const ARRANGE_BAR = `<div id="arrange-bar" class="arrange-bar">
  <div class="idle"><button type="button" class="btn secondary" data-arrange="start">Arrange</button></div>
  <div class="busy" hidden><p>Drag cards to move them, or use Earlier and Later. Pick each card's width, or hide the ones you don't need. Only your Overview changes.</p>
    <button type="button" class="btn" data-arrange="done">Done</button>
    <button type="button" class="btn secondary" data-arrange="cancel">Cancel</button>
    <button type="button" class="btn secondary" data-arrange="reset">Reset to default</button>
    <span class="note muted" role="status"></span></div>
</div>`;
