import { randomBytes, randomUUID } from "node:crypto";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import { type Member, assemblyOfficerTitles, cardName, cardValidUntil, duesCurrent, getMember, officerTitles, openDuesClaim, paidValidUntil } from "../roster.js";
import { isoWithOffset } from "../util/time.js";
import { PASS_ASSETS } from "./assets.generated.js";
import { buildPkpass, type Signer } from "./pkpass.js";

export type PassKind = "council" | "assembly";

/**
 * Card designs, matched to the official Knights of Columbus cards:
 *  - council  : white/silver card, red labels, Council No.   (every member, 1st–4th degree)
 *  - assembly : lavender card, red labels, Assembly No.     (4th degree / Patriotic Degree only)
 * Emblem artwork lives in assets/passes/<kind>/ (thumbnail.png etc.) and must be the
 * official artwork, used under the Order's emblem guidelines.
 */
export const DESIGNS: Record<PassKind, { background: string; foreground: string; label: string; numberLabel: string; description: string }> = {
  council: {
    background: "rgb(244, 244, 246)",
    foreground: "rgb(0, 0, 0)",
    label: "rgb(200, 66, 52)",
    numberLabel: "COUNCIL NO",
    description: "Knights of Columbus membership card",
  },
  assembly: {
    background: "rgb(190, 192, 216)",
    foreground: "rgb(0, 0, 0)",
    label: "rgb(200, 66, 52)",
    numberLabel: "ASSEMBLY NO",
    description: "Knights of Columbus Fourth Degree membership card",
  },
};

/** A Fourth Degree Knight with an assembly number also gets the Assembly card, guests from other councils included. */
export function passKindsFor(m: Member): PassKind[] {
  return m.degree === 4 && m.assemblyNumber ? ["council", "assembly"] : ["council"];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2023-09-24" → "September 24, 2023". */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** The year the member joined the Order (his First Degree), or "" when the roster doesn't say. */
export function memberSinceYear(m: Member): string {
  return m.firstDegreeDate.slice(0, 4);
}

/**
 * Membership codes from the KofC extract, named as the council's roster export names them. The
 * export shows D members as Associate, and leaves the class blank for R (regular), so an R member
 * gets no class line. A code not listed here is shown as it is.
 */
const MEMBER_TYPES: Record<string, string> = { A: "Associate", D: "Associate", I: "Insurance" };
const MEMBER_CLASSES: Record<string, string> = { H: "Honorary", L: "Honorary Life" };
export const memberTypeName = (code: string) => MEMBER_TYPES[code] ?? code;
export const memberClassName = (code: string) => MEMBER_CLASSES[code] ?? code;

function years(n: number): string {
  return n < 1 ? "Less than 1 year" : n === 1 ? "1 year" : `${n} years`;
}

export function money(balance: number): string {
  const amount = `$${Math.abs(balance).toFixed(2)}`;
  return balance > 0 ? `${amount} owed` : balance < 0 ? `${amount} credit` : "$0.00";
}

/**
 * The roster details on the back of both cards (Apple and Google), in order. A detail the roster
 * leaves blank is left off; assembly service is shown only for Sir Knights.
 */
export function rosterDetails(m: Member): { key: string; label: string; value: string }[] {
  const out: { key: string; label: string; value: string }[] = [];
  if (m.memberType) out.push({ key: "memberType", label: "Member type", value: MEMBER_TYPES[m.memberType] ?? m.memberType });
  if (m.memberClass && m.memberClass !== "R") out.push({ key: "memberClass", label: "Member class", value: MEMBER_CLASSES[m.memberClass] ?? m.memberClass });
  if (m.firstDegreeDate) out.push({ key: "firstDegree", label: "First Degree", value: longDate(m.firstDegreeDate) });
  if (m.fourthDegreeDate) out.push({ key: "fourthDegree", label: "Fourth Degree", value: longDate(m.fourthDegreeDate) });
  if (m.yearsOfServiceCouncil !== null) out.push({ key: "councilService", label: "Council service", value: years(m.yearsOfServiceCouncil) });
  if (m.degree === 4 && m.yearsOfServiceAssembly !== null) out.push({ key: "assemblyService", label: "Assembly service", value: years(m.yearsOfServiceAssembly) });
  if (m.duesAssessmentBalance !== null) out.push({ key: "balance", label: "Dues and assessments balance", value: money(m.duesAssessmentBalance) });
  return out;
}

interface PassRow {
  serial: string;
  member_number: string;
  kind: PassKind;
  auth_token: string;
  updated_at: number;
}

/** Returns the stored pass row for this member + kind, creating it on first issue. */
export async function ensurePassRow(db: DB, memberNumber: string, kind: PassKind): Promise<PassRow> {
  const existing = await db.get<PassRow>("SELECT * FROM passes WHERE member_number = ? AND kind = ?", memberNumber, kind);
  if (existing) return existing;
  const row: PassRow = {
    serial: randomUUID(),
    member_number: memberNumber,
    kind,
    auth_token: randomBytes(24).toString("base64url"),
    updated_at: now(),
  };
  await db.run("INSERT INTO passes (serial, member_number, kind, auth_token, updated_at) VALUES (?, ?, ?, ?, ?)",
    row.serial, row.member_number, row.kind, row.auth_token, row.updated_at);
  return row;
}

export function getPassRow(db: DB, serial: string): Promise<PassRow | undefined> {
  return db.get<PassRow>("SELECT * FROM passes WHERE serial = ?", serial);
}

export function verificationUrl(serial: string): string {
  return `${config.publicUrl}/v/${serial}`;
}

/**
 * Each card's own offices: council offices on the Council card, Fourth Degree assembly offices on the Assembly card.
 */
export function cardOffices(m: Member, kind: PassKind): string[] {
  return kind === "assembly" ? assemblyOfficerTitles(m) : officerTitles(m);
}

/** The office shown above his name: a council office on the Council card, an assembly office on the Assembly card. */
export function officeOnCard(m: Member, kind: PassKind): string | undefined {
  const titles = cardOffices(m, kind);
  if (!titles.length) return undefined;
  // Above his name there's room for a short line: every office when they fit, otherwise his highest.
  const all = titles.join(" · ");
  return all.length <= OFFICE_LINE_CHARACTERS ? all : titles[0];
}

/** How long the line of offices above his name can be before only his highest office shows there. */
export const OFFICE_LINE_CHARACTERS = 28;

/** The back of each card lists every office he holds there: council offices on the Council card, assembly offices on the Assembly card. */
export function officesOnBack(m: Member, kind: PassKind): { label: string; value: string } | undefined {
  const titles = cardOffices(m, kind);
  const body = kind === "assembly" ? "Assembly" : "Council";
  return titles.length ? { label: `${body} ${titles.length > 1 ? "offices" : "office"}`, value: titles.join(", ") } : undefined;
}

/** The Status line on the card (Apple and Google). A guest's card goes only by whether he's active. */

export function cardStatus(m: Member, current: boolean): string {
  if (m.guest) return m.active ? "Active" : "Not active";
  if (!m.active) return "Not an active member";
  if (current && duesBeingRecorded(m)) return "Dues payment being recorded";
  return current ? "Member in good standing" : "Dues not current";
}

/** His card is good only because he tapped "I just paid my dues" in the app, and the payment isn't recorded yet. */
export function duesBeingRecorded(m: Member, at = new Date()): boolean {
  return !m.guest && !!openDuesClaim(m) && at.getTime() > paidValidUntil(m).getTime();
}

/**
 * Builds pass.json for a member. Pure apart from config, so it is easy to test.
 * A guest from another council gets a plain card: his name, member number, his own council's number
 * (or his assembly's, on the Assembly card) and his status, with nothing about this council's dues, and no expiry (an officer marks him inactive to void it).
 */
export function buildPassJson(m: Member, kind: PassKind, row: Pick<PassRow, "serial" | "auth_token">): Record<string, unknown> {
  const d = DESIGNS[kind];
  const validUntil = cardValidUntil(m);
  const current = duesCurrent(m);
  const council = config.council;
  const pass: Record<string, unknown> = {
    formatVersion: 1,
    passTypeIdentifier: config.wallet.passTypeIdentifier ?? "pass.example.placeholder",
    teamIdentifier: config.wallet.teamIdentifier ?? "TEAMID0000",
    serialNumber: row.serial,
    organizationName: `Knights of Columbus Council ${m.guest ? m.councilNumber : council.number}`,
    description: d.description,
    logoText: "Knights of Columbus",
    backgroundColor: d.background,
    foregroundColor: d.foreground,
    labelColor: d.label,
    sharingProhibited: true,
    ...(m.guest ? {} : { expirationDate: isoWithOffset(validUntil, council.timeZone) }),
    voided: !m.active,
    webServiceURL: `${config.publicUrl}/wallet`,
    authenticationToken: row.auth_token,
    generic: {
      // Up top, beside the logo, so it shows whether or not the card has a QR code.
      headerFields: !m.guest && memberSinceYear(m) ? [{ key: "memberSince", label: "MEMBER SINCE", value: memberSinceYear(m), textAlignment: "PKTextAlignmentRight" }] : [],
      // An officer's office takes the place of MEMBER above his name, like GRAND KNIGHT on the Council card or
      // FAITHFUL NAVIGATOR on the Assembly card.
      primaryFields: [{ key: "member", label: officeOnCard(m, kind)?.toUpperCase() ?? "MEMBER", value: cardName(m) }],
      secondaryFields: [
        { key: "memberNumber", label: "MEMBER NO", value: m.memberNumber },
        {
          key: "unitNumber",
          label: d.numberLabel,
          value: kind === "assembly" ? m.assemblyNumber : m.councilNumber,
          textAlignment: "PKTextAlignmentRight",
        },
      ],
      auxiliaryFields: m.guest
        ? [{ key: "status", label: "STATUS", value: cardStatus(m, current) }]
        : [
            {
              key: "duesPaidTo",
              label: "DUES PAID TO",
              value: `December 31, ${m.duesPaidThrough}`,
              changeMessage: "Dues paid to %@ — thank you, Brother!",
            },
            {
              key: "supremeKnight",
              label: "SUPREME KNIGHT",
              value: council.supremeKnight,
              textAlignment: "PKTextAlignmentRight",
            },
          ],
      backFields: m.guest
        ? [{ key: "verify", label: "Verify this card", value: verificationUrl(row.serial) }]
        : [
            { key: "status", label: "Status", value: cardStatus(m, current) },
            ...(officesOnBack(m, kind) ? [{ key: "office", ...officesOnBack(m, kind)! }] : []),
            { key: "degree", label: "Degree", value: ["", "First", "Second", "Third", "Fourth"][m.degree] ?? String(m.degree) },
            ...rosterDetails(m),
            { key: "council", label: "Council", value: `${council.name} · Council ${m.councilNumber}\n${council.parish}\n${council.address}` },
            ...(kind === "assembly" ? [{ key: "assembly", label: "Assembly", value: `Assembly ${m.assemblyNumber}` }] : []),
            { key: "dues", label: "Pay dues", value: config.links.dues, attributedValue: `<a href="${config.links.dues}">Pay dues online</a>` },
            { key: "website", label: "Website", value: council.website, attributedValue: `<a href="${council.website}">${council.website.replace(/^https?:\/\//, "")}</a>` },
            { key: "verify", label: "Verify this card", value: verificationUrl(row.serial) },
          ],
    },
  };
  if (config.wallet.includeVerificationBarcode) {
    pass.barcodes = [{ format: "PKBarcodeFormatQR", message: verificationUrl(row.serial), messageEncoding: "iso-8859-1", altText: `Member ${m.memberNumber}` }];
  }
  if (!m.guest && council.latitude !== undefined && council.longitude !== undefined) {
    pass.locations = [{ latitude: council.latitude, longitude: council.longitude, relevantText: `Welcome to ${council.parish}` }];
  }
  if (config.app.appStoreId) {
    pass.associatedStoreIdentifiers = [Number(config.app.appStoreId)];
  }
  return pass;
}

/** Pass images: assets/passes/<kind>/ overrides assets/passes/shared/ (bundled by `npm run assets`). */
export function loadImages(kind: PassKind, assets = PASS_ASSETS): Record<string, Uint8Array> {
  const images: Record<string, Uint8Array> = {};
  for (const set of [assets.shared ?? {}, assets[kind] ?? {}]) {
    for (const [name, b64] of Object.entries(set)) images[name] = Uint8Array.from(Buffer.from(b64, "base64"));
  }
  if (!images["icon.png"]) throw new Error(`Pass assets missing icon.png for ${kind}`);
  return images;
}

export function signerFromConfig(): Signer {
  const w = config.wallet;
  if (!w.signerCert || !w.signerKey || !w.wwdrCert) throw new Error("Wallet signing is not configured");
  return { certPem: w.signerCert, keyPem: w.signerKey, keyPassphrase: w.signerKeyPassphrase, wwdrPem: w.wwdrCert };
}

/** Builds a signed .pkpass for a stored pass serial. */
export async function renderPass(db: DB, serial: string, signer = signerFromConfig()): Promise<{ bytes: Uint8Array; updatedAt: number } | undefined> {
  const row = await getPassRow(db, serial);
  if (!row) return undefined;
  const m = await getMember(db, row.member_number);
  if (!m) return undefined;
  const bytes = buildPkpass({ pass: buildPassJson(m, row.kind, row), images: loadImages(row.kind) }, signer);
  return { bytes, updatedAt: row.updated_at };
}
