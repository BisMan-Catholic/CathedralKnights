import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { openSqlite as openDb } from "../src/platform/node-sqlite.js";
import { setSharedLogin, sharedLoginOn } from "../src/officers.js";
import { htmlToText, removeAll } from "../src/util/html.js";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

describe("code scanning fixes", () => {
  it("takes out tags that only appear once an inner one is taken out", () => {
    expect(removeAll("<scr<b></b>ipt>x", /<[^>]*>/g)).toBe("ipt>x");
    expect(htmlToText("<p>Hi</p><scr<script>x</script>ipt>alert(1)</script>")).not.toMatch(/<script/i);
    expect(htmlToText('<a href="https://example.test">Sign <b>up</b></a>')).toBe("[Sign up](https://example.test)");
    expect(htmlToText("<p>Before</p><script>never closed <b>x</b>")).toBe("Before");
  });

  it("stores the shared login's off switch as PBKDF2, never a fast hash of ADMIN_PASSWORD", async () => {
    const db = openDb(":memory:");
    await setSharedLogin(db, false);
    const stored = (await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = 'shared_login_off'"))!.value;
    expect(stored).toMatch(/^pbkdf2\$/);
    expect(stored).not.toContain(sha256("shared-login-off:test-admin"));
    expect(await sharedLoginOn(db)).toBe(false);
    await setSharedLogin(db, true);
    expect(await sharedLoginOn(db)).toBe(true);
  });

  it("keeps a shared login turned off before the change off, and rewrites its marker", async () => {
    const db = openDb(":memory:");
    await db.run("INSERT INTO dashboard_settings (key, value) VALUES ('shared_login_off', ?)", sha256("shared-login-off:test-admin"));
    expect(await sharedLoginOn(db)).toBe(false);
    expect((await db.get<{ value: string }>("SELECT value FROM dashboard_settings WHERE key = 'shared_login_off'"))!.value).toMatch(/^pbkdf2\$/);
    expect(await sharedLoginOn(db)).toBe(false);
  });
});
