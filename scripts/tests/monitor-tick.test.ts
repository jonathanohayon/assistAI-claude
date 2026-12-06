// One alert per provider-key incident: the monitor cron (runMonitorTick) no
// longer raises « Model API key rejected » from the heartbeat's `keys` state;
// the heartbeat probe's `realtime_provider_refused` event raises the one
// « provider refused » alert (scripts/tests/provider-refused-alert.test.ts).
// The stale-heartbeat alert is unchanged. Mock sender and heartbeat only.
import assert from "node:assert/strict";

// No database and no alert channel in this process: nothing can be sent.
delete process.env.DATABASE_URL;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}
process.env.INTERNAL_SECRET = "test-internal-secret";

async function main() {
  const { runMonitorTick } = await import("../../lib/monitoring");
  const { HEARTBEAT_STALE_MS } = await import("../../lib/monitoring-rules");
  type AlertArgs = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];
  type Hb = import("../../lib/monitoring-rules").WorkerHeartbeat;

  const NOW = Date.UTC(2026, 11, 5, 9, 0, 0);
  const tick = async (hb: Hb | null) => {
    const sent: AlertArgs[] = [];
    const r = await runMonitorTick(NOW, {
      readHeartbeat: async () => hb,
      alert: async (a) => {
        sent.push(a);
        return true;
      },
      deliverRecoveries: async () => 0,
    });
    return { r, sent };
  };
  const allRejected = { openai: "invalid", gemini: "invalid", xai: "invalid" } as const;

  // a fresh heartbeat whose keys say every provider is rejected → no alert at all
  {
    const { r, sent } = await tick({ at: NOW - 60_000, agentName: "a", version: "1", keys: allRejected });
    assert.deepEqual(sent, []);
    assert.equal(r.problem, null);
    assert.equal("deadKeys" in r, false);
  }

  // a stale heartbeat with rejected keys → exactly the stale alert, never « Model API key rejected »
  {
    const { r, sent } = await tick({ at: NOW - HEARTBEAT_STALE_MS - 60_000, agentName: "a", version: "1", keys: allRejected });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.key, "worker_heartbeat_stale");
    assert.equal(sent[0]!.subject, "Voice agent DOWN: no worker heartbeat");
    assert.equal(sent[0]!.severity, "critical");
    assert.equal(sent[0]!.dedupMs, 3600_000);
    assert.match(r.problem ?? "", /No worker heartbeat for 13 min/);
    assert.doesNotMatch(JSON.stringify(sent), /Model API key rejected|model_key_invalid/);
  }

  // no heartbeat ever → the stale alert still goes out
  {
    const { sent } = await tick(null);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.key, "worker_heartbeat_stale");
  }

  // the deferred « OK again » delivery (lib/provider-refused-alert.ts) runs on
  // every tick with the tick's clock and sender; a failure never stops the tick
  {
    const calls: number[] = [];
    const r = await runMonitorTick(NOW, {
      readHeartbeat: async () => ({ at: NOW - 60_000, agentName: "a", version: "1" }),
      alert: async () => true,
      deliverRecoveries: async (now) => {
        calls.push(now);
        return 1;
      },
    });
    assert.deepEqual(calls, [NOW]);
    assert.equal(r.recoveriesSent, 1);
    const failed = await runMonitorTick(NOW, {
      readHeartbeat: async () => ({ at: NOW - 60_000, agentName: "a", version: "1" }),
      alert: async () => true,
      deliverRecoveries: async () => {
        throw new Error("db down");
      },
    });
    assert.equal(failed.recoveriesSent, 0);
    assert.equal(failed.problem, null);
  }

  // through the real cron route (no DB: no heartbeat, the alert fails open):
  // 200, and the response no longer carries a dead-key list
  {
    const { GET } = await import("../../app/api/cron/monitor/route");
    const { NextRequest } = await import("next/server");
    const quiet = console.error;
    console.error = () => {};
    try {
      const res = await GET(
        new NextRequest("http://localhost/api/cron/monitor", { headers: { "x-internal-secret": "test-internal-secret" } }),
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.ok, false);
      assert.match(String(body.problem), /never sent a heartbeat/);
      assert.equal("deadKeys" in body, false);
      const denied = await GET(new NextRequest("http://localhost/api/cron/monitor", { headers: { "x-internal-secret": "wrong" } }));
      assert.notEqual(denied.status, 200);
    } finally {
      console.error = quiet;
    }
  }

  console.log("ok   monitor-tick");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
