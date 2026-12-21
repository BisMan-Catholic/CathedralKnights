import { Hono } from "hono";
import { config } from "../config.js";
import { type DB, now } from "../db.js";
import { PASS_ASSETS } from "../passes/assets.generated.js";
import { getPassRow, renderPass } from "../passes/membership.js";
import { safeEq } from "../officers.js";

/**
 * Apple Wallet web service (https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes).
 * Mounted at /wallet, so pass.json uses webServiceURL = <PUBLIC_URL>/wallet.
 */
export function walletRoutes(db: DB) {
  const w = new Hono();

  const authorized = async (header: string | undefined, serial: string) => {
    const row = await getPassRow(db, serial);
    return row && safeEq(header ?? "", `ApplePass ${row.auth_token}`) ? row : undefined;
  };
  const rightType = (t: string) => t === config.wallet.passTypeIdentifier;

  // Register a device to receive updates for a pass.
  w.post("/v1/devices/:device/registrations/:type/:serial", async (c) => {
    const { device, type, serial } = c.req.param();
    if (!rightType(type) || !(await authorized(c.req.header("authorization"), serial))) return c.body(null, 401);
    const { pushToken } = (await c.req.json().catch(() => ({}))) as { pushToken?: string };
    if (!pushToken) return c.body(null, 400);
    const existing = await db.get("SELECT 1 AS x FROM pass_registrations WHERE device_id = ? AND pass_type = ? AND serial = ?", device, type, serial);
    await db.run(`INSERT INTO pass_registrations (device_id, pass_type, serial, push_token, created_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(device_id, pass_type, serial) DO UPDATE SET push_token = excluded.push_token`, device, type, serial, pushToken, now());
    return c.body(null, existing ? 200 : 201);
  });

  // Unregister.
  w.delete("/v1/devices/:device/registrations/:type/:serial", async (c) => {
    const { device, type, serial } = c.req.param();
    if (!rightType(type) || !(await authorized(c.req.header("authorization"), serial))) return c.body(null, 401);
    await db.run("DELETE FROM pass_registrations WHERE device_id = ? AND pass_type = ? AND serial = ?", device, type, serial);
    return c.body(null, 200);
  });

  // Which of this device's passes changed since the tag?
  w.get("/v1/devices/:device/registrations/:type", async (c) => {
    const { device, type } = c.req.param();
    if (!rightType(type)) return c.body(null, 404);
    const since = Number(c.req.query("passesUpdatedSince") ?? 0) || 0;
    const rows = await db.all<{ serial: string; updated_at: number }>(
      `SELECT p.serial, p.updated_at FROM pass_registrations r JOIN passes p ON p.serial = r.serial
       WHERE r.device_id = ? AND r.pass_type = ? AND p.updated_at > ?`, device, type, since);
    if (!rows.length) return c.body(null, 204);
    return c.json({ serialNumbers: rows.map((r) => r.serial), lastUpdated: String(Math.max(...rows.map((r) => r.updated_at))) });
  });

  // Latest version of a pass.
  w.get("/v1/passes/:type/:serial", async (c) => {
    const { type, serial } = c.req.param();
    const row = rightType(type) ? await authorized(c.req.header("authorization"), serial) : undefined;
    if (!row) return c.body(null, 401);
    const ims = c.req.header("if-modified-since");
    if (ims && Math.floor(new Date(ims).getTime() / 1000) >= row.updated_at) return c.body(null, 304);
    const out = await renderPass(db, serial);
    if (!out) return c.body(null, 404);
    return c.body(out.bytes as unknown as ArrayBuffer, 200, {
      "content-type": "application/vnd.apple.pkpass",
      "last-modified": new Date(out.updatedAt * 1000).toUTCString(),
    });
  });

  // Emblems for Google Wallet cards, which Google fetches from here.
  w.get("/google/:kind/logo.png", (c) => {
    const kind = c.req.param("kind");
    const b64 = kind === "council" || kind === "assembly" ? PASS_ASSETS[kind]?.["thumbnail@3x.png"] : undefined;
    if (!b64) return c.body(null, 404);
    return c.body(Uint8Array.from(Buffer.from(b64, "base64")) as unknown as ArrayBuffer, 200, {
      "content-type": "image/png",
      "cache-control": "public, max-age=86400",
    });
  });

  w.post("/v1/log", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { logs?: string[] };
    // Anyone can post here, so only a few short lines reach the log.
    const logs = Array.isArray(body.logs) ? body.logs.slice(0, 5) : [];
    for (const l of logs) console.warn("[wallet]", String(l).slice(0, 300));
    return c.body(null, 200);
  });

  return w;
}
