import { config } from "../config.js";
import type { DB } from "../db.js";
import { type Member, cardValidUntil, displayName, duesCurrent, getMember } from "../roster.js";
import { defaultFetch, googleAccessToken, parseServiceAccount, signJwt, type FetchFn, type ServiceAccount } from "../util/google-auth.js";
import { isoWithOffset } from "../util/time.js";
import { DESIGNS, ensurePassRow, type PassKind, verificationUrl } from "./membership.js";

/**
 * Google Wallet cards for Android: the same Council and Assembly cards as Apple Wallet, as
 * Google Wallet "generic" passes (https://developers.google.com/wallet/generic).
 *  - The app (or /card on an Android phone) gets an "Add to Google Wallet" link: a JWT signed by
 *    the service account that carries the whole card, so nothing is created until the member saves it.
 *  - When the roster changes a card, the server updates the saved card through the Wallet API.
 * Each card's ID is <issuer ID>.<pass serial>, so it is the same card as the Apple one in the passes table.
 */

const SCOPE = "https://www.googleapis.com/auth/wallet_object.issuer";
const API = "https://walletobjects.googleapis.com/walletobjects/v1";
const SAVE_URL = "https://pay.google.com/gp/v/save/";

/** Card backgrounds, matched to the Apple cards (Google picks the text colour to suit). */
const BACKGROUND: Record<PassKind, string> = { council: "#f4f4f6", assembly: "#bec0d8" };

function serviceAccount(): ServiceAccount | undefined {
  return parseServiceAccount(config.googleWallet.serviceAccount);
}

export function googleWalletConfigured(): boolean {
  return Boolean(config.googleWallet.issuerId && serviceAccount());
}

const text = (value: string) => ({ defaultValue: { language: "en-US", value } });

/** One class for every card: the council's name and the rule that a card stays with one member. */
export function googleClassId(): string {
  return `${config.googleWallet.issuerId}.council_${config.council.number}_membership`;
}

export function googleObjectId(serial: string): string {
  return `${config.googleWallet.issuerId}.${serial}`;
}

export function buildGoogleClass(): Record<string, unknown> {
  return {
    id: googleClassId(),
    issuerName: `Knights of Columbus Council ${config.council.number}`,
    multipleDevicesAndHoldersAllowedStatus: "ONE_USER_ALL_DEVICES",
  };
}

/** The card as a Google Wallet generic object. Rows 2 and 3 on the front come from the row2/row3 text modules. */
export function buildGoogleObject(m: Member, kind: PassKind, serial: string): Record<string, unknown> {
  const d = DESIGNS[kind];
  const council = config.council;
  const current = duesCurrent(m);
  const verify = verificationUrl(serial);
  const obj: Record<string, unknown> = {
    id: googleObjectId(serial),
    classId: googleClassId(),
    state: m.active ? "ACTIVE" : "INACTIVE",
    cardTitle: text("Knights of Columbus"),
    subheader: text(kind === "assembly" ? "Sir Knight" : "Member"),
    header: text(displayName(m)),
    hexBackgroundColor: BACKGROUND[kind],
    logo: {
      sourceUri: { uri: `${config.publicUrl}/wallet/google/${kind}/logo.png` },
      contentDescription: text(kind === "assembly" ? "Fourth Degree emblem" : "Knights of Columbus emblem"),
    },
    textModulesData: [
      { id: "row2left", header: "MEMBER NO", body: m.memberNumber },
      { id: "row2right", header: d.numberLabel, body: kind === "assembly" ? m.assemblyNumber : m.councilNumber },
      { id: "row3left", header: "DUES PAID TO", body: `December 31, ${m.duesPaidThrough}` },
      { id: "row3right", header: "SUPREME KNIGHT", body: council.supremeKnight },
      { id: "status", header: "Status", body: current ? "Member in good standing" : m.active ? "Dues not current" : "Not an active member" },
      { id: "degree", header: "Degree", body: ["", "First", "Second", "Third", "Fourth"][m.degree] ?? String(m.degree) },
      { id: "council", header: "Council", body: `${council.name} · Council ${m.councilNumber}\n${council.parish}\n${council.address}` },
      ...(kind === "assembly" ? [{ id: "assembly", header: "Assembly", body: `Assembly ${m.assemblyNumber}` }] : []),
    ],
    linksModuleData: {
      uris: [
        { id: "dues", uri: config.links.dues, description: "Pay dues online" },
        { id: "website", uri: council.website, description: council.website.replace(/^https?:\/\//, "") },
        { id: "verify", uri: verify, description: "Verify this card" },
      ],
    },
    validTimeInterval: { end: { date: isoWithOffset(cardValidUntil(m), council.timeZone) } },
    passConstraints: { screenshotEligibility: "INELIGIBLE" },
  };
  if (config.wallet.includeVerificationBarcode) {
    obj.barcode = { type: "QR_CODE", value: verify, alternateText: `Member ${m.memberNumber}` };
  }
  return obj;
}

/**
 * An "Add to Google Wallet" link for these cards. Marks them as saved, so later roster changes
 * are sent to Google (a card the member never saves just gets a 404 there, and is unmarked).
 */
export async function googleSaveUrl(db: DB, m: Member, kinds: PassKind[]): Promise<string> {
  const sa = serviceAccount();
  if (!sa || !config.googleWallet.issuerId) throw new Error("Google Wallet is not configured");
  const objects: Record<string, unknown>[] = [];
  for (const kind of kinds) {
    const row = await ensurePassRow(db, m.memberNumber, kind);
    objects.push(buildGoogleObject(m, kind, row.serial));
    await db.run("UPDATE passes SET google_saved = 1 WHERE serial = ?", row.serial);
  }
  const jwt = await signJwt(sa, {
    iss: sa.clientEmail,
    aud: "google",
    typ: "savetowallet",
    iat: Math.floor(Date.now() / 1000),
    origins: [config.publicUrl],
    payload: { genericClasses: [buildGoogleClass()], genericObjects: objects },
  });
  return SAVE_URL + jwt;
}

/** Sends the latest version of these members' saved Google Wallet cards to Google. Returns how many updated. */
export async function updateGoogleCards(db: DB, memberNumbers: string[], fetchFn: FetchFn = defaultFetch): Promise<number> {
  const sa = serviceAccount();
  if (!sa || !config.googleWallet.issuerId || !memberNumbers.length) return 0;
  const rows = await db.all<{ serial: string; member_number: string; kind: PassKind }>(
    `SELECT serial, member_number, kind FROM passes WHERE google_saved = 1 AND member_number IN (${memberNumbers.map(() => "?").join(",")})`,
    ...memberNumbers,
  );
  if (!rows.length) return 0;
  const bearer = await googleAccessToken(sa, SCOPE, fetchFn);
  let updated = 0;
  for (const row of rows) {
    const m = await getMember(db, row.member_number);
    if (!m) continue;
    try {
      const res = await fetchFn(`${API}/genericObject/${encodeURIComponent(googleObjectId(row.serial))}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify(buildGoogleObject(m, row.kind, row.serial)),
      });
      if (res.ok) updated++;
      else if (res.status === 404) await db.run("UPDATE passes SET google_saved = 0 WHERE serial = ?", row.serial);
      else console.warn("google wallet update", res.status, (await res.text()).slice(0, 200));
    } catch (e) {
      console.warn("google wallet update", e);
    }
  }
  return updated;
}
