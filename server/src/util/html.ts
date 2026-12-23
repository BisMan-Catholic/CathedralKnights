import { ICON_TAGS } from "../routes/icons.js";

export const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Minimal, accessible page shell shared by the web fallbacks and the officer dashboard. */
export function page(title: string, body: string, head = ""): string {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>${ICON_TAGS}${head}
<style>
:root{color-scheme:light dark;--navy:#0b2a55;--red:#c84234;--gold:#e2b33c;--bg:#f6f6f8;--card:#fff;--text:#111;--muted:#5b6170;--link:#0b2a55;--accent:#0b2a55;--button:#0b2a55;--ok:#1d7a3a}
@media (prefers-color-scheme:dark){:root{--bg:#0e1117;--card:#171b23;--text:#eef0f4;--muted:#9aa3b2;--link:#8db6ff;--accent:#e2b33c;--button:#24508f;--red:#ef6b5e;--ok:#5cc97a}}
*{box-sizing:border-box}body{margin:0;font:17px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
header{background:var(--navy);color:#fff;padding:20px 20px 18px}header small{color:var(--gold);letter-spacing:.08em;text-transform:uppercase;font-weight:600;font-size:12px}
header h1{margin:4px 0 0;font-size:24px}header.bar{display:flex;align-items:center;justify-content:space-between;gap:12px}
header .signout{margin:0;background:transparent;color:#fff;border:1px solid rgba(255,255,255,.7);padding:9px 14px;font-size:15px}
header .brand{display:flex;align-items:center;gap:12px}header .logo{height:48px;width:auto;flex:none}
header .who{display:flex;align-items:center;gap:12px;font-size:15px}
.tabs{display:flex;gap:4px;max-width:640px;margin:0 auto;padding:12px 20px 0}.tabs a{padding:8px 12px;border-radius:10px;color:var(--navy);text-decoration:none;font-weight:600;font-size:15px}
.tabs a[aria-current]{background:var(--navy);color:#fff}@media (prefers-color-scheme:dark){.tabs a{color:var(--gold)}.tabs a[aria-current]{color:#fff}}
.actions form{display:inline}.actions .btn{margin:2px 0;padding:6px 10px;font-size:14px}.btn.danger{color:var(--red);border-color:var(--red)}main{max-width:640px;margin:0 auto;padding:20px}
.card{background:var(--card);border-radius:14px;padding:18px;margin:0 0 16px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
label{display:block;font-weight:600;font-size:14px;margin:12px 0 4px}input,textarea,select{width:100%;font:inherit;padding:11px 12px;border-radius:10px;border:1px solid #c9ccd4;background:var(--card);color:var(--text)}select{-webkit-appearance:none;appearance:none;padding-right:34px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='%238a909c' stroke-width='2'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 12px center}input[type=checkbox]{width:auto;margin:0}input[type=datetime-local],input[type=date],input[type=time]{display:block;min-width:0;max-width:100%;-webkit-appearance:none;appearance:none;min-height:46px}.row>*{min-width:0}label.check{display:flex;align-items:center;gap:8px;margin-top:38px;font-weight:600}fieldset.offices{border:1px solid #c9ccd4;border-radius:10px;padding:6px 14px 12px;margin:12px 0 0}fieldset.offices legend{font-weight:600;font-size:14px;padding:0 4px}.office-boxes{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:2px 14px}.office-boxes label.check{margin:6px 0;font-weight:400}
button,.btn{display:inline-block;background:var(--button);color:#fff;border:0;border-radius:12px;padding:13px 18px;font:600 17px/1 inherit;text-decoration:none;margin-top:16px;cursor:pointer}
.btn.secondary{background:transparent;color:var(--accent);border:1px solid var(--accent)}.btn.secondary.danger{color:var(--red);border-color:var(--red)}
.muted{color:var(--muted);font-size:14px}.ok{color:var(--ok)}.bad{color:var(--red)}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:6px 4px;border-bottom:1px solid rgba(127,127,127,.2)}
.row{display:flex;gap:12px}.row>*{flex:1}
.stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px}.stats strong{font-size:22px}
.chart td{border:0;padding:3px 4px}.chart td:first-child{width:38%}.chart td:last-child{width:3.5em;text-align:right;font-variant-numeric:tabular-nums}
.chart .fill{height:12px;border-radius:6px;background:var(--navy);min-width:2px}@media (prefers-color-scheme:dark){.chart .fill{background:var(--gold)}}
:where(a,a:visited){color:var(--link)}td a{font-weight:600;text-decoration:none}td a:hover,td a:focus-visible{text-decoration:underline}a.btn,a.btn:visited{color:#fff}a.btn.secondary,a.btn.secondary:visited{color:var(--accent)}
.badge{display:inline-block;font-size:12px;font-weight:600;padding:1px 7px;border-radius:9px;border:1px solid var(--accent);color:var(--accent);margin-left:6px;vertical-align:1px}.badge.warn{border-color:var(--red);color:var(--red)}fieldset.view-only{border:0;padding:0;margin:0;min-width:0}fieldset.view-only button,fieldset.view-only [type=submit]{display:none}.scroll{overflow-x:auto}.roster td,.roster th{white-space:nowrap}.roster tr[hidden]{display:none}.roster button.sort{background:none;color:inherit;border:0;padding:0;margin:0;font:inherit;font-weight:700;border-radius:0;cursor:pointer}.roster .filters th{padding:2px 4px 8px;font-weight:400}.roster .filters input,.roster .filters select{padding:5px 7px;font-size:13px;border-radius:7px;min-width:5.5em}.roster .filters select{padding-right:24px;background-position:right 8px center}
#roster-filters label{font-size:13px;margin:0 0 4px}
#roster-filters input,#roster-filters select{font-size:14px;padding:6px 8px;border-radius:7px}
#roster-filters select{padding-right:26px;background-position:right 8px center}
#roster-filters .btn{font-size:13px;padding:7px 10px;margin:0;border-radius:8px}
#roster-filters .toolbar{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 10px;margin-bottom:8px}
#roster-filters .toolbar>*{flex:0 0 auto}#roster-filters .toolbar .search{flex:1 1 260px;max-width:420px}#roster-filters .toolbar .show{flex:0 1 240px}
#roster-filters .toolbar .btn{white-space:nowrap}
#roster-filters .toolbar>label.size{display:flex;align-items:center;gap:8px;white-space:nowrap;margin:0 0 0 auto}
#roster-filters .toolbar>label.size select{width:auto;min-width:65px}
.roster-pagination .btn{font-size:13px;padding:7px 10px;margin:0;border-radius:8px}

main.wide,.tabs.wide{max-width:1200px}main.wide input,main.wide textarea,main.wide select{max-width:640px}h3{font-size:16px;margin:18px 0 6px}
main.full,.tabs.full{max-width:none}
[hidden]{display:none!important}
.top{position:sticky;top:0;z-index:20;background:var(--bg);box-shadow:0 1px 0 rgba(127,127,127,.18)}.top .tabs{padding-bottom:10px}html:has(.top){scroll-padding-top:150px}
main.grid.masonry{grid-auto-rows:1px;row-gap:0}
.arrange-bar p{margin:0 0 4px}.arrange-bar .btn{margin:6px 6px 0 0;padding:8px 12px;font-size:15px}.arrange-bar .idle .btn{margin:0}.arrange-bar .note{margin-left:6px;font-size:14px}
.arrange-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 12px;padding-bottom:10px;border-bottom:1px solid rgba(127,127,127,.25);font-size:14px}.arrange-tools button{margin:0;padding:6px 10px;font-size:14px;border-radius:8px;background:transparent;color:var(--accent);border:1px solid var(--accent)}.arrange-tools label{display:flex;align-items:center;gap:6px;margin:0;font-size:14px}.arrange-tools select{width:auto;padding:5px 30px 5px 8px;font-size:14px}.arrange-tools .grip{font-size:18px;color:var(--muted);cursor:grab}
main.arranging .card.report{outline:2px dashed rgba(127,127,127,.4);outline-offset:-2px;cursor:grab}main.arranging .card.report.off{opacity:.5}main.arranging .card.report.dragging{opacity:.25}
.officers td{vertical-align:top}.officers td:first-child{width:100%}.officers td:not(:first-child){text-align:right;white-space:nowrap}.officers td[colspan]{white-space:normal}.officers .actions form{display:block}.officers .actions .btn{margin:0 0 6px}
main.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));gap:16px;align-items:start}main.grid>.card{margin:0;min-width:0}main.grid>:not(.card),main.grid>.card.ok,main.grid>.card.span,main.grid>.read-only-note{grid-column:1/-1}main.grid>.card{overflow-x:auto}
@media (max-width:700px){
header{padding:14px 14px 12px}header.bar{flex-wrap:wrap}header h1{font-size:20px}header .logo{height:38px}header .who{font-size:14px;gap:8px}header .signout{padding:7px 11px;font-size:14px}
.tabs{flex-wrap:wrap;padding:8px 12px 0}.top .tabs{padding-bottom:8px}.tabs a{padding:7px 10px;font-size:14px}
main{padding:12px}.card{padding:14px;border-radius:12px;margin-bottom:12px}main.grid{gap:12px}
.row{flex-direction:column;gap:0}#roster-filters .toolbar .search,#roster-filters .toolbar .show{flex:1 1 100%;max-width:none}#roster-filters .toolbar>label.size{margin-left:0}
label.check{margin-top:16px}
main table:not(.roster){display:block;overflow-x:auto}td,th{padding:6px}
.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.chart td:first-child{width:45%}
button,.btn{padding:11px 15px;font-size:16px}
input,textarea,select,#roster-filters input,#roster-filters select,.roster .filters input,.roster .filters select{font-size:16px}
.roster tbody td:nth-child(2),.roster thead th:nth-child(2){position:sticky;left:0;background:var(--card);z-index:1}
}
</style></head><body>${body}</body></html>`;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "'",
  lsquo: "'",
  ldquo: '"',
  rdquo: '"',
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  bull: "•",
  middot: "·",
  deg: "°",
};

/** Decodes HTML entities once (named, decimal and hex). Unknown names are left as written. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

/**
 * Some feeds (eCatholic's news RSS) escape their HTML twice, so after XML parsing the markup is
 * still `&lt;div&gt;…`. Decode until real tags appear, at most a few times.
 */
export function unescapeHtml(raw: string): string {
  let html = raw;
  for (let i = 0; i < 3 && /&lt;\s*\/?[a-z!]/i.test(html) && !/<\s*\/?[a-z!]/i.test(html); i++) {
    html = decodeEntities(html);
  }
  return html;
}

/**
 * Takes out every match of a pattern, again and again until none is left, so a tag split around another one
 * (`<scr<b></b>ipt>`) can't be put back together by taking out the inner one.
 */
export function removeAll(s: string, pattern: RegExp): string {
  let before: string;
  do {
    before = s;
    s = s.replace(pattern, "");
  } while (s !== before);
  return s;
}

/**
 * Turns an HTML fragment into readable plain text: block breaks become newlines, tags go, entities
 * are decoded. Anchors become markdown links (`[label](url)`) so the app can make them tappable.
 */
export function htmlToText(html: string): string {
  // Scripts and styles go with what's in them; one that's never closed takes the rest of the fragment with it.
  const withoutScripts = removeAll(html, /<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi);
  const marked = withoutScripts
    // Keep the link target: eCatholic event descriptions put signup links in <a href="…">text</a>.
    .replace(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const label = decodeEntities(removeAll(inner, /<[^>]*>/g)).replace(/\s+/g, " ").trim();
      const url = decodeEntities(href).trim();
      if (!url) return label;
      if (!label || label === url) return url;
      // Escape brackets in the label so markdown stays well-formed.
      return `[${label.replace(/[[\]]/g, "")}](${url})`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d|blockquote|tr)>/gi, "\n");
  return decodeEntities(removeAll(marked, /<[^>]*>/g))
    .replace(/[ \t\r\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
