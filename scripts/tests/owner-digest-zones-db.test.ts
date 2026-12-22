// The owner's digest per account zone, through the REAL runOwnerDigests on a
// THROWAWAY Postgres: one run a day at 05:00 UTC (the production schedule),
// one call an hour, the send a test double.
//   - each zone gets every local day once: none missing, none doubled;
//   - the same when the account's zone changes between two runs;
//   - Israel and "no zone": the same day, counts and event shape as before.
//
// Run with:  bash scripts/owner-digest-zones-db.sh
// Skipped in a plain `npm test`. Mock data only.

import assert from "node:assert/strict";

const url = process.env.OWNER_DIGEST_ZONES_DB_URL;
if (!url) {
  console.log("SKIPPED owner-digest-zones-db (run bash scripts/owner-digest-zones-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

type Meta = { day: string; calls: number; timeZone?: string } & Record<string, unknown>;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { agentConfigs, calls, users } = await import("../../lib/db/schema");
  const { ownerDigestDeliveryDeps, runOwnerDigests } = await import("../../lib/owner-digest-run");
  let sends = 0;
  ownerDigestDeliveryDeps.send = (async () => ({ ok: true, sid: `SM_mock_${++sends}` })) as never;

  // One account at a time: `zones[i]` is the account's zone at the i-th run.
  let n = 0;
  async function digests(zones: Array<string | null>, first = "2026-11-10T05:00:00Z"): Promise<Meta[]> {
    await db.execute(sql`DELETE FROM users`);
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
    await db.insert(users).values({ id, email: `digest${n}@example.test`, passwordHash: "x", timeZone: zones[0] });
    await db.insert(agentConfigs).values({ userId: id, ownerWhatsapp: "+15555550100", ownerDigestEnabled: true, instructions: "mock", greetingInstructions: "mock" });
    const t0 = Date.parse(first);
    const rows = [];
    for (let h = -72; h < zones.length * 24; h++) {
      rows.push({ userId: id, roomName: `r${n}-${h}`, durationSeconds: 60, createdAt: new Date(t0 + h * 3600_000 + 60_000) });
    }
    await db.insert(calls).values(rows);
    for (let i = 0; i < zones.length; i++) {
      await db.execute(sql`UPDATE users SET time_zone = ${zones[i]} WHERE id = ${id}`);
      const now = new Date(t0 + i * 24 * 3600_000 + 5_000);
      await runOwnerDigests(now);
      await runOwnerDigests(now); // a double tick
    }
    const out = (await db.execute(sql`SELECT metadata FROM events WHERE event = 'owner_digest_sent' AND user_id = ${id} ORDER BY created_at`)) as unknown as Array<{ metadata: Meta }>;
    return out.map((r) => r.metadata);
  }
  const days = (m: Meta[]) => m.map((x) => x.day.slice(8));
  const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i).padStart(2, "0"));
  const four = (z: string | null) => [z, z, z, z];

  const none = await digests(four(null));
  assert.deepEqual(days(none), run(9, 12));
  assert.deepEqual(Object.keys(none[0]).sort(), ["bookings", "calls", "day", "messages", "minutes", "sid", "transfers"], "no new key for Israel");
  assert.equal(none[0].calls, 24);
  const strip = (m: Meta[]) => m.map(({ sid: _sid, ...rest }) => rest);
  assert.deepEqual(strip(await digests(four("Asia/Jerusalem"))), strip(none), "Israel stored = no zone");

  for (const [zone, from] of [["America/New_York", 9], ["America/Los_Angeles", 8], ["Asia/Tokyo", 9], ["Pacific/Auckland", 9]] as const) {
    const m = await digests(four(zone));
    assert.deepEqual(days(m), run(from, from + 3), `${zone}: each day once`);
    assert.ok(m.every((x) => x.calls === 24 && x.timeZone === zone), `${zone}: whole local days`);
  }

  // The zone changes between two runs, both ways, near and far.
  const Z = ["Asia/Jerusalem", "America/New_York", "America/Los_Angeles", "Asia/Tokyo", "Pacific/Auckland"];
  for (const a of Z) for (const b of Z) {
    if (a === b) continue;
    const m = days(await digests([a, a, b, b]));
    assert.equal(new Set(m).size, m.length, `${a} → ${b}: no day twice (${m})`);
    assert.deepEqual([...m].sort(), run(Number(m[0]), 12 - (b === "America/Los_Angeles" ? 1 : 0)), `${a} → ${b}: no day missing`);
  }

  // The clock changes (US: 1 November 2026, 25 hours).
  const us = await digests(four("America/New_York"), "2026-11-01T05:00:00Z");
  assert.deepEqual(us.map((x) => [x.day.slice(5), x.calls]), [["10-31", 24], ["11-01", 25], ["11-02", 24], ["11-03", 24]]);
  assert.ok(sends > 0);
  console.log("ok: the owner's digest, each account's own day");
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
