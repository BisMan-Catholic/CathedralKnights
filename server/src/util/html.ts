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
<title>${esc(title)}</title>${head}
<style>
:root{--navy:#0b2a55;--red:#c84234;--gold:#e2b33c;--bg:#f6f6f8;--card:#fff;--text:#111;--muted:#5b6170}
@media (prefers-color-scheme:dark){:root{--bg:#0e1117;--card:#171b23;--text:#eef0f4;--muted:#9aa3b2}}
*{box-sizing:border-box}body{margin:0;font:17px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
header{background:var(--navy);color:#fff;padding:20px 20px 18px}header small{color:var(--gold);letter-spacing:.08em;text-transform:uppercase;font-weight:600;font-size:12px}
header h1{margin:4px 0 0;font-size:24px}main{max-width:640px;margin:0 auto;padding:20px}
.card{background:var(--card);border-radius:14px;padding:18px;margin:0 0 16px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
label{display:block;font-weight:600;font-size:14px;margin:12px 0 4px}input,textarea,select{width:100%;font:inherit;padding:11px 12px;border-radius:10px;border:1px solid #c9ccd4;background:var(--card);color:var(--text)}
button,.btn{display:inline-block;background:var(--navy);color:#fff;border:0;border-radius:12px;padding:13px 18px;font:600 17px/1 inherit;text-decoration:none;margin-top:16px;cursor:pointer}
.btn.secondary{background:transparent;color:var(--navy);border:1px solid var(--navy)}
.muted{color:var(--muted);font-size:14px}.ok{color:#1d7a3a}.bad{color:var(--red)}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:6px 4px;border-bottom:1px solid rgba(127,127,127,.2)}
.row{display:flex;gap:12px}.row>*{flex:1}
</style></head><body>${body}</body></html>`;
}
