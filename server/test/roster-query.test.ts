import { afterEach, describe, expect, it } from "vitest";
import { openSqlite } from "../src/platform/node-sqlite.js";
import { parseRoster, syncRoster } from "../src/roster.js";
import {
  listFilteredRoster,
  queryRoster,
  queryRosterOptions,
  rosterFilters,
  rosterWhere,
} from "../src/roster-query.js";

const db = openSqlite(":memory:");

afterEach(async () => {
  await db.run("DELETE FROM pass_registrations");
  await db.run("DELETE FROM passes");
  await db.run("DELETE FROM members");
});

async function seed() {
  const parsed = parseRoster(
    [
      "member_number,first_name,last_name,degree,dues_paid_through,status,assembly_number",
      "1000001,John,Alpha,3,2026,active,",
      "1000002,Peter,Bravo,4,2026,active,1234",
      "1000003,Paul,Charlie,1,2025,active,",
      "1000004,Andrew,Delta,3,2026,inactive,",
      "1000005,James,Echo,2,2027,active,",
      "1000006,Mark,Foxtrot,3,2027,active,",
    ].join("\n"),
  );

  if (parsed.errors.length) {
    throw new Error(`Roster fixture errors: ${parsed.errors.join("; ")}`);
  }

  const { members } = parsed;
  await syncRoster(db, members);

  await db.run(
    `UPDATE members SET member_type='A', member_class='R',
      first_degree_date='2000-01-01', dues_assessment_balance=42.50
      WHERE member_number='1000001'`,
  );
  await db.run(
    `UPDATE members SET member_type='I', member_class='H',
      first_degree_date='1990-01-01', officer=1, officer_title='Grand Knight',
      recurring_dues=1, dues_assessment_balance=0
      WHERE member_number='1000002'`,
  );
  await db.run(
    `UPDATE members SET member_type='D', member_class='L',
      first_degree_date='2010-01-01', dues_assessment_balance=-1.35
      WHERE member_number='1000003'`,
  );
  await db.run(
    `UPDATE members SET member_type='', member_class='H',
      first_degree_date='2020-01-01', guest=1, council_number='9999'
      WHERE member_number='1000005'`,
  );
  await db.run(
    `UPDATE members SET first_degree_date='',
      dues_assessment_balance=NULL
      WHERE member_number='1000006'`,
  );
}

describe("roster query", () => {
  it("builds safe defaults and validates pagination and sorting", () => {
    const filters = rosterFilters({
      page: "-2",
      size: "999",
      sort: "99",
      dir: "sideways",
    });

    expect(filters.page).toBe(1);
    expect(filters.size).toBe(10);
    expect(filters.sort).toBe(1);
    expect(rosterFilters({ size: "10" }).size).toBe(10);
    expect(filters.dir).toBe("asc");
  });

  it("builds filter options from the entire roster, including inactive members", async () => {
    await seed();

    const options = await queryRosterOptions(db);

    expect(options.activeMembers).toBe(4);
    expect(options.guests).toBe(1);
    expect(options.types).toEqual(["", "Associate", "Insurance"]);
    expect(options.classes).toEqual(["", "Honorary", "Honorary Life", "Regular"]);
    expect(options.paidYears).toEqual([2027, 2026, 2025]);
  });

  it("defaults to active members and guests, excluding inactive members", async () => {
    await seed();

    const result = await queryRoster(db, rosterFilters({}));

    expect(result.total).toBe(5);
    expect(result.members.map((m) => m.memberNumber)).not.toContain("1000004");
  });

  it("filters by group without including inactive members", async () => {
    await seed();

    expect((await queryRoster(db, rosterFilters({ group: "member" }))).total).toBe(4);
    expect((await queryRoster(db, rosterFilters({ group: "guest" }))).members.map((m) => m.memberNumber)).toEqual(["1000005"]);
    expect((await queryRoster(db, rosterFilters({ group: "officer" }))).members.map((m) => m.memberNumber)).toEqual(["1000002"]);
    expect((await queryRoster(db, rosterFilters({ group: "fourth" }))).total).toBe(1);
    expect((await queryRoster(db, rosterFilters({ group: "recurring" }))).members.map((m) => m.memberNumber)).toEqual(["1000002"]);
    expect((await queryRoster(db, rosterFilters({ group: "inactive" }))).members.map((m) => m.memberNumber)).toEqual(["1000004"]);
  });

  it("filters Type and Class separately, by the labels the roster shows", async () => {
    await seed();

    const numbers = async (params: Record<string, string>) => (await queryRoster(db, rosterFilters(params))).members.map((m) => m.memberNumber);
    expect(await numbers({ type: "Associate" })).toEqual(["1000001", "1000003"]);
    expect(await numbers({ type: "Insurance" })).toEqual(["1000002"]);
    expect(await numbers({ type: "(none)" })).toEqual(["1000005", "1000006"]);
    expect(await numbers({ class: "Honorary" })).toEqual(["1000002", "1000005"]);
    expect(await numbers({ class: "Honorary Life" })).toEqual(["1000003"]);
    expect(await numbers({ class: "(none)" })).toEqual(["1000006"]);
    expect(await numbers({ type: "Associate", class: "Regular" })).toEqual(["1000001"]);
  });

  it("combines column filters and supports year ranges", async () => {
    await seed();

    expect((await queryRoster(db, rosterFilters({ number: "100000", degree: "4" }))).members.map((m) => m.memberNumber)).toEqual(["1000002"]);
    expect((await queryRoster(db, rosterFilters({ since: "1990-2000" }))).total).toBe(2);
    expect((await queryRoster(db, rosterFilters({ paid: "2027" }))).members.map((m) => m.memberNumber)).toEqual(["1000006"]);
    expect((await queryRoster(db, rosterFilters({ recurring: "yes" }))).members.map((m) => m.memberNumber)).toEqual(["1000002"]);
    expect((await queryRoster(db, rosterFilters({ balance: "owes" }))).members.map((m) => m.memberNumber)).toEqual(["1000001"]);
    expect((await queryRoster(db, rosterFilters({ balance: "zero" }))).members.map((m) => m.memberNumber)).toEqual(["1000002", "1000003"]);
    expect((await queryRoster(db, rosterFilters({ balance: "none" }))).members.map((m) => m.memberNumber)).toEqual(["1000005", "1000006"]);
  });

  it("searches member names, numbers, council numbers, and officer titles", async () => {
    await seed();

    expect((await queryRoster(db, rosterFilters({ q: "Grand Knight" }))).members.map((m) => m.memberNumber)).toEqual(["1000002"]);
    expect((await queryRoster(db, rosterFilters({ q: "9999" }))).members.map((m) => m.memberNumber)).toEqual(["1000005"]);
    expect((await queryRoster(db, rosterFilters({ q: "Alpha" }))).members.map((m) => m.memberNumber)).toEqual(["1000001"]);
    expect((await queryRoster(db, rosterFilters({ q: "Yes" }))).members.map((m) => m.memberNumber)).toContain("1000002");
    expect((await queryRoster(db, rosterFilters({ q: "$42.50 owed" }))).members.map((m) => m.memberNumber)).toContain("1000001");

    const guests = await queryRoster(db, rosterFilters({ q: "Guest" }));
    expect(guests.total).toBeGreaterThan(0);
    expect(guests.members.every((m) => m.guest)).toBe(true);
  });

  it("paginates consistently and keeps blank values last when sorting", async () => {
    await seed();

    const first = await queryRoster(db, rosterFilters({ size: "2", page: "1", sort: "1" }));
    const second = await queryRoster(db, rosterFilters({ size: "2", page: "2", sort: "1" }));
    const last = await queryRoster(db, rosterFilters({ size: "2", page: "3", sort: "1" }));

    expect(first.total).toBe(5);
    expect(first.pages).toBe(3);
    expect(first.members.map((m) => m.memberNumber)).toEqual(["1000001", "1000002"]);
    expect(second.members.map((m) => m.memberNumber)).toEqual(["1000003", "1000005"]);
    expect(last.members.map((m) => m.memberNumber)).toEqual(["1000006"]);
    expect((await queryRoster(db, rosterFilters({ size: "2", page: "99" }))).page).toBe(3);
  });

  it("sorts by Type or by Class and exports all filtered results, not only one page", async () => {
    await seed();

    const filters = rosterFilters({ group: "member", size: "2", page: "1", sort: "3" });
    const page = await queryRoster(db, filters);
    const all = await listFilteredRoster(db, filters);

    expect(page.members).toHaveLength(2);
    expect(all).toHaveLength(4);
    expect(all.map((m) => m.memberNumber)).toEqual(["1000001", "1000003", "1000002", "1000006"]);
    expect((await listFilteredRoster(db, rosterFilters({ group: "member", sort: "4" }))).map((m) => m.memberNumber))
      .toEqual(["1000002", "1000003", "1000001", "1000006"]);
  });

  it("shows, sorts and filters where each member's card is: Apple Wallet, Google Wallet, both or neither", async () => {
    await seed();
    // 1000001 in Apple Wallet, 1000002 started Add to Google Wallet, 1000003 both; 1000005 downloaded a card that's on no device.
    for (const [serial, member, google] of [["s1", "1000001", 0], ["s2", "1000002", 1], ["s3", "1000003", 1], ["s5", "1000005", 0]] as const) {
      await db.run("INSERT INTO passes (serial, member_number, kind, auth_token, updated_at, google_saved) VALUES (?, ?, 'council', 't', 0, ?)", serial, member, google);
    }
    for (const serial of ["s1", "s3"]) {
      await db.run("INSERT INTO pass_registrations (device_id, pass_type, serial, push_token, created_at) VALUES ('d', 'p', ?, 'x', 0)", serial);
    }

    const numbers = async (params: Record<string, string>) => (await queryRoster(db, rosterFilters(params))).members.map((m) => m.memberNumber);
    expect(await numbers({ wallet: "apple" })).toEqual(["1000001", "1000003"]);
    expect(await numbers({ wallet: "google" })).toEqual(["1000002", "1000003"]);
    expect(await numbers({ wallet: "both" })).toEqual(["1000003"]);
    expect(await numbers({ wallet: "either" })).toEqual(["1000001", "1000002", "1000003"]);
    expect(await numbers({ wallet: "none" })).toEqual(["1000005", "1000006"]);
    expect(await numbers({ sort: "9" })).toEqual(["1000001", "1000003", "1000002", "1000005", "1000006"]);

    const page = await queryRoster(db, rosterFilters({}));
    expect(page.wallets.get("1000003")).toEqual({ apple: true, google: true });
    expect(page.wallets.get("1000005")).toEqual({ apple: false, google: false });
  });

  it("does not interpolate user input into SQL expressions", () => {
    const filters = rosterFilters({ q: "'; DROP TABLE members; --", sort: "3", dir: "desc" });
    const where = rosterWhere(filters);

    expect(where.sql).not.toContain(filters.q);
    expect(where.args).toContain(filters.q);
  });
});
