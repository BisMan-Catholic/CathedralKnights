/**
 * The dashboard's Roster tab, where the roster is kept: every officer can add members, edit them, record dues and
 * keep the list of members waiting for a member number. Only an admin imports a roster file, marks a member
 * inactive or reactivates him, removes someone from the waiting list, and restores a backup. Every change is saved
 * with who made it, and changed cards update in Apple and Google Wallet right away.
 */
import { randomBytes } from "node:crypto";
import { logActivity } from "../activity.js";
import type { Context, Hono } from "hono";
import { councilDate, keyDate, pendingKey, rosterKey, runBackup, type BackupStore } from "../backup.js";
import { refreshCards } from "../cards.js";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import type { Officer } from "../officers.js";
import { memberClassName, memberTypeName, money, passKindsFor } from "../passes/membership.js";
import { addPending, getPending, listPending, pendingCsv, pendingFromForm, pendingName, removePending, updatePending, type PendingMember } from "../pending.js";
import type { ApnsTransport } from "../push/apns.js";
import type { FetchFn } from "../push/fcm.js";
import {
  ASSEMBLY_OFFICES, assemblyOfficerTitles, cardName, currentDuesYear, displayName, duesCurrent, getMember, openDuesClaim, listMembers, MAX_OFFICES,
  memberFromRow, memberToRow, OFFICES, officerTitles, rosterCsv, saveMembers, spreadsheetSafeCsv, splitOffices, type ChangedBy, type Member, type RosterColumn, type RosterRow,
} from "../roster.js";
import { planImport, readImportFile, type ImportFile, type ImportPlan } from "../roster-import.js";
import { listFilteredRoster, queryRoster, queryRosterOptions, rosterFilters } from "../roster-query.js";
import { esc } from "../util/html.js";
import { CARD_PREVIEW_CSS, cardPreview } from "./card-preview.js";
import { type AdminEnv, officerPage } from "./admin-auth.js";
import { zoneFormatter } from "../util/time.js";

const LABELS: Record<string, string> = {
  member_number: "Member number", first_name: "First name", middle_initial: "Middle initial", last_name: "Last name", suffix: "Suffix",
  degree: "Degree", council_number: "Council", assembly_number: "Assembly", dues_paid_through: "Paid through", status: "Status",
  recurring_dues: "Recurring dues", dues_assessment_balance: "Balance", member_type: "Member type", member_class: "Member class",
  years_of_service_council: "Years in the council", first_degree_date: "First Degree", fourth_degree_date: "Fourth Degree",
  years_of_service_assembly: "Years in the assembly", clergy_status: "Clergy title", note: "Note", guest: "Guest", officer: "Officer", officer_title: "Officer title",
  assembly_officer_title: "Assembly office",
};

const ACTIONS: Record<string, string> = {
  add: "Added", edit: "Edited", dues: "Recorded dues", inactive: "Marked inactive", active: "Reactivated", import: "Imported",
  restore: "Restored from a backup", sync: "Sync roster", "pending add": "Added to the waiting list", "pending edit": "Edited on the waiting list",
  "pending remove": "Removed from the waiting list",
  "dues claim": "Tapped I just paid my dues in the app",
};

/** The columns an officer can change on a member's page. The member number and status aren't among them. */
const EDITABLE: RosterColumn[] = [
  "first_name", "middle_initial", "last_name", "suffix", "clergy_status", "degree", "council_number", "assembly_number", "dues_paid_through",
  "recurring_dues", "dues_assessment_balance", "member_type", "member_class", "first_degree_date", "fourth_degree_date",
  "years_of_service_council", "years_of_service_assembly", "guest", "officer", "officer_title", "assembly_officer_title",
];

/** He tapped "I just paid my dues" in the app and his dues still aren't recorded. */
const saidPaid = (m: Member) => !m.guest && m.active && !!openDuesClaim(m);

const longDay = (sec: number) => zoneFormatter(config.council.timeZone, { dateStyle: "long" }).format(new Date(sec * 1000));

const IMPORT_SECONDS = 60 * 60;
const MAX_FILE_BYTES = 2_000_000;

const byOfficer = (o: Officer): ChangedBy => ({ username: o.username, name: o.name });

/** The year the Record dues button records: this year, or next year from October on (when next year's dues come in). */
export function duesYearToRecord(at = new Date()): number {
  const month = Number(zoneFormatter(config.council.timeZone, { month: "numeric" }).format(at));
  return currentDuesYear(at) + (month >= 10 ? 1 : 0);
}

/** A roster date ("09-24-2023") for a date field ("2023-09-24"). A date already in that form stays as it is. */
const isoFromUs = (s: string) => (/^\d{2}-\d{2}-\d{4}$/.test(s) ? `${s.slice(6, 10)}-${s.slice(0, 2)}-${s.slice(3, 5)}` : s);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function changesList(changes: { field: string; before: string; after: string }[]): string {
  if (!changes.length) return "";
  return `<ul class="muted" style="margin:4px 0 0;padding-left:18px">${changes
    .map((c) => `<li>${esc(LABELS[c.field] ?? c.field)}: ${c.before ? `<s>${esc(c.before)}</s> → ` : ""}${esc(c.after || "(blank)")}</li>`)
    .join("")}</ul>`;
}

function select(name: string, value: string, options: [string, string][]): string {
  const opts = options.some(([v]) => v === value) ? options : [...options, [value, value] as [string, string]];
  return `<select id="${name}" name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === value ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
}

/** The member form. Field names are roster.csv's columns, so a save is checked exactly like a roster row. */
function memberForm(row: Partial<RosterRow>, opts: { action: string; isNew: boolean; button: string }): string {
  const v = (c: RosterColumn) => esc(row[c] ?? "");
  const input = (c: RosterColumn, extra = "") => `<label for="${c}">${LABELS[c]}</label><input id="${c}" name="${c}" value="${v(c)}" ${extra}>`;
  return `<form method="post" action="${opts.action}">
    ${opts.isNew ? input("member_number", 'inputmode="numeric" required pattern="[0-9]{5,10}" autocomplete="off"') : ""}
    <div class="row"><div>${input("first_name", 'required maxlength="40"')}</div><div>${input("middle_initial", 'maxlength="2" style="max-width:6em"')}</div></div>
    <div class="row"><div>${input("last_name", 'required maxlength="40"')}</div><div>${input("suffix", 'maxlength="10" placeholder="Jr."')}</div></div>
    ${input("clergy_status", 'maxlength="30" placeholder="Father, Deacon…"')}
    <div class="row"><div><label for="degree">Degree</label>${select("degree", row.degree ?? "1", [["1", "1st"], ["2", "2nd"], ["3", "3rd"], ["4", "4th"]])}</div>
      <div>${input("council_number", 'inputmode="numeric" maxlength="8"')}</div><div>${input("assembly_number", 'inputmode="numeric" maxlength="8"')}</div></div>
    <div class="row"><div>${input("dues_paid_through", 'inputmode="numeric" required pattern="[0-9]{4}"')}</div>
      <div><label for="recurring_dues">Recurring dues</label>${select("recurring_dues", row.recurring_dues || "no", [["no", "No"], ["yes", "Yes"]])}</div>
      <div>${input("dues_assessment_balance", 'inputmode="decimal" placeholder="0.00"')}</div></div>
    <div class="row"><div><label for="member_type">Member type</label>${select("member_type", row.member_type ?? "", [["", "None"], ["A", "Associate (A)"], ["I", "Insurance (I)"], ["D", "Associate (D)"]])}</div>
      <div><label for="member_class">Member class</label>${select("member_class", row.member_class ?? "", [["", "None"], ["R", "Regular (R)"], ["H", "Honorary (H)"], ["L", "Honorary Life (L)"]])}</div></div>
    <p class="muted" style="margin-top:4px">Saving keeps an Honorary Life member paid through next year with a $0 balance. A member on recurring dues keeps the paid-through year recorded here, and his card stays good a year past it, so it doesn't run out while the Jan 1 payment is recorded.</p>
    <div class="row"><div><label for="first_degree_date">First Degree</label><input id="first_degree_date" name="first_degree_date" type="date" value="${esc(isoFromUs(row.first_degree_date ?? ""))}"></div>
      <div><label for="fourth_degree_date">Fourth Degree</label><input id="fourth_degree_date" name="fourth_degree_date" type="date" value="${esc(isoFromUs(row.fourth_degree_date ?? ""))}"></div></div>
    <div class="row"><div>${input("years_of_service_council", 'inputmode="numeric"')}</div><div>${input("years_of_service_assembly", 'inputmode="numeric"')}</div></div>
    <label for="guest">Guest from another council</label>${select("guest", row.guest || "no", [["no", `No, a member of Council ${config.council.number}`], ["yes", "Yes, a Knight of another council"]])}
    <p class="muted" style="margin-top:4px">A guest keeps his Wallet card and app sign-in, with his own council's number above, but isn't counted as a member or in dues.</p>
    <label class="check" style="margin-top:16px"><input type="hidden" name="officer" value="no"><input type="checkbox" id="officer" name="officer" value="yes"${row.officer === "yes" ? " checked" : ""}> Council officer</label>
    ${officesField(row.officer === "yes", splitOffices(row.officer_title ?? ""))}
    <p class="muted" style="margin-top:4px">An officer's offices go on his council card above his name (his highest office when they don't all fit) and all of them on the back. The app shows him an Officers tab that opens this dashboard. He still signs in here with his own officer account.</p>
    ${assemblyOfficesField(row.degree === "4", splitOffices(row.assembly_officer_title ?? "", ASSEMBLY_OFFICES))}
    <button type="submit">${esc(opts.button)}</button>
  </form>`;
}

/**
 * A box for each of the council's offices, since a member can hold several, and a field for any other office. The
 * form sends them as office[] and office_other; rowFromForm puts them back together as officer_title.
 */
function officesField(isOfficer: boolean, held: string[]): string {
  const others = held.filter((t) => !OFFICES.includes(t)).join(", ");
  const boxes = OFFICES.map((o) =>
    `<label class="check"><input type="checkbox" name="office[]" value="${esc(o)}"${held.includes(o) ? " checked" : ""}> ${esc(o)}</label>`).join("");
  return `<fieldset id="officer-title-field" class="offices"${isOfficer ? "" : " hidden"}><legend>Offices</legend>
    <input type="hidden" name="offices_form" value="1"><div class="office-boxes">${boxes}</div>
    <label for="office_other">Other offices</label><input id="office_other" name="office_other" value="${esc(others)}" maxlength="120" placeholder="Separate several with commas" autocomplete="off">
    <p class="muted">Tick every office he holds, up to ${MAX_OFFICES}.</p></fieldset>`;
}

/**
 * A box for each of the Fourth Degree assembly's offices, shown only for a 4th degree member. The form sends them as
 * assembly_office[] and assembly_office_other; rowFromForm puts them back together as assembly_officer_title.
 */
function assemblyOfficesField(isFourthDegree: boolean, held: string[]): string {
  const others = held.filter((t) => !ASSEMBLY_OFFICES.includes(t)).join(", ");
  const boxes = ASSEMBLY_OFFICES.map((o) =>
    `<label class="check"><input type="checkbox" name="assembly_office[]" value="${esc(o)}"${held.includes(o) ? " checked" : ""}> ${esc(o)}</label>`).join("");
  return `<fieldset id="assembly-office-field" class="offices"${isFourthDegree ? "" : " hidden"}><legend>Assembly offices (4th degree)</legend>
    <input type="hidden" name="assembly_offices_form" value="1"><div class="office-boxes">${boxes}</div>
    <label for="assembly_office_other">Other assembly offices</label><input id="assembly_office_other" name="assembly_office_other" value="${esc(others)}" maxlength="120" placeholder="Separate several with commas" autocomplete="off">
    <p class="muted">Tick every assembly office he holds, up to ${MAX_OFFICES}. They go on his Assembly card above his name (his highest office when they don't all fit) and all of them on its back, never on his council card.</p></fieldset>`;
}

/**
 * Shows the offices only for an officer, the assembly offices only for a 4th degree member, and redraws the card preview as the form changes. The preview comes from
 * the server, so it's built exactly like the real card.
 */
const FORM_SCRIPT = `<script>
(() => {
  const box = document.getElementById("officer"), title = document.getElementById("officer-title-field");
  if (box && title) box.addEventListener("change", () => { title.hidden = !box.checked; if (box.checked) title.querySelector("input[type=checkbox]")?.focus(); });
  const degree = document.getElementById("degree"), assembly = document.getElementById("assembly-office-field");
  if (degree && assembly) degree.addEventListener("change", () => { assembly.hidden = degree.value !== "4"; });
  const preview = document.getElementById("card-preview");
  const form = preview && preview.closest(".split").querySelector("form");
  if (!form || !preview.dataset.url) return;
  let timer, asked = 0;
  const redraw = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const n = ++asked;
      try {
        const res = await fetch(preview.dataset.url, { method: "POST", body: new URLSearchParams(new FormData(form)), credentials: "same-origin" });
        if (res.ok && n === asked) preview.innerHTML = await res.text();
      } catch {}
    }, 300);
  };
  form.addEventListener("input", redraw);
  form.addEventListener("change", redraw);
})();
</script>`;

const ROSTER_FILTER_SCRIPT = `<script>
(() => {
  const form = document.getElementById("roster-filters");
  if (!form) return;
  const KEY = "roster-filter-focus";
  const typed = (el) => el && el.matches && el.matches("#q, input[data-match]");

  // Put the cursor back in the box that was being typed in before the page reloaded.
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
    sessionStorage.removeItem(KEY);
    const field = saved && form.elements.namedItem(saved.name);
    if (field && typed(field)) {
      field.focus();
      const at = Math.min(saved.at, field.value.length);
      try { field.setSelectionRange(at, at); } catch {}
    }
  } catch {}

  // Each reload is a request against the Worker's CPU limit, so wait for a
  // real pause and skip it when nothing would change.
  const state = () => new URLSearchParams(new FormData(form)).toString();
  const loaded = state();
  let timer;
  const submit = () => { if (state() !== loaded) form.requestSubmit(); };

  form.addEventListener("submit", () => {
    clearTimeout(timer);
    const el = document.activeElement;
    if (typed(el) && form.contains(el)) {
      let at = el.value.length;
      try { at = el.selectionStart ?? at; } catch {}
      try { sessionStorage.setItem(KEY, JSON.stringify({ name: el.name, at })); } catch {}
    }
  });

  form.addEventListener("input", (event) => {
    if (!typed(event.target)) return;
    clearTimeout(timer);
    timer = setTimeout(submit, 600);
  });

  form.addEventListener("change", (event) => {
    if (event.target.matches("select")) {
      clearTimeout(timer);
      submit();
    }
  });
})();
</script>`;

/** The Details form beside a preview of his card. */
const formWithPreview = (form: string, preview: string, url: string) =>
  `<style>${CARD_PREVIEW_CSS}</style><div class="split"><div>${form}</div><aside id="card-preview" data-url="${url}">${preview}</aside></div>${FORM_SCRIPT}`;

/** The form's values as a roster row. Dates come from the date fields as YYYY-MM-DD, which the roster check accepts. */
function rowFromForm(f: Record<string, unknown>, columns: RosterColumn[]): Partial<RosterRow> {
  const row: Partial<RosterRow> = {};
  for (const c of columns) if (typeof f[c] === "string") row[c] = String(f[c]).trim().slice(0, 60);
  // The offices come from a box for each office plus Other offices; the roster keeps them in one column.
  if (columns.includes("officer_title") && f.offices_form !== undefined) {
    const ticked = ([] as unknown[]).concat(f["office[]"] ?? f.office ?? []).filter((t): t is string => typeof t === "string");
    const other = typeof f.office_other === "string" ? f.office_other.slice(0, 120) : "";
    row.officer_title = splitOffices([...ticked, other].join(",")).join(", ");
  }
  // The assembly offices work the same way; the roster check drops them for a member who isn't 4th degree.
  if (columns.includes("assembly_officer_title") && f.assembly_offices_form !== undefined) {
    const ticked = ([] as unknown[]).concat(f["assembly_office[]"] ?? f.assembly_office ?? []).filter((t): t is string => typeof t === "string");
    const other = typeof f.assembly_office_other === "string" ? f.assembly_office_other.slice(0, 120) : "";
    row.assembly_officer_title = splitOffices([...ticked, other].join(","), ASSEMBLY_OFFICES).join(", ");
  }
  return row;
}

function pendingForm(p: Partial<PendingMember>, action: string, button: string): string {
  const v = (s: unknown) => esc(s ?? "");
  return `<form method="post" action="${action}">
    <div class="row"><div><label for="first_name">First name</label><input id="first_name" name="first_name" value="${v(p.firstName)}" required maxlength="40"></div>
      <div><label for="middle_initial">Middle initial</label><input id="middle_initial" name="middle_initial" value="${v(p.middleInitial)}" maxlength="2"></div></div>
    <div class="row"><div><label for="last_name">Last name</label><input id="last_name" name="last_name" value="${v(p.lastName)}" required maxlength="40"></div>
      <div><label for="suffix">Suffix</label><input id="suffix" name="suffix" value="${v(p.suffix)}" maxlength="10"></div></div>
    <div class="row"><div><label for="degree">Degree</label>${select("degree", String(p.degree ?? 1), [["1", "1st"], ["2", "2nd"], ["3", "3rd"], ["4", "4th"]])}</div>
      <div><label for="dues_paid_through">Paid through</label><input id="dues_paid_through" name="dues_paid_through" value="${v(p.duesPaidThrough)}" inputmode="numeric" pattern="[0-9]{4}" placeholder="Blank if not paid"></div>
      <div><label for="recurring_dues">Recurring dues</label>${select("recurring_dues", p.recurringDues ? "yes" : "no", [["no", "No"], ["yes", "Yes"]])}</div></div>
    <label for="note">Note</label><input id="note" name="note" value="${v(p.note)}" maxlength="200" placeholder="Like when he took his First Degree">
    <button type="submit">${esc(button)}</button>
  </form>`;
}

/** The roster table's columns, in order, and how each one sorts. */
const COLUMNS: { label: string; type: "num" | "text" }[] = [
  { label: "Number", type: "num" }, { label: "Name", type: "text" }, { label: "Degree", type: "num" }, { label: "Type", type: "text" }, { label: "Class", type: "text" },
  { label: "Since", type: "num" }, { label: "Paid through", type: "num" }, { label: "Recurring", type: "text" }, { label: "Balance", type: "num" },
  { label: "Wallet", type: "text" },
];

/** Where a member's card is, for the roster's Wallet column. Google only says an Add to Google Wallet was started. */
const walletLabel = (w: { apple: boolean; google: boolean } | undefined) =>
  !w ? "" : w.apple && w.google ? "Apple and Google" : w.apple ? "Apple" : w.google ? "Google" : "";

/** Menu choices for the Type or Class filter: each value on the roster, then None when some members have none. */
const namedOptions = (values: string[]) => values.filter(Boolean).sort().map((v) => [v, v]).concat(values.includes("") ? [["", "None"]] : []);

/** A filter menu for one roster column. */
function filterSelect(col: number, what: string, options: string[][], hasNone = false, selected = ""): string {
  const kind = what === "balance" ? ' data-kind="balance"' : "";
  const names = ["number", "name", "degree", "type", "class", "since", "paid", "recurring", "balance", "wallet"];
  return `<select name="${names[col]}" data-col="${col}"${kind}${hasNone ? ' data-any="1"' : ""} aria-label="Filter by ${esc(what)}"><option value=""${selected === "" ? " selected" : ""}>Any</option>${options
    .map(([v, label]) => {
      const value = hasNone && v === "" ? "(none)" : v;
      return `<option value="${esc(value)}"${selected === value ? " selected" : ""}>${esc(label)}</option>`;
    })
    .join("")}</select>`;
}

const errorCard = (errors: string[]) =>
  errors.length ? `<div class="card bad" role="alert"><strong>That wasn't saved.</strong><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>` : "";

export function rosterRoutes(admin: Hono<AdminEnv>, db: DB, apns: ApnsTransport, googleFetch?: FetchFn, backups?: BackupStore) {
  const when = (s: unknown) =>
    zoneFormatter(config.council.timeZone, { dateStyle: "medium", timeStyle: "short" }).format(new Date(Number(s) * 1000));
  /** Wallet card and app status for one member: what the server knows, never more. */
  const walletCard = (
    m: Member,
    passes: { kind: string; updated_at: number; google_saved: number; devices: number; added: number | null }[],
    signIns: { n: number; last: number | null } | undefined,
    phones: { platform: string; n: number; last: number }[],
  ) => {
    const label = (kind: string) => (kind === "assembly" ? "Assembly card (4th degree)" : "Council card");
    // A card he can have but hasn't added yet, like the Assembly card of a Knight (or guest) who became
    // Fourth Degree after adding his Council card, so officers can see it's waiting for him.
    const notAdded = passes.length && m.active
      ? passKindsFor(m).filter((k) => !passes.some((p) => p.kind === k))
        .map((k) => `<tr><td>${label(k)}</td><td class="muted">Not added yet</td><td class="muted">Not added</td><td></td></tr>`).join("")
      : "";
    const cardRows = passes.map((p) => {
      const apple = p.devices
        ? `On ${p.devices} ${p.devices === 1 ? "device" : "devices"}${p.added ? `, first added ${esc(when(p.added))}` : ""}`
        : '<span class="muted">Downloaded, not on a device now</span>';
      const google = p.google_saved ? "Add to Google Wallet started" : '<span class="muted">Not added</span>';
      return `<tr><td>${label(p.kind)}</td><td>${apple}</td><td>${google}</td><td>${esc(when(p.updated_at))}</td></tr>`;
    }).join("") + notAdded;
    const app = signIns?.n
      ? `Signed in, most recently on ${esc(when(signIns.last))}${signIns.n > 1 ? ` (${signIns.n} sign-ins still open)` : ""}`
      : '<span class="muted">Not signed in to the app</span>';
    const push = phones.length
      ? phones.map((d) => `${d.n} ${d.platform === "android" ? "Android" : "iPhone or iPad"}, last checked in ${esc(when(d.last))}`).join("; ")
      : '<span class="muted">None</span>';
    return `<div class="card"><h2>Wallet and app</h2>
      ${cardRows ? `<table><tr><th>Card</th><th>Apple Wallet</th><th>Google Wallet</th><th>Card last updated</th></tr>${cardRows}</table>`
        : `<p class="muted">${m.active ? "He hasn't added his card yet." : "No card was issued."}</p>`}
      <p><strong>App:</strong> ${app}</p><p><strong>Notifications:</strong> ${push}</p>
      <p class="muted">Google doesn't tell the council whether a card was saved, only that he started adding it.</p></div>`;
  };
  const flash = (c: Context) => (c.req.query("ok") ? `<div class="card ok">${esc(c.req.query("ok"))}</div>` : "");
  const page = (c: Context<AdminEnv>, title: string, body: string, status: 200 | 400 | 403 | 404 = 200) =>
    c.html(officerPage(c.get("officer"), "roster", title, body), status);
  const adminOnly = (c: Context<AdminEnv>) =>
    c.get("officer").admin ? undefined : page(c, "Roster", `<div class="card"><p>Only an admin can do that.</p><p><a href="/admin/roster">Back to the roster</a></p></div>`, 403);
  /** Importing a roster file: admins, and officers given Import roster on the Officers tab. */
  const importersOnly = (c: Context<AdminEnv>) =>
    c.get("officer").canImport ? undefined : page(c, "Roster", `<div class="card"><p>Ask an admin for permission to import the roster.</p><p><a href="/admin/roster">Back to the roster</a></p></div>`, 403);
  /** Backups (see, back up now, download, restore): admins, and officers given Backups on the Officers tab. */
  const backupsOnly = (c: Context<AdminEnv>) =>
    c.get("officer").canBackups ? undefined : page(c, "Roster", `<div class="card"><p>Ask an admin for permission to use roster backups.</p><p><a href="/admin/roster">Back to the roster</a></p></div>`, 403);
  /** A preview belongs to Import roster when it came from a file, and to Backups when it restores a backup. */
  const mayFinish = (c: Context<AdminEnv>, kind: "import" | "restore") => (kind === "restore" ? backupsOnly(c) : importersOnly(c));

  /** Saves members, refreshes their cards, and says what happened. */
  async function save(c: Context<AdminEnv>, members: Member[], action: string, also: Parameters<typeof saveMembers>[2]["also"] = [], current?: Member[]) {
    const result = await saveMembers(db, members, { by: byOfficer(c.get("officer")), action, also, current });
    const cards = await refreshCards(db, apns, googleFetch, result.changed);
    return { ...result, ...cards };
  }

  // ---------- The list ----------
  admin.get("/roster", async (c) => {
    const o = c.get("officer");
    const filters = rosterFilters(c.req.query());

    const [result, options, pending] = await Promise.all([
      queryRoster(db, filters),
      queryRosterOptions(db),
      listPending(db),
    ]);

    const { members, wallets, total, page: currentPage, pages, size } = result;
    const { activeMembers, guests, types, classes, paidYears } = options;

    const rosterUrl = (overrides: Partial<typeof filters> = {}, path = "/admin/roster") => {
      const values = { ...filters, ...overrides };
      const params = new URLSearchParams();

      for (const [key, value] of Object.entries(values)) {
        if (value !== "" && value !== undefined && value !== null) {
          params.set(key, String(value));
        }
      }

      const query = params.toString();
      return `${path}${query ? `?${query}` : ""}`;
    };

    const hasFilters = Boolean(
      filters.q || filters.group || filters.number || filters.name ||
      filters.degree || filters.type || filters.class || filters.since || filters.paid ||
      filters.recurring || filters.balance || filters.wallet
    );

    const sorted = filters.sort !== 1 || filters.dir !== "asc";

    const exportUrl = rosterUrl({ page: 1 }, "/admin/roster.csv").replace(
      "/admin/roster.csv?",
      "/admin/roster.csv?filtered=1&",
    );

    const rows = members.map((m) => {
      const behind = !m.guest && !duesCurrent(m);
      const tags = !m.active
        ? "inactive"
        : m.guest
          ? ["guest", m.degree === 4 ? "fourth" : ""].filter(Boolean).join(" ")
          : ["member", m.officer ? "officer" : "", behind ? "behind" : "paid", m.degree === 4 ? "fourth" : "", m.recurringDues ? "recurring" : "", (m.duesAssessmentBalance ?? 0) > 0 ? "owes" : ""].filter(Boolean).join(" ");


      const since = m.firstDegreeDate.slice(0, 4);
      const balance = m.duesAssessmentBalance;

      return `<tr data-tags="${tags}">
        <td>${esc(m.memberNumber)}</td>
        <td><a href="/admin/roster/${esc(m.memberNumber)}"><strong>${esc(cardName(m))}</strong></a>${m.guest ? ` <span class="badge">Guest, Council ${esc(m.councilNumber)}</span>` : ""}${officerTitles(m).map((t) => ` <span class="badge">${esc(t)}</span>`).join("")}${assemblyOfficerTitles(m).map((t) => ` <span class="badge">${esc(t)}</span>`).join("")}${saidPaid(m) ? ' <span class="badge">Says he just paid</span>' : ""}</td>
        <td>${m.degree}</td>
        <td>${m.memberType ? esc(memberTypeName(m.memberType)) : ""}</td>
        <td>${m.memberClass ? esc(m.memberClass === "R" ? "Regular" : memberClassName(m.memberClass)) : ""}</td>
        <td>${esc(since)}</td>
        ${m.guest ? '<td class="muted">Guest</td>' : `<td${behind && m.active ? ' class="bad"' : ""}>${m.duesPaidThrough}</td>`}
        <td>${m.recurringDues ? "Yes" : ""}</td>
        <td>${balance == null ? "" : esc(money(balance))}</td>
        <td>${walletLabel(wallets.get(m.memberNumber))}</td>
      </tr>`;
    }).join("");

    const waiting = pending
      .map((p) => `<tr><td><a href="/admin/roster/pending/${p.id}"><strong>${esc(pendingName(p))}</strong></a></td><td>${p.degree}</td>
        <td>${p.duesPaidThrough ?? '<span class="muted">Not paid</span>'}</td><td class="muted">${esc(p.note)}</td></tr>`)
      .join("");

    const sortHeader = (column: typeof COLUMNS[number], i: number) => {
      const direction = filters.sort === i && filters.dir === "asc" ? "desc" : "asc";
      const active = filters.sort === i;
      const aria = active ? (filters.dir === "asc" ? "ascending" : "descending") : "none";
      const arrow = active ? (filters.dir === "asc" ? " ▲" : " ▼") : "";

      return `<th aria-sort="${aria}"><a class="sort" href="${esc(rosterUrl({ sort: i, dir: direction, page: 1 }))}">${column.label}${arrow}</a></th>`;
    };

    const groupOptions = [
      ["", "Everyone"],
      ...(guests ? [["member", "Members only"], ["guest", "Guests from other councils"]] : []),
      ["officer", "Officers"],
      ["behind", "Behind on dues"],
      ["owes", "Owes a balance"],
      ["fourth", "4th degree"],
      ["recurring", "Recurring dues"],
      ["inactive", "Inactive"],
    ];

    const groupSelect = `<select id="f" name="group">${groupOptions.map(([value, label]) =>
      `<option value="${value}"${filters.group === value ? " selected" : ""}>${label}</option>`
    ).join("")}</select>`;

    const filterRow = `<tr class="filters">
      <th><input name="number" data-col="0" data-match="starts" inputmode="numeric" placeholder="Starts with" aria-label="Filter by member number" value="${esc(filters.number)}" autocomplete="off"></th>
      <th><input name="name" data-col="1" data-match="text" placeholder="Contains" aria-label="Filter by name" value="${esc(filters.name)}" autocomplete="off"></th>
      <th>${filterSelect(2, "degree", [["1", "1st"], ["2", "2nd"], ["3", "3rd"], ["4", "4th"]], false, filters.degree)}</th>
      <th>${filterSelect(3, "type", namedOptions(types), true, filters.type)}</th>
      <th>${filterSelect(4, "class", namedOptions(classes), true, filters.class)}</th>
      <th><input name="since" data-col="5" data-match="range" placeholder="2000 or 1990-2010" aria-label="Filter by year joined" value="${esc(filters.since)}" autocomplete="off"></th>
      <th>${filterSelect(6, "paid through year", paidYears.map(String).map((y) => [y, y]), false, filters.paid)}</th>
      <th>${filterSelect(7, "recurring dues", [["yes", "Yes"], ["no", "No"]], false, filters.recurring)}</th>
      <th>${filterSelect(8, "balance", [["owes", "Owes"], ["zero", "$0.00"], ["none", "Blank"]], false, filters.balance)}</th>
      <th>${filterSelect(9, "wallet", [["apple", "Apple"], ["google", "Google"], ["both", "Both"], ["either", "Either"], ["none", "Neither"]], false, filters.wallet)}</th>
    </tr>`;

    const pageLinks = `<nav class="row roster-pagination" aria-label="Roster pages" style="align-items:center;justify-content:space-between">
      <span class="muted">Page ${currentPage} of ${pages} · ${total} matching ${total === 1 ? "member" : "members"}</span>
      <span>
        ${currentPage > 1 ? `<a class="btn secondary" href="${esc(rosterUrl({ page: currentPage - 1 }))}">Previous</a>` : ""}
        ${currentPage < pages ? `<a class="btn secondary" href="${esc(rosterUrl({ page: currentPage + 1 }))}">Next</a>` : ""}
      </span>
    </nav>`;

    return page(
      c,
      "Roster",
      `${flash(c)}
      <div class="card actions">${o.readOnly ? "" : `<a class="btn" href="/admin/roster/new">Add a member</a>`}
        <a class="btn secondary" href="/admin/roster.csv">Download CSV</a>
        <a class="btn secondary" href="/admin/roster/changes">Changes</a>
        ${o.canImport ? `<a class="btn secondary" href="/admin/roster/import">Import</a>` : ""} ${o.canBackups ? `<a class="btn secondary" href="/admin/roster/backups">Backups</a>` : ""}</div>
      <div class="card">
        <form id="roster-filters" method="get" action="/admin/roster">
          <input type="hidden" name="sort" value="${filters.sort}">
          <input type="hidden" name="dir" value="${filters.dir}">
          <div class="toolbar">
            <div class="search"><label for="q">Search</label><input id="q" name="q" type="search" placeholder="Name or member number" value="${esc(filters.q)}" autocomplete="off"></div>
            <div class="show"><label for="f">Show</label>${groupSelect}</div>
            <a class="btn secondary" id="clear" href="/admin/roster">Clear filters</a>
            <a class="btn secondary" id="export" href="${esc(exportUrl)}"${hasFilters || sorted ? "" : " hidden"}>Download what's shown (${total})</a>
            <label class="size">Rows per page <select name="size">
              ${[10, 25, 50, 100].map((n) => `<option value="${n}"${size === n ? " selected" : ""}>${n}</option>`).join("")}
            </select></label>
          </div>
          <div class="scroll"><table class="roster"><thead><tr>${COLUMNS.map(sortHeader).join("")}</tr>
            ${filterRow}</thead>
          <tbody>${rows || '<tr><td colspan="10">No matching members. Adjust your filters or add a member.</td></tr>'}</tbody></table></div>
        </form>
        ${ROSTER_FILTER_SCRIPT}
        <p class="muted"><span id="count">${total} matching ${total === 1 ? "member" : "members"} · ${activeMembers} active members${guests ? ` and ${plural(guests, "guest")}` : ""}</span></p>
        ${pageLinks}
        <p class="muted">Member details are for council business only. Tap a name to edit it or record dues. Tap a column heading to sort. Wallet shows Apple when the card is in Apple Wallet on one of his devices now, and Google when he started adding it to Google Wallet, since Google doesn't say whether he finished.</p>
      </div>
      <div class="card"><h2>Waiting for a member number</h2>
      ${waiting ? `<table><tr><th>Name</th><th>Degree</th><th>Paid through</th><th>Note</th></tr>${waiting}</table>` : '<p class="muted">Nobody is waiting.</p>'}
      ${o.readOnly ? "" : `<p><a class="btn secondary" href="/admin/roster/pending/new">Add someone waiting</a></p>`}
      <p class="muted">When his member number comes, open his name and enter it. He moves onto the roster and can add his card.</p></div>`,
    );
  });

  /** The whole roster, a filtered roster, or legacy ?only=1,2,3 member-number export. */
  admin.get("/roster.csv", async (c) => {
    const only = c.req.query("only");
    const filtered = c.req.query("filtered") === "1";
    let list: Member[];
    let name = `roster-${councilDate()}.csv`;

    if (only !== undefined) {
      const members = await listMembers(db);
      const byNumber = new Map(members.map((m) => [m.memberNumber, m]));
      list = [...new Set(only.split(",").map((n) => n.trim()).filter(Boolean))]
        .flatMap((n) => byNumber.get(n) ?? []);
      name = `roster-shown-${councilDate()}.csv`;
    } else if (filtered) {
      list = await listFilteredRoster(db, rosterFilters(c.req.query()));
      name = `roster-shown-${councilDate()}.csv`;
    } else {
      list = await listMembers(db);
    }

    const o = c.get("officer");
    await logActivity(db, c, {
      kind: "roster-export", username: o.username, name: o.name || o.username,
      detail: `${plural(list.length, "member")}, ${only !== undefined || filtered ? "the members shown on the Roster tab" : "the whole roster"}`,
    });
    return c.body(spreadsheetSafeCsv(rosterCsv(list)), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    });
  });

  admin.get("/pending.csv", async (c) => {
    const o = c.get("officer");
    const pending = await listPending(db);
    await logActivity(db, c, { kind: "pending-export", username: o.username, name: o.name || o.username, detail: `${pending.length} waiting` });
    return c.body(spreadsheetSafeCsv(pendingCsv(pending)), 200, {
      "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="pending-${councilDate()}.csv"`, "cache-control": "no-store",
    });
  },
  );

  // ---------- Adding a member ----------

  const newRow = (): Partial<RosterRow> => ({ council_number: config.council.number, degree: "1", dues_paid_through: String(duesYearToRecord()), recurring_dues: "no" });

  /** A card preview needs a member; until the form is filled in, a sample one stands in. */
  const previewOf = (row: Partial<RosterRow>) =>
    memberFromRow({ ...newRow(), first_name: "First", last_name: "Last", ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== "")), member_number: row.member_number || "0000000", status: row.status || "active" }).member;
  const newFormWithPreview = (row: Partial<RosterRow>) => {
    const m = previewOf(row);
    return formWithPreview(memberForm(row, { action: "/admin/roster/new", isNew: true, button: "Add to the roster" }), m ? cardPreview(m) : "", "/admin/roster/new/preview");
  };

  admin.post("/roster/new/preview", async (c) => {
    const m = previewOf(rowFromForm(await c.req.parseBody(), ["member_number", ...EDITABLE]));
    return m ? c.html(cardPreview(m)) : c.body(null, 422);
  });

  admin.get("/roster/new", (c) =>
    page(c, "Add a member", `<div class="card"><p class="muted">For someone who already has a member number. If he's still waiting for one,
      <a href="/admin/roster/pending/new">add him to the waiting list</a> instead.</p>
      ${newFormWithPreview(newRow())}</div>`),
  );

  admin.post("/roster/new", async (c) => {
    const f = await c.req.parseBody();
    const row = { ...rowFromForm(f, ["member_number", ...EDITABLE]), status: "active" };
    row.member_number = (row.member_number ?? "").replace(/\D/g, "");
    const { member, errors } = memberFromRow(row);
    if (member && (await getMember(db, member.memberNumber))) {
      errors.push(`Member ${member.memberNumber} is already on the roster.`);
    }
    if (!member || errors.length) {
      return page(c, "Add a member", `${errorCard(errors)}<div class="card">${newFormWithPreview(row)}</div>`, 400);
    }
    await save(c, [member], "add");
    return c.redirect(`/admin/roster/${member.memberNumber}?ok=${encodeURIComponent(`${displayName(member)} is on the roster.`)}`, 303);
  });

  // ---------- The change history ----------

  admin.get("/roster/changes", async (c) => {
    const rows = await db.all<{ at: number; officer: string; officer_name: string; action: string; member_number: string; name: string; changes: string }>(
      "SELECT * FROM roster_changes ORDER BY at DESC, id DESC LIMIT 200");
    return page(
      c,
      "Roster changes",
      `<div class="card"><p class="muted">The last 200 changes, newest first. <a href="/admin/roster">Back to the roster</a></p>
      <table><tr><th>When</th><th>Who</th><th>What</th></tr>${rows
        .map((r) => `<tr><td>${esc(when(r.at))}</td><td>${esc(r.officer_name || r.officer)}</td>
          <td>${esc(ACTIONS[r.action] ?? r.action)}: ${r.member_number ? `<a href="/admin/roster/${esc(r.member_number)}">${esc(r.name)}</a>` : esc(r.name)}
          ${changesList(JSON.parse(r.changes))}</td></tr>`)
        .join("") || '<tr><td colspan="3">No changes yet.</td></tr>'}</table></div>`,
    );
  });

  // ---------- The waiting list ----------

  admin.get("/roster/pending/new", (c) =>
    page(c, "Waiting for a member number", `<div class="card">${pendingForm({ degree: 1 }, "/admin/roster/pending/new", "Add to the waiting list")}</div>`),
  );

  admin.post("/roster/pending/new", async (c) => {
    const f = await c.req.parseBody();
    const { pending, errors } = pendingFromForm(f);
    if (!pending) return page(c, "Waiting for a member number", `${errorCard(errors)}<div class="card">${pendingForm({ degree: 1 }, "/admin/roster/pending/new", "Add to the waiting list")}</div>`, 400);
    await addPending(db, pending, byOfficer(c.get("officer")));
    return c.redirect(`/admin/roster?ok=${encodeURIComponent(`${pendingName(pending)} is on the waiting list.`)}`, 303);
  });

  const pendingPage = async (c: Context<AdminEnv>, p: PendingMember, errors: string[] = [], status: 200 | 400 = 200) =>
    page(
      c,
      pendingName(p),
      `${errorCard(errors)}
      <div class="card"><h2>His member number came</h2>
        <form method="post" action="/admin/roster/pending/${p.id}/number">
          <label for="member_number">Member number</label><input id="member_number" name="member_number" inputmode="numeric" required pattern="[0-9]{5,10}" autocomplete="off">
          <button type="submit">Move him onto the roster</button></form>
        <p class="muted">${p.duesPaidThrough ? `He'll be paid through ${p.duesPaidThrough}.` : "He isn't marked as paid, so he'll show as behind on dues until you record them."}</p></div>
      <div class="card"><h2>Details</h2>${pendingForm(p, `/admin/roster/pending/${p.id}`, "Save")}</div>
      ${c.get("officer").admin ? `<div class="card"><form method="post" action="/admin/roster/pending/${p.id}/remove"><button class="btn secondary danger" ${askFirst(`Take ${pendingName(p)} off the waiting list?`)}>Remove from the waiting list</button></form></div>` : ""}`,
      status,
    );

  admin.get("/roster/pending/:id{[0-9]+}", async (c) => {
    const p = await getPending(db, Number(c.req.param("id")));
    return p ? pendingPage(c, p) : c.notFound();
  });

  admin.post("/roster/pending/:id{[0-9]+}", async (c) => {
    const id = Number(c.req.param("id"));
    const prev = await getPending(db, id);
    if (!prev) return c.notFound();
    const { pending, errors } = pendingFromForm(await c.req.parseBody());
    if (!pending) return pendingPage(c, prev, errors, 400);
    await updatePending(db, id, pending, byOfficer(c.get("officer")));
    return c.redirect(`/admin/roster?ok=${encodeURIComponent(`Saved ${pendingName(pending)}.`)}`, 303);
  });

  admin.post("/roster/pending/:id{[0-9]+}/number", async (c) => {
    const id = Number(c.req.param("id"));
    const p = await getPending(db, id);
    if (!p) return c.notFound();
    const f = await c.req.parseBody();
    const { member, errors } = memberFromRow({
      member_number: String(f.member_number ?? "").replace(/\D/g, ""), first_name: p.firstName, middle_initial: p.middleInitial, last_name: p.lastName,
      suffix: p.suffix, degree: String(p.degree), council_number: config.council.number, status: "active",
      dues_paid_through: String(p.duesPaidThrough ?? currentDuesYear() - 1), recurring_dues: p.recurringDues ? "yes" : "no",
    });
    if (member && (await getMember(db, member.memberNumber))) errors.push(`Member ${member.memberNumber} is already on the roster.`);
    if (!member || errors.length) return pendingPage(c, p, errors, 400);
    await save(c, [member], "add", [["DELETE FROM pending_members WHERE id = ?", [id]]]);
    return c.redirect(`/admin/roster/${member.memberNumber}?ok=${encodeURIComponent(`${displayName(member)} is on the roster.`)}`, 303);
  });

  admin.post("/roster/pending/:id{[0-9]+}/remove", async (c) => {
    const refused = adminOnly(c);
    if (refused) return refused;
    const ok = await removePending(db, Number(c.req.param("id")), byOfficer(c.get("officer")));
    return ok ? c.redirect("/admin/roster?ok=Taken+off+the+waiting+list.", 303) : c.notFound();
  });

  // ---------- Import (admins, and officers given Import roster) ----------

  async function storeImport(c: Context<AdminEnv>, kind: "import" | "restore", fileName: string, file: ImportFile) {
    const id = randomBytes(12).toString("hex");
    await db.batch([
      ["DELETE FROM roster_imports WHERE created_at < ?", [now() - IMPORT_SECONDS]],
      ["INSERT INTO roster_imports (id, officer, kind, file_name, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        [id, c.get("officer").username, kind, fileName.slice(0, 120), JSON.stringify(file), now()]],
    ]);
    return id;
  }

  async function loadImport(c: Context<AdminEnv>) {
    const r = await db.get<{ id: string; kind: string; file_name: string; payload: string }>(
      "SELECT * FROM roster_imports WHERE id = ? AND officer = ? AND created_at > ?", c.req.param("id") ?? "", c.get("officer").username, now() - IMPORT_SECONDS);
    return r && { id: r.id, kind: r.kind as "import" | "restore", fileName: r.file_name, file: JSON.parse(r.payload) as ImportFile };
  }

  const importForm = (errors: string[] = []) =>
    `${errorCard(errors)}<div class="card"><h2>Import a roster file</h2>
    <p>Upload the member export from the Knights of Columbus, or a roster CSV downloaded here. Members are matched by member number,
    and you'll see every change before anything is saved.</p>
    <form method="post" action="/admin/roster/import" enctype="multipart/form-data">
      <label for="file">CSV file</label><input id="file" name="file" type="file" accept=".csv,text/csv" required>
      <button type="submit">Preview changes</button></form>
    <p class="muted">A file changes only the columns it has, so recurring dues, guest markings and anything else the export leaves out stay as they are.
    Guests from other councils are never listed as missing from the file.
    Columns the roster doesn't keep, like addresses, phone numbers and email, are dropped and never stored.</p></div>`;

  admin.get("/roster/import", (c) => importersOnly(c) ?? page(c, "Import", importForm()));

  admin.post("/roster/import", async (c) => {
    const refused = importersOnly(c);
    if (refused) return refused;
    const f = await c.req.parseBody();
    const upload = f.file;
    if (!(upload instanceof File) || !upload.size) return page(c, "Import", importForm(["Choose a CSV file."]), 400);
    if (upload.size > MAX_FILE_BYTES) return page(c, "Import", importForm(["That file is too big for a roster."]), 400);
    const file = readImportFile(await upload.text());
    if (file.errors.length && !file.rows.length) return page(c, "Import", importForm(file.errors), 400);
    const id = await storeImport(c, "import", upload.name, file);
    return c.redirect(`/admin/roster/import/${id}`, 303);
  });

  function previewBody(id: string, kind: "import" | "restore", fileName: string, file: ImportFile, plan: ImportPlan): string {
    const memberRow = (x: { member: Member; name: string; changes: { field: string; before: string; after: string }[] }) =>
      `<tr><td>${esc(x.member.memberNumber)}</td><td><strong>${esc(x.name)}</strong>${changesList(x.changes)}</td></tr>`;
    const nothing = !plan.added.length && !plan.changed.length && !plan.missing.length;
    return `<div class="card"><h2>${kind === "restore" ? "Restore" : "Import"} ${esc(fileName)}</h2>
      <div class="stats"><div><strong>${plan.added.length}</strong><div class="muted">new</div></div>
        <div><strong>${plan.changed.length}</strong><div class="muted">changed</div></div>
        <div><strong>${plan.unchanged}</strong><div class="muted">no change</div></div>
        <div><strong>${plan.missing.length}</strong><div class="muted">not in the file</div></div></div>
      ${file.ignored.length ? `<p class="muted">Dropped columns the roster doesn't keep: ${esc(file.ignored.join(", "))}.</p>` : ""}
      ${plan.noDuesYear.length ? `<p class="muted">The file has no paid-through year for ${esc(plan.noDuesYear.join(", "))}, so ${plan.noDuesYear.length === 1 ? "he's" : "they're"} added as behind on dues. Record dues afterward if ${plan.noDuesYear.length === 1 ? "he's" : "they're"} paid.</p>` : ""}</div>
      ${plan.errors.length ? `<div class="card bad" role="alert"><strong>Fix these in the file, then upload it again. Nothing was saved.</strong><ul>${plan.errors.slice(0, 50).map((e) => `<li>${esc(e)}</li>`).join("")}</ul>${plan.errors.length > 50 ? `<p>And ${plan.errors.length - 50} more.</p>` : ""}</div>` : ""}
      ${plan.added.length ? `<div class="card"><h2>New members</h2><table>${plan.added.map((x) => `<tr><td>${esc(x.member.memberNumber)}</td><td><strong>${esc(x.name)}</strong></td><td>${x.member.degree}</td><td>Paid through ${x.member.duesPaidThrough}</td></tr>`).join("")}</table></div>` : ""}
      ${plan.changed.length ? `<div class="card"><h2>Changes</h2><table>${plan.changed.map(memberRow).join("")}</table></div>` : ""}
      ${plan.missing.length ? `<div class="card"><h2>On the roster but not in the file</h2><table>${plan.missing.map((m) => `<tr><td>${esc(m.memberNumber)}</td><td>${esc(displayName(m))}</td></tr>`).join("")}</table></div>` : ""}
      ${plan.errors.length ? "" : `<div class="card"><form method="post" action="/admin/roster/import/${id}/apply">
        ${plan.missing.length ? `<label><input type="checkbox" name="deactivate" value="1" style="width:auto"> Mark the ${plural(plan.missing.length, "member")} not in the file inactive, which voids ${plan.missing.length === 1 ? "his card" : "their cards"}</label>` : ""}
        ${nothing ? '<p>The roster already matches this file.</p>' : `<button type="submit">Apply</button>`}</form>
        <form method="post" action="/admin/roster/import/${id}/cancel"><button class="btn secondary">Cancel</button></form></div>`}`;
  }

  admin.get("/roster/import/:id{[0-9a-f]+}", async (c) => {
    const imp = await loadImport(c);
    if (!imp) return page(c, "Import", `<div class="card"><p>That preview has run out. <a href="/admin/roster">Back to the roster</a>.</p></div>`, 404);
    const refused = mayFinish(c, imp.kind);
    if (refused) return refused;
    const plan = planImport(await listMembers(db), imp.file);
    return page(c, imp.kind === "restore" ? "Restore" : "Import", previewBody(imp.id, imp.kind, imp.fileName, imp.file, plan));
  });

  admin.post("/roster/import/:id{[0-9a-f]+}/apply", async (c) => {
    const imp = await loadImport(c);
    if (!imp) return page(c, "Import", `<div class="card"><p>That preview has run out. <a href="/admin/roster">Back to the roster</a>.</p></div>`, 404);
    const refused = mayFinish(c, imp.kind);
    if (refused) return refused;
    const f = await c.req.parseBody();
    // Compared again now, so an edit made since the preview isn't undone for a member the file doesn't change.
    const current = await listMembers(db);
    const plan = planImport(current, imp.file);
    if (plan.errors.length) return c.redirect(`/admin/roster/import/${imp.id}`, 303);
    const inactive = f.deactivate === "1" ? plan.missing.map((m) => ({ ...m, active: false })) : [];
    const r = await save(c, [...plan.added, ...plan.changed].map((x) => x.member).concat(inactive), imp.kind, [["DELETE FROM roster_imports WHERE id = ?", [imp.id]]], current);
    const note = `${imp.kind === "restore" ? "Restored" : "Imported"}: ${plural(r.added, "new member")}, ${plural(r.updated, "change")}${inactive.length ? `, ${inactive.length} marked inactive` : ""}. ${plural(r.changed.length, "card")} updated.`;
    const o = c.get("officer");
    await logActivity(db, c, { kind: imp.kind === "restore" ? "roster-restore" : "roster-import", username: o.username, name: o.name || o.username, detail: `${imp.fileName}: ${note}` });
    return c.redirect(`/admin/roster?ok=${encodeURIComponent(note)}`, 303);
  });

  admin.post("/roster/import/:id{[0-9a-f]+}/cancel", async (c) => {
    // Only ever deletes this officer's own preview, an import or a restore.
    const o = c.get("officer");
    if (!o.canImport && !o.canBackups) return importersOnly(c)!;
    await db.run("DELETE FROM roster_imports WHERE id = ? AND officer = ?", c.req.param("id"), c.get("officer").username);
    return c.redirect("/admin/roster?ok=Nothing+was+changed.", 303);
  });

  // ---------- Backups (admins, and officers given Backups) ----------

  admin.get("/roster/backups", async (c) => {
    const refused = backupsOnly(c);
    if (refused) return refused;
    if (!backups) {
      return page(c, "Backups", `<div class="card"><h2>Nightly backups aren't set up yet</h2>
        <p>Create a private R2 bucket in the council's Cloudflare account, then set the <code>ROSTER_BACKUP_BUCKET</code> variable in the
        CathedralKnights repo to its name and run Deploy server. The server then saves the roster every night and keeps 90 days.</p>
        <p>Until then, <a href="/admin/roster.csv">Download CSV</a> saves a copy.</p></div>`);
    }
    const dates = [...new Set((await backups.list("roster/")).map((o) => keyDate(o.key)).filter((d): d is string => !!d))].sort().reverse();
    return page(
      c,
      "Backups",
      `${flash(c)}<div class="card"><p>The server saves the roster and the waiting list every night and keeps ${dates.length ? "them" : "each copy"} 90 days.
      Restoring shows you every change first, like an import.</p>
      <form method="post" action="/admin/roster/backups/now"><button class="btn secondary">Back up now</button></form></div>
      <div class="card"><table><tr><th>Date</th><th></th></tr>${dates
        .map((d) => `<tr><td>${esc(d)}</td><td class="actions"><a class="btn secondary" href="/admin/roster/backups/${d}/roster.csv">Roster</a>
          <a class="btn secondary" href="/admin/roster/backups/${d}/pending.csv">Waiting list</a>
          <form method="post" action="/admin/roster/backups/${d}/restore"><button class="btn secondary">Restore…</button></form></td></tr>`)
        .join("") || '<tr><td colspan="2">No backups yet. The first one is saved tonight.</td></tr>'}</table></div>`,
    );
  });

  admin.post("/roster/backups/now", async (c) => {
    const refused = backupsOnly(c);
    if (refused) return refused;
    if (!backups) return c.redirect("/admin/roster/backups", 303);
    const r = await runBackup(db, backups);
    const o = c.get("officer");
    await logActivity(db, c, { kind: "backup-now", username: o.username, name: o.name || o.username, detail: r.date });
    return c.redirect(`/admin/roster/backups?ok=${encodeURIComponent(`Saved ${r.date}: ${plural(r.members, "member")} and ${r.pending} waiting.`)}`, 303);
  });

  for (const file of ["roster", "pending"] as const) {
    admin.get(`/roster/backups/:date{[0-9-]+}/${file}.csv`, async (c) => {
      const refused = backupsOnly(c);
      if (refused) return refused;
      const date = c.req.param("date");
      if (!keyDate(rosterKey(date))) return c.notFound();
      const body = backups && (await backups.get(file === "roster" ? rosterKey(date) : pendingKey(date)));
      if (!body) return c.notFound();
      const o = c.get("officer");
      await logActivity(db, c, { kind: "backup-download", username: o.username, name: o.name || o.username, detail: `${file === "roster" ? "Roster" : "Waiting list"} from ${date}` });
      return c.body(spreadsheetSafeCsv(body), 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file}-${date}.csv"`, "cache-control": "no-store" });
    });
  }

  admin.post("/roster/backups/:date{[0-9-]+}/restore", async (c) => {
    const refused = backupsOnly(c);
    if (refused) return refused;
    const date = c.req.param("date");
    if (!keyDate(rosterKey(date))) return c.notFound();
    const body = backups && (await backups.get(rosterKey(date)));
    if (!body) return c.notFound();
    const id = await storeImport(c, "restore", `the ${date} backup`, readImportFile(body));
    return c.redirect(`/admin/roster/import/${id}`, 303);
  });

  // ---------- One member ----------

  async function memberPage(c: Context<AdminEnv>, m: Member, form: Partial<RosterRow> = memberToRow(m), errors: string[] = [], status: 200 | 400 = 200) {
    const o = c.get("officer");
    const history = await db.all<{ at: number; officer: string; officer_name: string; action: string; changes: string }>(
      "SELECT * FROM roster_changes WHERE member_number = ? ORDER BY at DESC, id DESC", m.memberNumber);
    const passes = await db.all<{ kind: string; updated_at: number; google_saved: number; devices: number; added: number | null }>(
      `SELECT p.kind, p.updated_at, p.google_saved, COUNT(r.device_id) AS devices, MIN(r.created_at) AS added
       FROM passes p LEFT JOIN pass_registrations r ON r.serial = p.serial WHERE p.member_number = ? GROUP BY p.serial ORDER BY p.kind DESC`, m.memberNumber);
    const signIns = await db.get<{ n: number; last: number | null }>("SELECT COUNT(*) AS n, MAX(created_at) AS last FROM sessions WHERE member_number = ?", m.memberNumber);
    const phones = await db.all<{ platform: string; n: number; last: number }>(
      "SELECT platform, COUNT(*) AS n, MAX(updated_at) AS last FROM app_devices WHERE member_number = ? GROUP BY platform ORDER BY platform DESC", m.memberNumber);
    const year = duesYearToRecord();
    const behind = !m.guest && !duesCurrent(m);
    const standing = m.guest
      ? `Guest from Council ${esc(m.councilNumber)}`
      : `Paid through <span${behind && m.active ? ' class="bad"' : ""}>${m.duesPaidThrough}</span>`;
    return page(
      c,
      cardName(m),
      `${flash(c)}${errorCard(errors)}
      <div class="card"><p><strong>Member ${esc(m.memberNumber)}</strong> · ${m.active ? "Active" : '<span class="bad">Inactive, card voided</span>'} · ${standing}${officerTitles(m).length ? ` · ${esc(officerTitles(m).join(", "))}` : ""}${assemblyOfficerTitles(m).length ? ` · ${esc(assemblyOfficerTitles(m).join(", "))}` : ""}</p>
        ${saidPaid(m) ? `<p>He tapped <strong>I just paid my dues</strong> in the app on ${esc(longDay(openDuesClaim(m)!.claimedAt))}, so his card is good until ${esc(longDay(openDuesClaim(m)!.until))}. Record his dues once the payment comes in, and his card keeps going.</p>` : ""}
        ${m.guest ? `<p class="muted">His card shows his own council and that he's a guest of Council ${esc(config.council.number)}. It stays valid until he's marked inactive.</p>` : ""}
        ${!m.guest && m.duesPaidThrough < year ? `<form method="post" action="/admin/roster/${esc(m.memberNumber)}/dues"><input type="hidden" name="year" value="${year}">
          <button>Record ${year} dues</button></form>` : ""}
        ${!m.active && !o.admin ? '<p class="muted">Ask an admin to reactivate him.</p>' : ""}</div>
      <div class="card"><h2>Details</h2>${formWithPreview(memberForm(form, { action: `/admin/roster/${esc(m.memberNumber)}`, isNew: false, button: "Save" }),
        cardPreview(memberFromRow({ ...memberToRow(m), ...form }).member ?? m), `/admin/roster/${esc(m.memberNumber)}/preview`)}
        <p class="muted">Member numbers can't be changed here. Saving updates his card in Apple and Google Wallet.</p></div>
      ${o.admin ? `<div class="card"><form method="post" action="/admin/roster/${esc(m.memberNumber)}/${m.active ? "inactive" : "active"}">
        <button class="btn secondary${m.active ? " danger" : ""}" ${askFirst(m.active ? `Mark ${displayName(m)} inactive? His card will show as void.` : `Reactivate ${displayName(m)}?`)}>${m.active ? "Mark inactive" : "Reactivate"}</button></form></div>` : ""}
      ${walletCard(m, passes, signIns, phones)}
      <div class="card"><h2>History</h2><table>${history
        .map((h) => `<tr><td>${esc(when(h.at))}</td><td>${esc(h.officer_name || h.officer)}</td><td>${esc(ACTIONS[h.action] ?? h.action)}${changesList(JSON.parse(h.changes))}</td></tr>`)
        .join("") || '<tr><td colspan="3">No changes recorded yet.</td></tr>'}</table></div>`,
      status,
    );
  }

  admin.get("/roster/:num{[0-9]+}", async (c) => {
    const m = await getMember(db, c.req.param("num"));
    return m ? memberPage(c, m) : c.notFound();
  });

  admin.post("/roster/:num{[0-9]+}", async (c) => {
    const prev = await getMember(db, c.req.param("num"));
    if (!prev) return c.notFound();
    const form = rowFromForm(await c.req.parseBody(), EDITABLE);
    const row = { ...memberToRow(prev), ...form };
    const { member, errors } = memberFromRow(row);
    if (!member) return memberPage(c, prev, row, errors, 400);
    const r = await save(c, [member], "edit");
    const note = r.updated ? `Saved.${r.changed.length ? " His card is updated." : ""}` : "Nothing changed.";
    return c.redirect(`/admin/roster/${prev.memberNumber}?ok=${encodeURIComponent(note)}`, 303);
  });

  /** The card as it would look with the form's values, for the preview beside the Details form. Saves nothing. */
  admin.post("/roster/:num{[0-9]+}/preview", async (c) => {
    const prev = await getMember(db, c.req.param("num"));
    if (!prev) return c.notFound();
    const { member } = memberFromRow({ ...memberToRow(prev), ...rowFromForm(await c.req.parseBody(), EDITABLE) });
    return member ? c.html(cardPreview(member)) : c.body(null, 422);
  });

  admin.post("/roster/:num{[0-9]+}/dues", async (c) => {
    const prev = await getMember(db, c.req.param("num"));
    if (!prev) return c.notFound();
    const year = Number((await c.req.parseBody()).year);
    if (!(Number.isInteger(year) && year >= 2000 && year <= 2100)) return memberPage(c, prev, undefined, ["That isn't a year."], 400);
    await save(c, [{ ...prev, duesPaidThrough: Math.max(prev.duesPaidThrough, year) }], "dues");
    return c.redirect(`/admin/roster/${prev.memberNumber}?ok=${encodeURIComponent(`Recorded ${year} dues for ${displayName(prev)}.`)}`, 303);
  });

  for (const state of ["inactive", "active"] as const) {
    admin.post(`/roster/:num{[0-9]+}/${state}`, async (c) => {
      const refused = adminOnly(c);
      if (refused) return refused;
      const prev = await getMember(db, c.req.param("num"));
      if (!prev) return c.notFound();
      await save(c, [{ ...prev, active: state === "active" }], state);
      return c.redirect(`/admin/roster/${prev.memberNumber}?ok=${encodeURIComponent(state === "active" ? "Reactivated." : "Marked inactive. His card shows as void.")}`, 303);
    });
  }
}

/** onclick that asks before a form is sent. */
const askFirst = (question: string) => `onclick="return confirm(${esc(JSON.stringify(question))})"`;
