import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import { type Member, cardValidUntil, displayName, duesCurrent, getMember } from "../roster.js";
import { isoWithOffset } from "../util/time.js";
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

export function passKindsFor(m: Member): PassKind[] {
  return m.degree === 4 && m.assemblyNumber ? ["council", "assembly"] : ["council"];
}

interface PassRow {
  serial: string;
  member_number: string;
  kind: PassKind;
  auth_token: string;
  updated_at: number;
}

/** Returns the stored pass row for this member + kind, creating it on first issue. */
export function ensurePassRow(db: DB, memberNumber: string, kind: PassKind): PassRow {
  const existing = db.prepare("SELECT * FROM passes WHERE member_number = ? AND kind = ?").get(memberNumber, kind) as
    | PassRow
    | undefined;
  if (existing) return existing;
  const row: PassRow = {
    serial: randomUUID(),
    member_number: memberNumber,
    kind,
    auth_token: randomBytes(24).toString("base64url"),
    updated_at: now(),
  };
  db.prepare("INSERT INTO passes (serial, member_number, kind, auth_token, updated_at) VALUES (?, ?, ?, ?, ?)").run(
    row.serial, row.member_number, row.kind, row.auth_token, row.updated_at);
  return row;
}

export function getPassRow(db: DB, serial: string): PassRow | undefined {
  return db.prepare("SELECT * FROM passes WHERE serial = ?").get(serial) as PassRow | undefined;
}

export function verificationUrl(serial: string): string {
  return `${config.publicUrl}/v/${serial}`;
}

/** Builds pass.json for a member. Pure apart from config, so it is easy to test. */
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
    organizationName: `Knights of Columbus Council ${council.number}`,
    description: d.description,
    logoText: "Knights of Columbus",
    backgroundColor: d.background,
    foregroundColor: d.foreground,
    labelColor: d.label,
    sharingProhibited: true,
    expirationDate: isoWithOffset(validUntil, council.timeZone),
    voided: !m.active,
    webServiceURL: `${config.publicUrl}/wallet`,
    authenticationToken: row.auth_token,
    generic: {
      primaryFields: [{ key: "member", label: "MEMBER", value: displayName(m) }],
      secondaryFields: [
        { key: "memberNumber", label: "MEMBER NO", value: m.memberNumber },
        {
          key: "unitNumber",
          label: d.numberLabel,
          value: kind === "assembly" ? m.assemblyNumber : m.councilNumber,
          textAlignment: "PKTextAlignmentRight",
        },
      ],
      auxiliaryFields: [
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
      backFields: [
        { key: "status", label: "Status", value: current ? "Member in good standing" : m.active ? "Dues not current" : "Not an active member" },
        { key: "degree", label: "Degree", value: ["", "First", "Second", "Third", "Fourth"][m.degree] ?? String(m.degree) },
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
  if (council.latitude !== undefined && council.longitude !== undefined) {
    pass.locations = [{ latitude: council.latitude, longitude: council.longitude, relevantText: `Welcome to ${council.parish}` }];
  }
  if (config.app.appStoreId) {
    pass.associatedStoreIdentifiers = [Number(config.app.appStoreId)];
  }
  return pass;
}

const ASSET_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "passes");

/** Loads pass images: assets/passes/<kind>/ overrides assets/passes/shared/. */
export function loadImages(kind: PassKind, root = ASSET_ROOT): Record<string, Uint8Array> {
  const images: Record<string, Uint8Array> = {};
  for (const dir of [join(root, "shared"), join(root, kind)]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (f.endsWith(".png")) images[f] = readFileSync(join(dir, f));
  }
  if (!images["icon.png"]) throw new Error(`Pass assets missing icon.png in ${root}/shared or ${root}/${kind}`);
  return images;
}

export function signerFromConfig(): Signer {
  const w = config.wallet;
  if (!w.signerCert || !w.signerKey || !w.wwdrCert) throw new Error("Wallet signing is not configured");
  return { certPem: w.signerCert, keyPem: w.signerKey, keyPassphrase: w.signerKeyPassphrase, wwdrPem: w.wwdrCert };
}

/** Builds a signed .pkpass for a stored pass serial. */
export function renderPass(db: DB, serial: string, signer = signerFromConfig()): { bytes: Uint8Array; updatedAt: number } | undefined {
  const row = getPassRow(db, serial);
  if (!row) return undefined;
  const m = getMember(db, row.member_number);
  if (!m) return undefined;
  const bytes = buildPkpass({ pass: buildPassJson(m, row.kind, row), images: loadImages(row.kind) }, signer);
  return { bytes, updatedAt: row.updated_at };
}
