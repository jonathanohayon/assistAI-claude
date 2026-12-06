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

  // 2b. PROD SHAPE (lib/migration-equivalence.mjs): the three tags' ledger
  //     rows deleted, their columns present → NO alert; strictly per tag;
  //     a failed columns read never silences. Real journal, real columns
  //     read, the clock moved to a fresh UTC day per case (dedup per day).
  {
    setMigrationMonitorDepsForTests({ now: () => clock, alert });
    const SPECIAL = ["0014_add_personality_column", "0016_flashy_jamie_braddock", "0017_add_knowledge_box"];
    const special = SPECIAL.map((t) => JOURNAL.find((e) => e.tag === t)!);
    const unrelated = JOURNAL.find((e) => e.tag.startsWith("0030_"))!;
    const saved = (await db.execute(
      sql`select hash, created_at::text as c from drizzle.__drizzle_migrations where created_at in (${sql.join(
        [...special, unrelated].map((e) => sql`${e.when}`),
        sql`, `,
      )})`,
    )) as unknown as { hash: string; c: string }[];
    assert.equal(saved.length, 4);
    for (const e of special) await db.execute(sql`delete from drizzle.__drizzle_migrations where created_at = ${e.when}`);

    clock = T0 + 10 * DAY;
    let before = sent.length;
    let r = await tick();
    assert.deepEqual(r.migrationsNotApplied, [], "the three tags are equivalent");
    assert.equal(r.ok, true);
    assert.equal(sent.length, before, "no alert");
    console.log("ok: prod shape (3 ledger rows gone, columns present) → no alert");

    // One expected column dropped → 0016 alerts naming it; 0014 / 0017 stay silent.
    await db.execute(sql`alter table agent_configs drop column noise_reduction_level`);
    clock = T0 + 11 * DAY;
    before = sent.length;
    r = await tick();
    assert.deepEqual(r.migrationsNotApplied, ["0016_flashy_jamie_braddock"]);
    assert.equal(sent.length, before + 1);
    assert.match(sent[sent.length - 1].subject, /Migration NOT applied: 0016_flashy_jamie_braddock/);
    assert.match(sent[sent.length - 1].body, /agent_configs\.noise_reduction_level missing/);
    await db.execute(sql`alter table agent_configs add column noise_reduction_level integer default 8 not null`);
    console.log("ok: a dropped column → 0016 alerts naming it, 0014 / 0017 silent");

    // A wrong type → alert.
    await db.execute(sql`alter table agent_configs alter column personality drop default`);
    await db.execute(sql`alter table agent_configs alter column personality type text using personality::text`);
    clock = T0 + 12 * DAY;
    before = sent.length;
    r = await tick();
    assert.deepEqual(r.migrationsNotApplied, ["0014_add_personality_column"]);
    assert.equal(sent.length, before + 1);
    assert.match(sent[sent.length - 1].body, /agent_configs\.personality has type text, expected jsonb/);
    await db.execute(sql`alter table agent_configs alter column personality type jsonb using personality::jsonb`);
    await db.execute(sql`alter table agent_configs alter column personality set default '{}'::jsonb`);
    console.log("ok: a wrong type → alert");

    // A FOURTH, unrelated tag (no entry) missing → it alerts, the three stay silent.
    await db.execute(sql`delete from drizzle.__drizzle_migrations where created_at = ${unrelated.when}`);
    clock = T0 + 13 * DAY;
    before = sent.length;
    r = await tick();
    assert.deepEqual(r.migrationsNotApplied, [unrelated.tag]);
    assert.equal(sent.length, before + 1);
    assert.match(sent[sent.length - 1].subject, new RegExp(unrelated.tag));
    assert.doesNotMatch(sent[sent.length - 1].body, /equivalence/, "no entry: the body is as before");
    console.log(`ok: an unrelated tag (${unrelated.tag}, no entry) still alerts`);
    const s30 = saved.find((x) => x.c === String(unrelated.when))!;
    await db.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${s30.hash}, ${unrelated.when})`);

    // The columns read failing → the three tags alert (never silenced).
    setMigrationMonitorDepsForTests({
      now: () => clock,
      alert,
      columns: async () => {
        throw new Error("mock information_schema failure");
      },
    });
    clock = T0 + 14 * DAY;
    before = sent.length;
    r = await tick();
    assert.deepEqual(r.migrationsNotApplied, SPECIAL);
    assert.equal(sent.length, before + 3);
    for (const m of sent.slice(-3)) assert.match(m.body, /columns not verified/);
    console.log("ok: the information_schema read failing → the three tags alert");

    // Read-only: nothing re-inserted the three rows; restore them for the next steps.
    const left = (await db.execute(
      sql`select count(*)::int as n from drizzle.__drizzle_migrations where created_at in (${sql.join(special.map((e) => sql`${e.when}`), sql`, `)})`,
    )) as unknown as { n: number }[];
    assert.equal(left[0].n, 0, "no ledger write");
    for (const e of special) {
      const row = saved.find((x) => x.c === String(e.when))!;
      await db.execute(sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${row.hash}, ${e.when})`);
    }
    setMigrationMonitorDepsForTests({ now: () => clock, alert });
    assert.deepEqual((await tick()).migrationsNotApplied, [], "restored");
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
