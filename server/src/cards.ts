import type { DB } from "./db.js";
import { updateGoogleCards } from "./passes/google.js";
import { pushPassUpdates, type ApnsTransport } from "./push/apns.js";
import type { FetchFn } from "./push/fcm.js";
import { applyDuesRules } from "./roster.js";
import { applySettings } from "./settings.js";

/** Pushes Apple Wallet updates and refreshes saved Google Wallet cards for the given members. */
export async function refreshCards(db: DB, apns: ApnsTransport, googleFetch: FetchFn | undefined, memberNumbers: string[]) {
  if (!memberNumbers.length) return { walletPushes: 0, googleWalletUpdates: 0 };
  const serials = (await db.all<{ serial: string }>(
    `SELECT serial FROM passes WHERE member_number IN (${memberNumbers.map(() => "?").join(",")})`, ...memberNumbers)).map((r) => r.serial);
  const [walletPushes, googleWalletUpdates] = await Promise.all([
    pushPassUpdates(db, apns, serials).catch((e) => {
      console.error("wallet push failed", e);
      return 0;
    }),
    updateGoogleCards(db, memberNumbers, googleFetch).catch((e) => {
      console.error("google wallet update failed", e);
      return 0;
    }),
  ]);
  return { walletPushes, googleWalletUpdates };
}

/**
 * The nightly dues check: moves Honorary Life and recurring-dues members to next year's paid-through once a new year
 * starts (see applyDuesRules) and refreshes their cards, whose expiration date moves out with it.
 */
export async function keepCardsPaidAhead(db: DB, apns: ApnsTransport, googleFetch?: FetchFn) {
  // The grace period on the Settings tab goes into each card's expiration date.
  await applySettings(db);
  const result = await applyDuesRules(db);
  return { ...result, ...(await refreshCards(db, apns, googleFetch, result.changed)) };
}
