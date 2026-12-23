import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DB } from "../src/db.js";
import { openSqlite as openDb } from "../src/platform/node-sqlite.js";
import { createApp } from "../src/app.js";
import { clearOldActivity, deviceSummary } from "../src/activity.js";
import { totpCode, totpStep } from "../src/officers.js";

const fx = (n: string) => readFileSync(join(__dirname, "fixtures", n), "utf8");
const DEC_2026 = new Date("2026-12-11T18:00:00Z");
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

describe("activity log", () => {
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

  const entries = () => db.all<{ kind: string; username: string; name: string; detail: string; ip: string; device: string }>("SELECT * FROM activity_log ORDER BY id");
  const form = (body: Record<string, string>) => new URLSearchParams(body).toString();
  const post = (path: string, cookie: string, body: Record<string, string> = {}, ip = "192.0.2.10") =>
    app.request(`https://app.example.test${path}`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": ip, "user-agent": SAFARI }, body: form(body) });
  const get = (path: string, cookie: string) => app.request(`https://app.example.test${path}`, { headers: { cookie } });
  const signIn = async (user: string, password: string, ip = "192.0.2.10") => {
    const res = await post("/admin/sign-in", "", { user, password }, ip);
    return { res, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
  };
  /** Signs in and finishes two-step verification, setting up an authenticator app the first time. */
  const fullSignIn = async (user: string, password: string) => {
    const { res, cookie } = await signIn(user, password);
    expect(res.status).toBe(303);
    const secret = async () => (await db.get<{ secret: string; last_step: number }>("SELECT secret, last_step FROM officer_two_factor WHERE username = ?", user))!;
    if (res.headers.get("location") === "/admin/two-factor") {
      const t = await secret();
      if (t.last_step >= totpStep()) vi.setSystemTime(Date.now() + 30_000);
      expect((await post("/admin/two-factor", cookie, { code: totpCode(t.secret, totpStep()) })).status).toBe(303);
    } else {
      await post("/admin/account/two-factor/start", cookie);
      expect((await post("/admin/account/two-factor/confirm", cookie, { code: totpCode((await secret()).secret, totpStep()) })).status).toBe(200);
    }
    return cookie;
  };

  it("records officer sign-ins and failed tries, with where they came from, never what was typed", async () => {
    expect((await signIn("officer", "a wrong password")).res.status).toBe(401);
    expect((await signIn("my-secret-password-typo", "x")).res.status).toBe(401);
    const admin = await fullSignIn("officer", "test-admin");
    expect((await post("/admin/sign-out", admin)).status).toBe(303);
    const again = await fullSignIn("officer", "test-admin");
    // A wrong code after the right password says the password is known.
    const { cookie } = await signIn("officer", "test-admin");
    expect((await post("/admin/two-factor", cookie, { code: "000000" })).status).toBe(401);

    const log = await entries();
    expect(log.map((e) => e.kind)).toEqual(["sign-in-failed", "sign-in-failed", "sign-in", "two-factor-added", "sign-out", "sign-in", "sign-in-failed"]);
    expect(log[0]).toMatchObject({ username: "officer", detail: "Wrong password", ip: "192.0.2.10", device: SAFARI });
    expect(log[1]).toMatchObject({ username: "", detail: "No officer has that user name" });
    expect(log[2].detail).toContain("two-step verification not set up yet");
    expect(log[5].detail).toBe("With an authenticator code");
    expect(log[6].detail).toBe("Password right, code wrong");
    const all = JSON.stringify(log);
    for (const secret of ["a wrong password", "my-secret-password-typo", "test-admin", "000000"]) expect(all).not.toContain(secret);

    const tab = await (await get("/admin/activity", again)).text();
    expect(tab).toContain('href="/admin/activity"');
    expect(tab).toContain("Sign-in failed");
    expect(tab).toContain("Safari on iPhone");
    expect(tab).toContain("192.0.2.10");
    expect(tab).toMatch(/<strong class="bad">3<\/strong> failed or blocked officer sign-ins/);
    const filtered = await (await get("/admin/activity?show=accounts", again)).text();
    expect(filtered).toContain("Set up an authenticator app");
    expect(filtered).not.toContain("Signed out");
  });

  it("records a lockout once, not every refused try", async () => {
    for (let i = 0; i < 10; i++) expect((await signIn("officer", "wrong", "203.0.113.9")).res.status).toBe(401);
    for (let i = 0; i < 3; i++) expect((await signIn("officer", "wrong", "203.0.113.9")).res.status).toBe(429);
    const log = await entries();
    expect(log.filter((e) => e.kind === "sign-in-failed")).toHaveLength(10);
    expect(log.filter((e) => e.kind === "sign-in-blocked")).toHaveLength(1);
  });

  it("shows the Activity tab to admins only, and records officer changes and roster files", async () => {
    const admin = await fullSignIn("officer", "test-admin");
    const added = await post("/admin/officers", admin, { name: "Pat Recorder", username: "precorder" });
    const temp = (await added.text()).match(/Temporary password: <code[^>]*>([a-z0-9-]+)<\/code>/)![1];
    expect((await post("/admin/officers/precorder/permissions", admin, { import: "1", tabs_shown: "1", tab: "roster" })).status).toBe(303);
    expect((await get("/admin/roster.csv", admin)).status).toBe(200);
    expect((await get("/admin/pending.csv", admin)).status).toBe(200);

    // Pat isn't an admin: no tab, and the page refuses.
    const { cookie } = await signIn("precorder", temp);
    expect((await post("/admin/account/password", cookie, { password: "a long new password", again: "a long new password" })).status).toBe(303);
    await post("/admin/account/two-factor/start", cookie);
    const secret = (await db.get<{ secret: string }>("SELECT secret FROM officer_two_factor WHERE username = 'precorder'"))!.secret;
    expect((await post("/admin/account/two-factor/confirm", cookie, { code: totpCode(secret, totpStep()) })).status).toBe(200);
    expect(await (await get("/admin/roster", cookie)).text()).not.toContain('href="/admin/activity"');
    expect((await get("/admin/activity", cookie)).status).toBe(403);

    const log = await entries();
    const kinds = log.map((e) => e.kind);
    for (const k of ["officer-added", "officer-permissions", "roster-export", "pending-export", "sign-in", "password-changed", "two-factor-added"]) expect(kinds).toContain(k);
    expect(log.find((e) => e.kind === "officer-added")).toMatchObject({ username: "officer", detail: "Pat Recorder (precorder)" });
    expect(log.find((e) => e.kind === "officer-permissions")!.detail).toContain("Pat Recorder can now import the roster");
    expect(log.find((e) => e.kind === "roster-export")!.detail).toContain("the whole roster");
    expect(log.find((e) => e.kind === "password-changed")).toMatchObject({ username: "precorder", name: "Pat Recorder" });
    expect(JSON.stringify(log)).not.toContain(temp);
  });

  it("records failed card sign-ins, naming a member only when the number is his", async () => {
    const verify = (memberNumber: string, lastName: string, ip = "198.51.100.7") =>
      app.request("/api/members/verify", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ memberNumber, lastName }) });
    expect((await verify("1000001", "Mistyped")).status).toBe(404);
    expect((await verify("9999998", "Nobody")).status).toBe(404);
    expect((await verify("1000001", "Sample")).status).toBe(200);
    const web = await app.request("/card", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "198.51.100.8" }, body: "memberNumber=1000002&lastName=Mistyped" });
    expect(web.status).toBe(404);

    const log = await entries();
    expect(log.map((e) => e.kind)).toEqual(["card-sign-in-failed", "card-sign-in-failed", "card-sign-in-failed"]);
    expect(log[0]).toMatchObject({ name: "John Q Sample", detail: "Wrong last name for his member number, in the app", ip: "198.51.100.7" });
    expect(log[1]).toMatchObject({ name: "", detail: "No member has that number, in the app" });
    expect(log[2].detail).toContain("on the website");
    // Neither the number tried nor the last name typed is kept.
    const all = JSON.stringify(log);
    for (const typed of ["9999998", "Nobody", "Mistyped"]) expect(all).not.toContain(typed);

    // Ten tries at one member's number from many addresses: the lockout names him once.
    for (let i = 0; i < 9; i++) await verify("1000002", "Mistyped", `198.51.100.${20 + i}`);
    expect((await verify("1000002", "Example", "198.51.100.40")).status).toBe(429);
    expect((await verify("1000002", "Example", "198.51.100.41")).status).toBe(429);
    const blocked = (await entries()).filter((e) => e.kind === "card-sign-in-blocked");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].name).toContain("Example");
  });

  it("clears entries older than 90 days", async () => {
    await signIn("officer", "wrong");
    vi.setSystemTime(Date.now() + 89 * 86_400_000);
    await signIn("officer", "wrong");
    expect(await clearOldActivity(db)).toBe(0);
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    expect(await clearOldActivity(db)).toBe(1);
    expect(await entries()).toHaveLength(1);
  });

  it("names browsers and apps briefly", () => {
    expect(deviceSummary(SAFARI)).toBe("Safari on iPhone");
    expect(deviceSummary("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")).toBe("Chrome on Mac");
    expect(deviceSummary("CathedralKnights/1.6.0 CFNetwork/3826 Darwin/25.0")).toBe("App");
    expect(deviceSummary("curl/8.7.1")).toBe("Script");
    expect(deviceSummary("")).toBe("");
  });
});
