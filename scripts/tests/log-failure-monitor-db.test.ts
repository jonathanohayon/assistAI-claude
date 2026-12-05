// logEvent SWALLOWS an events insert failure (lib/logger.ts); the failure is
// counted by event name (lib/log-failures.ts) and the monitor cron
// (GET /api/cron/monitor → runMonitorTick → lib/log-failure-monitor.ts)
// raises ONE warning a day per event name. Against a THROWAWAY Postgres,
// through the REAL logEvent, the REAL cron route and the REAL alertAdmins
// (its ledger included), only the senders and the clock injected:
//   1. a healthy run (inserts that succeed) → no warning;
//   2. a FORCED FK failure (an events row for a non-existent user id) →
//      counted under its event name → ONE warning naming the event and the
//      count, no payload / message / user id in it;
//   3. a second failure + tick the same day → no warning (deduped), counts reset;
//   4. the next UTC day → a new warning.
// Run it with:  bash scripts/log-failure-monitor-db.sh
// Only a 127.0.0.1/localhost URL; mock data only.

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

const url = process.env.LOG_FAILURE_MONITOR_DB_TEST_URL;
if (!url) {
  console.log("skip: log-failure-monitor DB checks (no LOG_FAILURE_MONITOR_DB_TEST_URL — see scripts/log-failure-monitor-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /RESEND|TWILIO|WHATSAPP|EMAIL_FROM|ADMIN_ALERT|ADMIN_EMAIL|ADMIN_PASSWORD/i.test(k))) {
  throw new Error("refusing to run with a provider env set");
}
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
// A random trial key generated here (never printed): the tick's trial-key
// check stays silent, so every alert in this run is the one under test.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");

// Fixed instants: 12:00 Israel (a warning is delivered), then the next day.
const T0 = Date.parse("2026-12-04T10:00:00.000Z");
const T1 = Date.parse("2026-12-04T10:05:00.000Z");
const T2 = Date.parse("2026-12-05T10:00:00.000Z");

const PAYLOAD_MARKER = "mock-payload-marker-7f3a";
const MESSAGE_MARKER = "mock-message-marker-9c1d";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const { logEvent } = await import("../../lib/logger");
  const { recordHeartbeat } = await import("../../lib/monitoring");
  const { setLogFailureMonitorDepsForTests } = await import("../../lib/log-failure-monitor");
  const { hasLogFailures } = await import("../../lib/log-failures");
  const { GET } = await import("../../app/api/cron/monitor/route");

  let clock = T0;
  const sent: { to: string; subject: string; body: string }[] = [];
  const whatsapp: string[] = [];
  const alert: typeof alertAdmins = (args) =>
    alertAdmins(args, {
      emailRecipients: async () => ["admin@example.com"],
      whatsappRecipients: async () => ["+972255500001"],
      sendEmail: async (to, msg) => {
        sent.push({ to, ...msg });
        return { ok: true };
      },
      sendWhatsApp: async (_to, text) => {
        whatsapp.push(text);
        return true;
      },
      now: () => clock,
    });
  setLogFailureMonitorDepsForTests({ now: () => clock, alert });

  const countEvents = async (name: string) => {
    const r = (await db.execute(sql`select count(*)::int as n from events where event = ${name}`)) as unknown;
    const rows = (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as { n: number }[];
    return Number(rows[0]?.n ?? 0);
  };

  // A fresh heartbeat with valid keys, a clean migrated DB, no trial rows:
  // the tick's other checks raise nothing (they use the real alertAdmins,
  // which must never be reached here).
  const tick = async () => {
    await recordHeartbeat({ agentName: "mock-agent", version: "mock", keys: { openai: "ok" } });
    const res = await GET(new NextRequest("http://localhost/api/cron/monitor", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; problem: string | null; migrationsNotApplied: string[] };
    assert.equal(body.ok, true, "the other checks still run and stay green");
    return body;
  };

  const quietErr = async <T>(fn: () => Promise<T>): Promise<T> => {
    const orig = console.error;
    console.error = () => {};
    try {
      return await fn();
    } finally {
      console.error = orig;
    }
  };

  // 1. A healthy run: the insert succeeds → nothing counted, no warning.
  {
    await logEvent({ source: "web", event: "mock_healthy_event", message: "mock ok", level: "info" });
    assert.equal(await countEvents("mock_healthy_event"), 1);
    assert.equal(hasLogFailures(), false);
    await tick();
    assert.equal(sent.length, 0);
    assert.equal(whatsapp.length, 0);
    assert.equal(await countEvents("admin_alert_sent"), 0, "no other alert from the tick");
    console.log("ok: healthy run → stored, no warning");
  }

  // 2. A FORCED FK failure: an events row for a user id that does not exist
  //    (an account deleted between the call and the log).
  const ghostUserId = randomUUID();
  {
    await quietErr(async () => {
      for (let i = 0; i < 3; i++) {
        await logEvent({
          source: "agent",
          event: "mock_orphan_event",
          message: MESSAGE_MARKER,
          level: "info",
          userId: ghostUserId,
          metadata: { marker: PAYLOAD_MARKER },
        });
      }
    });
    assert.equal(await countEvents("mock_orphan_event"), 0, "the insert really failed");
    assert.equal(hasLogFailures(), true, "counted");
    await tick();
    assert.equal(sent.length, 1, "ONE warning");
    const m = sent[0];
    assert.match(m.subject, /mock_orphan_event/);
    assert.match(m.body, /^3 events "mock_orphan_event" could not be stored in the last period\./);
    for (const text of [m.subject, m.body, ...whatsapp]) {
      assert.ok(!text.includes(ghostUserId), "no user id in the alert");
      assert.ok(!text.includes(PAYLOAD_MARKER), "no payload in the alert");
      assert.ok(!text.includes(MESSAGE_MARKER), "no message in the alert");
    }
    assert.equal(whatsapp.length, 1);
    assert.equal(hasLogFailures(), false, "reset after the report");
    // The real ledger (one app_settings row, key → last send) holds the day's key.
    const r = (await db.execute(sql`select value from app_settings where key = 'admin_alert_ledger'`)) as unknown;
    const rows = (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as { value: string }[];
    const ledger = JSON.parse(String(rows[0]?.value ?? "{}")) as Record<string, number>;
    assert.equal(ledger["log_insert_failed:mock_orphan_event:2026-12-04"], T0, "the dedup key is per event name per UTC day");
    console.log("ok: forced FK failure → ONE warning naming the event and the count, no payload / user id");
  }

  // 3. The same day: another failure + tick → deduped, and the counts reset.
  {
    clock = T1;
    await quietErr(() =>
      logEvent({ source: "agent", event: "mock_orphan_event", message: MESSAGE_MARKER, userId: ghostUserId }),
    );
    assert.equal(hasLogFailures(), true);
    await tick();
    assert.equal(sent.length, 1, "deduped: no second warning the same day");
    assert.equal(hasLogFailures(), false, "reset even when deduped");
    await tick();
    assert.equal(sent.length, 1, "nothing counted → nothing");
    console.log("ok: second tick the same day → none (deduped, reset)");
  }

  // 4. The next UTC day: a new warning, with the new count only.
  {
    clock = T2;
    await quietErr(async () => {
      for (let i = 0; i < 2; i++) {
        await logEvent({ source: "agent", event: "mock_orphan_event", message: MESSAGE_MARKER, userId: ghostUserId });
      }
    });
    await tick();
    assert.equal(sent.length, 2);
    assert.match(sent[1].body, /^2 events "mock_orphan_event"/);
    console.log("ok: next UTC day → a new warning");
  }

  setLogFailureMonitorDepsForTests(null);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
