import { config } from "../config.js";
import type { DB } from "../db.js";
import { type Member, cardName, cardValidUntil, duesCurrent, getMember } from "../roster.js";
import { defaultFetch, googleAccessToken, parseServiceAccount, signJwt, type FetchFn, type ServiceAccount } from "../util/google-auth.js";
import { isoWithOffset } from "../util/time.js";
import { cardStatus, DESIGNS, officeOnCard, officesOnBack, ensurePassRow, memberSinceYear, type PassKind, rosterDetails, verificationUrl } from "./membership.js";

/**
 * Google Wallet cards for Android: the same Council and Assembly cards as Apple Wallet, as
 * Google Wallet "generic" passes (https://developers.google.com/wallet/generic).
 *  - The app (or /card on an Android phone) gets an "Add to Google Wallet" link. The server first
 *    creates the card at Google through the Wallet API, then signs a short JWT that names it.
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

/**
 * The card as a Google Wallet generic object. Rows 2 and 3 on the front come from the row2/row3 text
 * modules, which are full, so the member-since year goes in the subheader above the name.
 */
export function buildGoogleObject(m: Member, kind: PassKind, serial: string): Record<string, unknown> {
  const d = DESIGNS[kind];
  const council = config.council;
  const current = duesCurrent(m);
  const verify = verificationUrl(serial);
  const since = memberSinceYear(m);
  const title = kind === "assembly" ? "Sir Knight" : officeOnCard(m, kind) ?? "Member";
  const obj: Record<string, unknown> = {
    id: googleObjectId(serial),
    classId: googleClassId(),
    state: m.active ? "ACTIVE" : "INACTIVE",
    cardTitle: text("Knights of Columbus"),
    subheader: text(m.guest || !since ? title : kind === "assembly" ? `Sir Knight · Member since ${since}` : officeOnCard(m, kind) ? `${title} · Member since ${since}` : `Member since ${since}`),
    header: text(cardName(m)),
    hexBackgroundColor: BACKGROUND[kind],
    logo: {
      sourceUri: { uri: `${config.publicUrl}/wallet/google/${kind}/logo.png` },
      contentDescription: text(kind === "assembly" ? "Fourth Degree emblem" : "Knights of Columbus emblem"),
    },
    textModulesData: m.guest
      ? [
          { id: "row2left", header: "MEMBER NO", body: m.memberNumber },
          { id: "row2right", header: d.numberLabel, body: kind === "assembly" ? m.assemblyNumber : m.councilNumber },
          { id: "row3left", header: "STATUS", body: cardStatus(m, current) },
        ]
      : [
          { id: "row2left", header: "MEMBER NO", body: m.memberNumber },
          { id: "row2right", header: d.numberLabel, body: kind === "assembly" ? m.assemblyNumber : m.councilNumber },
          { id: "row3left", header: "DUES PAID TO", body: `December 31, ${m.duesPaidThrough}` },
          { id: "row3right", header: "SUPREME KNIGHT", body: council.supremeKnight },
          { id: "status", header: "Status", body: cardStatus(m, current) },
          ...(officesOnBack(m) ? [{ id: "office", header: officesOnBack(m)!.label, body: officesOnBack(m)!.value }] : []),
          { id: "degree", header: "Degree", body: ["", "First", "Second", "Third", "Fourth"][m.degree] ?? String(m.degree) },
          ...rosterDetails(m).map((f) => ({ id: f.key, header: f.label, body: f.value })),
          { id: "council", header: "Council", body: `${council.name} · Council ${m.councilNumber}\n${council.parish}\n${council.address}` },
          ...(kind === "assembly" ? [{ id: "assembly", header: "Assembly", body: `Assembly ${m.assemblyNumber}` }] : []),
        ],
    linksModuleData: {
      uris: m.guest
        ? [{ id: "verify", uri: verify, description: "Verify this card" }]
        : [
            { id: "dues", uri: config.links.dues, description: "Pay dues online" },
            { id: "website", uri: council.website, description: council.website.replace(/^https?:\/\//, "") },
            { id: "verify", uri: verify, description: "Verify this card" },
          ],
    },
    ...(m.guest ? {} : { validTimeInterval: { end: { date: isoWithOffset(cardValidUntil(m), council.timeZone) } } }),
    passConstraints: { screenshotEligibility: "INELIGIBLE" },
  };
  if (config.wallet.includeVerificationBarcode) {
    obj.barcode = { type: "QR_CODE", value: verify, alternateText: `Member ${m.memberNumber}` };
  }
  return obj;
}

/** Google turned down a Wallet request: its own words, so whoever sets up the server can see why. */
export class GoogleWalletError extends Error {
  constructor(readonly status: number, detail: string) {
    super(`Google Wallet said: ${detail}`);
  }
}

async function walletCall(fetchFn: FetchFn, bearer: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetchFn(`${API}/${path}`, {
    method,
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function failure(res: Response): Promise<GoogleWalletError> {
  const text = await res.text();
  let detail = `HTTP ${res.status}`;
  try {
    const message = (JSON.parse(text) as { error?: { message?: string } }).error?.message;
    if (message) detail = message;
  } catch {
    // not JSON; keep the status
  }
  console.warn("google wallet", res.status, text.slice(0, 300));
  return new GoogleWalletError(res.status, detail);
}

/** Creates the card class at Google the first time, and keeps it current after that. */
async function saveClass(fetchFn: FetchFn, bearer: string): Promise<void> {
  const cls = buildGoogleClass();
  let res = await walletCall(fetchFn, bearer, "POST", "genericClass", cls);
  if (res.status === 409) res = await walletCall(fetchFn, bearer, "PUT", `genericClass/${encodeURIComponent(cls.id as string)}`, cls);
  if (!res.ok) throw await failure(res);
}

/** Creates the member's card at Google, or updates it if it is already there. */
async function saveObject(fetchFn: FetchFn, bearer: string, obj: Record<string, unknown>): Promise<void> {
  let res = await walletCall(fetchFn, bearer, "POST", "genericObject", obj);
  if (res.status === 409) res = await walletCall(fetchFn, bearer, "PUT", `genericObject/${encodeURIComponent(obj.id as string)}`, obj);
  if (!res.ok) throw await failure(res);
}

/**
 * An "Add to Google Wallet" link for these cards. The class and cards are created at Google first,
 * so the link only names them and any problem (such as the service account not being allowed to
 * use the issuer) comes back here as a GoogleWalletError rather than a vague error in Google Wallet.
 * The cards are marked as saved, so later roster changes are sent to Google.
 */
export async function googleSaveUrl(db: DB, m: Member, kinds: PassKind[], fetchFn: FetchFn = defaultFetch): Promise<string> {
  const sa = serviceAccount();
  if (!sa || !config.googleWallet.issuerId) throw new Error("Google Wallet is not configured");
  const bearer = await googleAccessToken(sa, SCOPE, fetchFn);
  await saveClass(fetchFn, bearer);
  const ids: string[] = [];
  for (const kind of kinds) {
    const row = await ensurePassRow(db, m.memberNumber, kind);
    const obj = buildGoogleObject(m, kind, row.serial);
    await saveObject(fetchFn, bearer, obj);
    await db.run("UPDATE passes SET google_saved = 1 WHERE serial = ?", row.serial);
    ids.push(obj.id as string);
  }
  const jwt = await signJwt(sa, {
    iss: sa.clientEmail,
    aud: "google",
    typ: "savetowallet",
    iat: Math.floor(Date.now() / 1000),
    origins: [config.publicUrl],
    payload: { genericObjects: ids.map((id) => ({ id })) },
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
