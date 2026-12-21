import { z } from "zod";
import { config } from "./config.js";
import { type DB, now } from "./db.js";

export const JoinSchema = z.object({
  firstName: z.string().trim().min(1).max(60),
  middleInitial: z.string().trim().max(2).optional().default(""),
  lastName: z.string().trim().min(1).max(60),
  email: z.string().trim().email().max(120),
  phone: z.string().trim().min(7).max(20),
  parish: z.string().trim().max(120).optional().default(""),
  transferring: z.boolean().optional().default(false),
  comments: z.string().trim().max(1000).optional().default(""),
  source: z.enum(["app", "appclip", "web", "nfc", "qr"]).optional().default("app"),
});
export type JoinRequest = z.infer<typeof JoinSchema>;

export async function recordJoin(db: DB, j: JoinRequest): Promise<number> {
  const r = await db.run(
    `INSERT INTO join_requests (first_name, middle_initial, last_name, email, phone, parish, transferring, comments, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    j.firstName, j.middleInitial, j.lastName, j.email, j.phone, j.parish, j.transferring ? 1 : 0, j.comments, j.source, now());
  const id = r.lastRowId;
  if (config.joinWebhookUrl) {
    // Short timeout so a slow webhook never holds up the prospect; failures are only logged.
    await fetch(config.joinWebhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "join_request", id, council: config.council.number, ...j, submittedAt: new Date().toISOString() }),
      signal: AbortSignal.timeout(5_000),
    }).catch((e) => console.warn("join webhook failed:", e));
  }
  return id;
}

export async function joinRequestsCsv(db: DB): Promise<string> {
  const rows = await db.all("SELECT * FROM join_requests ORDER BY created_at DESC");
  const cols = ["id", "created_at", "status", "source", "first_name", "middle_initial", "last_name", "email", "phone", "parish", "transferring", "comments"];
  // Anyone can send a join request, so a cell that a spreadsheet would read as a formula (=, +, -, @) starts with ' instead.
  const q = (v: unknown) => `"${String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  return [
    cols.join(","),
    ...rows.map((r) => cols.map((c) => (c === "created_at" ? q(new Date(Number(r[c]) * 1000).toISOString()) : q(r[c]))).join(",")),
  ].join("\n");
}
