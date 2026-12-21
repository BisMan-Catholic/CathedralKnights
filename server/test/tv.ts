import type { DB } from "../src/db.js";
import { pairByCode } from "../src/display-devices.js";
import { totpCode, totpStep } from "../src/officers.js";

type App = { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
const paired = new WeakMap<DB, Record<string, string>>();

/** Pairs a TV the way the Apple TV and the Slides tab do, once per database, and returns the header its requests carry. */
export async function tvHeaders(app: App, db: DB): Promise<Record<string, string>> {
  const known = paired.get(db);
  if (known) return known;
  const start = await (await app.request("/api/display/pair/start", { method: "POST" })).json();
  if ((await pairByCode(db, totpCode(start.secret, totpStep()), "Test TV", "Tester")) !== "paired") throw new Error("couldn't pair");
  const status = await (await app.request("/api/display/pair/status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ request: start.request }) })).json();
  const headers = { authorization: `Bearer ${status.token}` };
  paired.set(db, headers);
  return headers;
}
