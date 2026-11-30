// G1 against a THROWAWAY Postgres (scripts/booking-hours-db.sh): the REAL
// account read of the hours gate (lib/booking-hours-load.ts loadAccount: role,
// primary_language, agent_configs.business), on the mock seed
// scripts/fixtures/mission-m2a-seed.sql (account a: one place "Centre A",
// closed on Tuesdays; b: no place; c: an empty centre list).
// Plain `npm test` skips it. Only a 127.0.0.1/localhost URL is accepted.

import assert from "node:assert/strict";

const url = process.env.BOOKING_HOURS_DB_TEST_URL;
if (!url) {
  console.log("skip: booking hours DB part (no BOOKING_HOURS_DB_TEST_URL — see scripts/booking-hours-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;

const id = (s: string) => `00000000-0000-0000-0000-${s.padStart(12, "0")}`;

async function main() {
  const load = await import("../../lib/booking-hours-load");
  const alerts: string[] = [];
  load.bookingHoursDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  const { db } = await import("../../lib/db");
  const { sql } = await import("drizzle-orm");

  // a is role=user in the seed: admin mode → today; on → its place.
  assert.deepEqual(await load.bookingHoursGate(id("a"), {}, "admin"), { kind: "today" });
  const on = await load.bookingHoursGate(id("a"), {}, "on");
  assert.equal(on.kind, "place");
  if (on.kind === "place") {
    assert.deepEqual([on.place.id, on.place.name, on.lang, on.tz], ["c1", "Centre A", "fr", "Asia/Jerusalem"]);
    // Tuesday 2026-12-01: Centre A is closed on Tuesdays.
    const plan = load.planDay(on, "2026-12-01", "10:00", 30);
    assert.equal(plan.kind, "refuse");
    if (plan.kind === "refuse") assert.equal(plan.body.error, "closed_day");
  }
  console.log("  ok - account a: role user → admin mode is today's; on → Centre A enforced (closed Tuesday)");

  await db.execute(sql`update users set role = 'admin' where id = ${id("a")}`);
  assert.equal((await load.bookingHoursGate(id("a"), {}, "admin")).kind, "place");
  await db.execute(sql`update users set role = 'user' where id = ${id("a")}`);
  console.log("  ok - account a as admin: admin mode enforces its place");

  for (const acc of ["b", "c", "ff"]) {
    assert.deepEqual(await load.bookingHoursGate(id(acc), { location_id: "c1" }, "on"), { kind: "today" }, acc);
  }
  console.log("  ok - accounts without a place (b, c) and an unknown account → today's behaviour, even with another account's id");

  assert.deepEqual(alerts, []);
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
