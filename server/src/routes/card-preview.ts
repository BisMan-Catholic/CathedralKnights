import { type Member, duesCurrent } from "../roster.js";
import { buildPassJson, passKindsFor, type PassKind } from "../passes/membership.js";
import { esc, removeAll } from "../util/html.js";

type Field = { key: string; label: string; value: string; attributedValue?: string };

/**
 * A picture of a member's Wallet card, drawn from the same pass.json the server sends to Apple Wallet, so what an
 * officer sees beside the Details form is what the member gets. Google Wallet shows the same details in its own layout.
 */
export function cardPreview(m: Member): string {
  return `${passKindsFor(m).map((kind) => oneCard(m, kind)).join("")}
    <p class="muted" style="margin:8px 0 0;font-size:13px">A preview of his Apple Wallet card. Google Wallet shows the same details in its own layout.</p>`;
}

function oneCard(m: Member, kind: PassKind): string {
  const pass = buildPassJson(m, kind, { serial: "preview", auth_token: "preview" }) as {
    backgroundColor: string; foregroundColor: string; labelColor: string; logoText: string; voided: boolean; barcodes?: unknown[];
    generic: Record<"headerFields" | "primaryFields" | "secondaryFields" | "auxiliaryFields" | "backFields", Field[]>;
  };
  const g = pass.generic;
  const label = (f: Field) => `<div class="w-label" style="color:${pass.labelColor}">${esc(f.label)}</div>`;
  const row = (fields: Field[]) =>
    fields.length ? `<div class="w-row">${fields.map((f) => `<div>${label(f)}<div class="w-value">${esc(f.value)}</div></div>`).join("")}</div>` : "";
  const state = pass.voided ? "Void" : !duesCurrent(m) ? "Expired" : "";
  return `<figure class="wallet-preview" aria-label="${kind === "assembly" ? "Assembly" : "Council"} card preview">
    <div class="w-card" style="background:${pass.backgroundColor};color:${pass.foregroundColor}">
      <div class="w-top"><span class="w-logo">${esc(pass.logoText)}</span>
        ${g.headerFields.map((f) => `<div class="w-header">${label(f)}<div class="w-value">${esc(f.value)}</div></div>`).join("")}</div>
      <div class="w-main"><div class="w-primary">${g.primaryFields.map((f) => `${label(f)}<div class="w-name">${esc(f.value)}</div>`).join("")}</div>
        <img class="w-emblem" src="/wallet/google/${kind}/logo.png" alt="" width="64" height="64"></div>
      ${row(g.secondaryFields)}${row(g.auxiliaryFields)}
      ${pass.barcodes ? '<div class="w-qr" aria-hidden="true"></div>' : ""}
      ${state ? `<div class="w-state">${state}</div>` : ""}
    </div>
    <details class="w-back"><summary>Back of the card</summary><dl>${g.backFields
      .map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(f.attributedValue ? removeAll(f.attributedValue, /<[^>]+>/g) : f.value)}</dd>`)
      .join("")}</dl></details>
  </figure>`;
}

export const CARD_PREVIEW_CSS = `.split{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:28px;align-items:start}
.split>aside{position:sticky;top:16px}@media (max-width:920px){.split{grid-template-columns:1fr}.split>aside{position:static}}
.wallet-preview{margin:0 0 16px}.w-card{position:relative;border-radius:14px;padding:12px 14px 16px;box-shadow:0 6px 18px rgba(0,0,0,.28);font-family:-apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;overflow:hidden}
.w-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;min-height:28px}.w-logo{font-weight:600;font-size:15px}
.w-header{text-align:right}.w-label{font-size:10px;font-weight:600;letter-spacing:.04em;text-transform:uppercase}.w-value{font-size:15px}
.w-main{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:14px 0 10px}.w-name{font-size:21px;line-height:1.2}.w-emblem{border-radius:8px;flex:none}
.w-row{display:flex;justify-content:space-between;gap:12px;margin-top:10px}.w-row>div:last-child:not(:first-child){text-align:right}
.w-qr{width:96px;height:96px;margin:16px auto 0;border-radius:6px;background:#fff repeating-conic-gradient(#111 0 25%,#fff 0 50%) 0 0/16px 16px;border:6px solid #fff}
.w-state{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%) rotate(-12deg);font-size:28px;font-weight:800;color:#c84234;border:3px solid #c84234;border-radius:8px;padding:2px 12px;background:rgba(255,255,255,.85)}
.w-back{margin-top:8px;font-size:14px}.w-back summary{cursor:pointer;color:var(--link);font-weight:600}.w-back dl{margin:8px 0 0}.w-back dt{font-weight:600;font-size:13px;margin-top:8px}.w-back dd{margin:0;white-space:pre-line;color:var(--muted);overflow-wrap:anywhere}`;
