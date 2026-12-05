// The monitor cron (GET /api/cron/monitor → runMonitorTick →
// lib/migration-monitor.ts) raises one CRITICAL admin alert per journal
// migration drizzle has not applied (its silent skip: an entry whose `when` is
// older than the last applied one), deduped per tag per UTC day; a clean DB
// raises none; the check is fail-open.
//
// Through the REAL cron route and the REAL alertAdmins (its ledger included),
// only the senders and the clock injected: nothing is ever sent. Needs a
// THROWAWAY Postgres migrated by scripts/migrate.mjs: run
//   bash scripts/migrate-log-db.sh
// which sets MIGRATION_MONITOR_DB_TEST_URL (127.0.0.1 only). Mock data only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const url = process.env.MIGRATION_MONITOR_DB_TEST_URL;
if (!url) {
  console.log("skip: migration-monitor DB checks (no MIGRATION_MONITOR_DB_TEST_URL — see scripts/migrate-log-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /RESEND|TWILIO|WHATSAPP|EMAIL_FROM|ADMIN_ALERT|ADMIN_EMAIL|ADMIN_PASSWORD/i.test(k))) {
  throw new Error("refusing to run with a provider env set");
}
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";

type Entry = { tag: string; when: number };
const JOURNAL: Entry[] = JSON.parse(readFileSync(join(ROOT, "drizzle/meta/_journal.json"), "utf8")).entries;
const DAY = 24 * 3600_000;
// Fixed instants (critical alerts ignore quiet hours anyway).
const T0 = Date.parse("2026-12-04T10:00:00.000Z");

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const { recordHeartbeat } = await import("../../lib/monitoring");
  const { migrationAlertKey, setMigrationMonitorDepsForTests } = await import("../../lib/migration-monitor");
  const { GET } = await import("../../app/api/cron/monitor/route");

  let clock = T0;
  const sent: { to: string; subject: string; body: string }[] = [];
  const alert: typeof alertAdmins = (args) =>
    alertAdmins(args, {
      emailRecipients: async () => ["admin@example.com"],
      whatsappRecipients: async () => [],
      sendEmail: async (to, msg) => {
        sent.push({ to, ...msg });
        return { ok: true };
      },
      sendWhatsApp: async () => true,
      now: () => clock,
    });
  setMigrationMonitorDepsForTests({ now: () => clock, alert });

  // A fresh heartbeat with valid keys: the tick's other checks raise nothing
  // (they use the real alertAdmins, which must never be reached here).
  const tick = async () => {
    await recordHeartbeat({ agentName: "mock-agent", version: "mock", keys: { openai: "ok" } });
    const res = await GET(new NextRequest("http://localhost/api/cron/monitor", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    assert.equal(res.status, 200);
    return (await res.json()) as { ok: boolean; problem: string | null; deadKeys: string[]; migrationsNotApplied: string[] };
  };

  // 1. Clean DB (every journal entry applied): no alert.
  {
    const r = await tick();
    assert.equal(r.problem, null);
    assert.deepEqual(r.migrationsNotApplied, []);
    assert.equal(r.ok, true);
    assert.equal(sent.length, 0);
    console.log("ok: clean DB → no migration alert, ok:true");
  }

  // 2. A journal with one entry whose `when` is OLDER than the last applied
  //    (drizzle would skip it forever): the alert names it, deduped per day.
  {
    const stale: Entry = { tag: "9999_mock_stale_probe", when: JOURNAL[0].when - 1000 };
    setMigrationMonitorDepsForTests({ now: () => clock, alert, journal: () => [...JOURNAL, stale] });
    const r = await tick();
    assert.deepEqual(r.migrationsNotApplied, [stale.tag]);
    assert.equal(r.ok, false);
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /Migration NOT applied: 9999_mock_stale_probe/);
    assert.match(sent[0].body, new RegExp(new Date(stale.when).toISOString().replace(/[.]/g, "\\.")));
    const r2 = await tick();
    assert.deepEqual(r2.migrationsNotApplied, [stale.tag], "still reported");
    assert.equal(sent.length, 1, "second run the same day: deduped");
    clock = T0 + DAY;
    await tick();
    assert.equal(sent.length, 2, "the next UTC day: alerted again");
    assert.notEqual(migrationAlertKey(stale.tag, T0), migrationAlertKey(stale.tag, T0 + DAY));
    console.log("ok: a stale-when journal entry → one critical alert naming it, deduped per tag per day");
  }

  // 3. A row missing from the bookkeeping table (the real bundled journal).
  {
    setMigrationMonitorDepsForTests({ now: () => clock, alert });
    const victim = JOURNAL[5];
    await db.execute(sql`delete from drizzle.__drizzle_migrations where created_at = ${victim.when}`);
    const before = sent.length;
    const r = await tick();
    assert.deepEqual(r.migrationsNotApplied, [victim.tag]);
    assert.equal(sent.length, before + 1);
    assert.match(sent[sent.length - 1].subject, new RegExp(victim.tag));
    console.log(`ok: a missing bookkeeping row → alert names ${victim.tag}`);
  }

  // 4. Fail-open: the read failing never fails the tick.
  {
    setMigrationMonitorDepsForTests({
      now: () => clock,
      alert,
      appliedMillis: async () => {
        throw new Error("mock read failure");
      },
    });
    const before = sent.length;
    const r = await tick();
    assert.deepEqual(r.migrationsNotApplied, []);
    assert.equal(sent.length, before);
    console.log("ok: a failing read → the tick still answers 200, no alert");
  }

  // 5. The seam is refused in production.
  {
    const env = process.env as Record<string, string | undefined>;
    const prev = env.NODE_ENV;
    env.NODE_ENV = "production";
    assert.throws(() => setMigrationMonitorDepsForTests(null), /refused in production/);
    env.NODE_ENV = prev;
    setMigrationMonitorDepsForTests(null);
  }

  console.log("ALL MIGRATION-MONITOR TESTS PASSED");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
