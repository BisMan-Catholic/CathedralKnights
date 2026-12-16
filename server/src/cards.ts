import type { DB } from "./db.js";
import { updateGoogleCards } from "./passes/google.js";
import { pushPassUpdates, type ApnsTransport } from "./push/apns.js";
import type { FetchFn } from "./push/fcm.js";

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
