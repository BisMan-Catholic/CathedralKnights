import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DB } from "../src/db.js";
import { openSqlite as openDb } from "../src/platform/node-sqlite.js";
import { createApp } from "../src/app.js";
import { totpCode, totpStep } from "../src/officers.js";
import { parseCsv, spreadsheetSafe, spreadsheetSafeCsv } from "../src/roster.js";

// Fixes for the findings of the weekly security scan.
const fx = (n: string) => readFileSync(join(__dirname, "fixtures", n), "utf8");
const DEC_2026 = new Date("2026-12-11T18:00:00Z");

describe("security scan fixes", () => {
  let db: DB;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DEC_2026);
    db = openDb(":memory:");
    app = createApp(db, { fetchText: async (url: string) => (url.endsWith(".ics") ? fx("calendar.ics") : fx("news.xml")) });
    const res = await app.request("/admin/roster/sync", { method: "POST", headers: { authorization: "Bearer test-sync-token" }, body: fx("roster.csv") });
    expect(res.status).toBe(200);
  });
  afterEach(() => vi.useRealTimers());

  const entries = () => db.all<{ kind: string; username: string; detail: string }>("SELECT * FROM activity_log ORDER BY id");
  const form = (body: Record<string, string>) => new URLSearchParams(body).toString();
  const post = (path: string, cookie: string, body: Record<string, string> = {}, ip = "192.0.2.10") =>
    app.request(`https://app.example.test${path}`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": ip }, body: form(body) });
  const get = (path: string, cookie: string) => app.request(`https://app.example.test${path}`, { headers: { cookie } });
  const signIn = async (user: string, password: string, ip = "192.0.2.10") => {
    const res = await post("/admin/sign-in", "", { user, password }, ip);
    return { res, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
  };
  const setUpCode = async (user: string, cookie: string) => {
    await post("/admin/account/two-factor/start", cookie);
    const secret = (await db.get<{ secret: string }>("SELECT secret FROM officer_two_factor WHERE username = ?", user))!.secret;
    return post("/admin/account/two-factor/confirm", cookie, { code: totpCode(secret, totpStep()) });
  };
  const admin = async () => {
    const { cookie } = await signIn("officer", "test-admin");
    expect((await setUpCode("officer", cookie)).status).toBe(200);
    return cookie;
  };
  /** Adds an officer and returns the temporary password. */
  const addOfficer = async (cookie: string, username: string) => {
    const added = await post("/admin/officers", cookie, { name: "Pat Example", username });
    return (await added.text()).match(/Temporary password: <code[^>]*>([a-z0-9-]+)<\/code>/)![1];
  };
  const choosePassword = async (user: string, temp: string, password = "a long new password") => {
    const { cookie } = await signIn(user, temp);
    expect((await post("/admin/account/password", cookie, { password, again: password })).status).toBe(303);
    return cookie;
  };

  it("stops wrong officer passwords spread over many addresses", async () => {
    for (let i = 0; i < 20; i++) expect((await signIn("officer", "wrong", `198.51.100.${i + 1}`)).res.status).toBe(401);
    // The account is closed to every address for now, even with the right password, and the lockout is logged once.
    expect((await signIn("officer", "test-admin", "198.51.100.99")).res.status).toBe(429);
    expect((await signIn("officer", "wrong", "198.51.100.98")).res.status).toBe(429);
    const blocked = (await entries()).filter((e) => e.kind === "sign-in-blocked");
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ username: "officer" });
    expect(blocked[0].detail).toContain("from any address");
    // A user name that isn't an officer's counts the same way, so the limit doesn't tell which are real.
    for (let i = 0; i < 20; i++) await signIn("nobody", "wrong", `203.0.113.${i + 1}`);
    expect((await signIn("nobody", "wrong", "203.0.113.99")).res.status).toBe(429);
    // The window ends.
    vi.setSystemTime(Date.now() + 15 * 60_000);
    expect((await signIn("officer", "test-admin", "198.51.100.99")).res.status).toBe(303);
  });

  it("lets a password alone set up two-step only for a day after choosing it", async () => {
    const a = await admin();
    const temp = await addOfficer(a, "pat");
    // Pat chooses a password but leaves without setting up two-step.
    await choosePassword("pat", temp);
    // Within the day: still able to sign in and set it up, until the day ends.
    vi.setSystemTime(Date.now() + 23.8 * 3600_000);
    const { res, cookie } = await signIn("pat", "a long new password");
    expect(res.status).toBe(303);
    expect((await get("/admin/account", cookie)).status).toBe(200);
    vi.setSystemTime(Date.now() + 20 * 60_000);
    const ended = await post("/admin/account/two-factor/start", cookie);
    expect(ended.status).toBe(303);
    expect(ended.headers.get("location")).toBe("/admin/sign-in?setup-expired=1");
    expect(await db.get("SELECT 1 FROM officer_two_factor WHERE username = 'pat'")).toBeUndefined();

    // After the day, the right password can't sign in until an admin acts.
    const late = await signIn("pat", "a long new password");
    expect(late.res.status).toBe(403);
    expect(await late.res.text()).toContain("time to set up two-step verification ran out");
    expect(late.cookie).toBe("");
    const a2 = (await signIn("officer", "test-admin")).cookie;
    const t = (await db.get<{ secret: string; last_step: number }>("SELECT secret, last_step FROM officer_two_factor WHERE username = 'officer'"))!;
    expect((await post("/admin/two-factor", a2, { code: totpCode(t.secret, totpStep()) })).status).toBe(303);
    expect(await (await get("/admin/officers", a2)).text()).toContain("Their time to set it up ran out");

    // A new temporary password opens it again.
    const page = await (await post("/admin/officers/pat/reset", a2)).text();
    const temp2 = page.match(/<code[^>]*>([a-z0-9-]{19})<\/code>/)![1];
    const cookie2 = await choosePassword("pat", temp2, "another long password");
    expect((await setUpCode("pat", cookie2)).status).toBe(200);
  });

  it("gives a day to set up two-step again after an admin resets it", async () => {
    const a = await admin();
    const temp = await addOfficer(a, "pat");
    const cookie = await choosePassword("pat", temp);
    expect((await setUpCode("pat", cookie)).status).toBe(200);
    vi.setSystemTime(Date.now() + 30 * 86_400_000);
    const a2 = (await signIn("officer", "test-admin")).cookie;
    const t = (await db.get<{ secret: string }>("SELECT secret FROM officer_two_factor WHERE username = 'officer'"))!;
    expect((await post("/admin/two-factor", a2, { code: totpCode(t.secret, totpStep()) })).status).toBe(303);
    expect((await post("/admin/officers/pat/two-factor-off", a2)).status).toBe(303);
    const again = await signIn("pat", "a long new password");
    expect(again.res.status).toBe(303);
    expect((await setUpCode("pat", again.cookie)).status).toBe(200);
  });

  it("pauses member sign-in after many failures from any address", async () => {
    const verify = (memberNumber: string, lastName: string, ip: string) =>
      app.request("/api/members/verify", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ memberNumber, lastName }) });
    // Each try from its own address at its own number, so only the council-wide limit applies.
    for (let i = 0; i < 60; i++) expect((await verify(String(3000000 + i), "Smith", `10.0.${Math.floor(i / 200)}.${i % 200}`)).status).toBe(404);
    const paused = await verify("1000001", "Sample", "10.1.0.1");
    expect(paused.status).toBe(429);
    expect((await paused.json()).message).toContain("sign-in is paused");
    const web = await app.request("/card", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "10.1.0.2" }, body: "memberNumber=1000001&lastName=Sample" });
    expect(web.status).toBe(429);
    const blocked = (await entries()).filter((e) => e.kind === "card-sign-in-blocked");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].detail).toContain("60 failed member sign-ins in an hour");
    vi.setSystemTime(Date.now() + 3600_000);
    expect((await verify("1000001", "Sample", "10.1.0.1")).status).toBe(200);
  });

  it("makes CSV downloads safe to open in a spreadsheet, and imports them back as they were", async () => {
    expect(spreadsheetSafe("=HYPERLINK(\"https://example.test\")")).toBe("'=HYPERLINK(\"https://example.test\")");
    for (const s of ["+1", "@SUM(A1)", "-cmd", "\tx"]) expect(spreadsheetSafe(s)).toBe(`'${s}`);
    for (const s of ["-12.50", "42", "Sample", "", "O'Brien"]) expect(spreadsheetSafe(s)).toBe(s);
    const csv = 'name,balance\n"=1+1",-12.50\n';
    expect(spreadsheetSafeCsv(csv)).toBe("name,balance\n'=1+1,-12.50\n");
    expect(parseCsv(spreadsheetSafeCsv(csv))).toEqual(parseCsv(csv));

    await db.run("UPDATE members SET first_name = '=1+1' WHERE member_number = '1000001'");
    const a = await admin();
    const roster = await (await get("/admin/roster.csv", a)).text();
    expect(roster).toContain("'=1+1");
    expect(roster).not.toMatch(/(^|,)=1\+1/m);
  });

  it("limits device sign-ups from one address", async () => {
    const register = (i: number, ip = "192.0.2.50") =>
      app.request("/api/devices", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ token: i.toString(16).padStart(64, "0") }) });
    for (let i = 0; i < 60; i++) expect((await register(i)).status).toBe(204);
    expect((await register(60)).status).toBe(429);
    expect((await register(61, "192.0.2.51")).status).toBe(204);
  });
});
