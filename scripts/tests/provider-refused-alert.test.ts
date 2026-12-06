// A `realtime_provider_refused` agent event raises ONE critical admin alert
// per outage (state-based, then a daily reminder: the DB cases run in
// scripts/alert-ledger-claim-db.sh), holding no secret; a failed alert never
// fails the event ingestion (xAI incident 04/12/2026). Mock alert sender and
// an in-memory state store only.
import assert from "node:assert/strict";

// No database and no provider credentials in this process: nothing can be sent.
delete process.env.DATABASE_URL;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}
process.env.INTERNAL_SECRET = "test-internal-secret";

const FAKE_KEY = "xai-AbCdEf0123456789GhIjKlMnOpQrStUvWxYz0123456789abcdef";

async function main() {
  const { alertProviderRefused, providerRefusedKey, refusalFields, PROVIDER_REFUSED_EVENT } = await import(
    "../../lib/provider-refused-alert"
  );
  type AlertArgs = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];

  const T0 = Date.UTC(2026, 11, 4, 9, 31, 0);
  const sent: AlertArgs[] = [];
  // A mock ledger with alertAdmins' semantics: one send per key per dedupMs.
  const ledger = new Map<string, number>();
  const alert = async (a: AlertArgs, now: number) => {
    const last = ledger.get(a.key);
    if (last !== undefined && now - last < a.dedupMs) return false;
    ledger.set(a.key, now);
    sent.push(a);
    return true;
  };
  // An in-memory state store (the DB one is exercised in the DB suite).
  const states = new Map<string, unknown>();
  const store = {
    read: async (p: string) => (states.get(p) ?? null) as never,
    write: async (p: string, st: unknown) => void states.set(p, st),
    clear: async (p: string) => void states.delete(p),
  };
  const pendings = new Map<string, unknown>();
  const pending = {
    read: async (p: string) => (pendings.get(p) ?? null) as never,
    write: async (p: string, v: unknown) => void pendings.set(p, v),
    clear: async (p: string) => void pendings.delete(p),
  };
  const fire = (metadata: Record<string, unknown>, now: number, accountId: string | null = "acct-1") =>
    alertProviderRefused({ metadata, accountId }, { alert: (a) => alert(a, now), now: () => now, store, pending });

  const xai = { provider: "xai", status: 403, code: "permission-denied", reason: "team_blocked" };

  assert.equal(PROVIDER_REFUSED_EVENT, "realtime_provider_refused");

  // the event → exactly one critical alert, with provider / status / code / reason / account
  assert.equal(await fire(xai, T0), true);
  assert.equal(sent.length, 1);
  const a = sent[0]!;
  assert.equal(a.severity, "critical");
  assert.equal(a.key, "provider_refused:xai:2026-12-04T09");
  assert.equal(a.subject, "provider refused: xai permission-denied");
  for (const line of ["provider: xai", "status: 403", "code: permission-denied", "reason: team_blocked", "account: acct-1", "Check the provider's credits and key."]) {
    assert.ok(a.body.split("\n").includes(line), line);
  }

  // a second event within the hour → none
  assert.equal(await fire(xai, T0 + 60_000), false);
  assert.equal(await fire(xai, T0 + 28 * 60_000), false);
  assert.equal(sent.length, 1);

  // another provider → its own alert
  assert.equal(await fire({ provider: "openai", status: 401, code: "invalid_api_key", reason: "auth" }, T0 + 120_000), true);
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.key, "provider_refused:openai:2026-12-04T09");

  // a CALL refusal (no via) the next hour → xAI alerts again (state-based: a
  // call is news once no alert went out for an hour)
  assert.equal(await fire(xai, Date.UTC(2026, 11, 4, 10, 31, 0)), true);
  assert.equal(sent.at(-1)!.key, "provider_refused:xai:2026-12-04T10");

  // no code → the subject names the status; unknown provider bucketed
  assert.equal(await fire({ provider: "xai", status: 403, reason: "forbidden" }, Date.UTC(2026, 11, 4, 12)), true);
  assert.equal(sent.at(-1)!.subject, "provider refused: xai 403");
  assert.equal(providerRefusedKey("unknown", T0), "provider_refused:unknown:2026-12-04T09");

  // The provider is OURS (the metadata field), never parsed from the plugin's
  // text: the LiveKit plugin says "OpenAI Realtime API refused the connection: 403"
  // even for xAI (measured in prod, 2026-12-04 10:02 UTC). The alert's input has
  // no message at all, and an xAI handshake refusal (code none) is named xAI.
  {
    const before = sent.length;
    const handshake = { provider: "xai", status: 403, code: null, reason: "forbidden" };
    const pluginText = "OpenAI Realtime API refused the connection: 403";
    assert.equal(
      await alertProviderRefused(
        { metadata: handshake, accountId: "acct-1", message: pluginText } as unknown as Parameters<typeof alertProviderRefused>[0],
        { alert: (a) => alert(a, T0 + 5 * 3600_000), now: () => T0 + 5 * 3600_000, store, pending },
      ),
      true,
    );
    const h = sent[before]!;
    assert.equal(h.subject, "provider refused: xai 403");
    assert.ok(h.body.split("\n").includes("provider: xai"));
    assert.ok(h.body.split("\n").includes("code: none"));
    assert.doesNotMatch(`${h.subject}\n${h.body}`, /OpenAI/, "never the plugin's provider wording");
    assert.ok(h.body.includes("Check the provider's credits and key."));
  }

  // The worker's heartbeat probe (via: heartbeat_probe, every 5 min) is the
  // ONLY alert for a refused key (the monitor cron's « Model API key rejected »
  // is gone): one critical « provider refused » alert for the outage, however
  // many probes report it (state-based since the 30 h xAI block: no hourly repeat).
  {
    sent.length = 0;
    ledger.clear();
    states.clear();
    const probe = { provider: "openai", status: 401, code: "invalid_api_key", reason: "auth", via: "heartbeat_probe" };
    const H = Date.UTC(2026, 11, 5, 9, 0, 0);
    for (let i = 0; i < 12; i++) await fire(probe, H + i * 5 * 60_000);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.severity, "critical");
    assert.equal(sent[0]!.subject, "provider refused: openai invalid_api_key");
    assert.equal(sent[0]!.key, "provider_refused:openai:2026-12-05T09");
    assert.doesNotMatch(JSON.stringify(sent), /Model API key rejected/);
  }

  // the alert holds no secret: only whitelisted fields, re-sanitised
  sent.length = 0;
  ledger.clear();
  states.clear();
  await fire(
    {
      provider: "xai",
      status: 403,
      code: FAKE_KEY,
      reason: `team_blocked ${FAKE_KEY}`,
      apiKey: FAKE_KEY,
      authorization: `Bearer ${FAKE_KEY}`,
      rawBody: { key: FAKE_KEY },
    },
    T0,
  );
  assert.equal(sent.length, 1);
  const all = JSON.stringify(sent);
  assert.ok(!all.includes(FAKE_KEY.slice(0, 12)), "no key-shaped string in the alert");
  assert.doesNotMatch(all, /bearer/i);
  assert.deepEqual(refusalFields({ provider: "xai", status: 403, code: FAKE_KEY, reason: "x y" }), {
    provider: "xai",
    status: 403,
    code: null,
    reason: "unknown",
  });
  assert.deepEqual(refusalFields(undefined), { provider: "unknown", status: null, code: null, reason: "unknown" });

  // fail-open: a throwing alert sender → false, never a throw
  assert.equal(
    await alertProviderRefused(
      { metadata: xai, accountId: null },
      {
        alert: async () => {
          throw new Error("smtp down");
        },
        store,
        pending,
      },
    ),
    false,
  );

  // fail-open: a throwing state store → today's behaviour (the hourly alert), never a throw
  {
    const quiet = console.error;
    console.error = () => {};
    try {
      sent.length = 0;
      ledger.clear();
      const broken = {
        read: async () => {
          throw new Error("db down");
        },
        write: async () => {
          throw new Error("db down");
        },
        clear: async () => {
          throw new Error("db down");
        },
      };
      const probe = { ...xai, via: "heartbeat_probe" };
      const H = Date.UTC(2026, 11, 6, 9, 0, 0);
      for (let i = 0; i < 24; i++) {
        const now = H + i * 5 * 60_000;
        await alertProviderRefused({ metadata: probe, accountId: null }, { alert: (a) => alert(a, now), now: () => now, store: broken, pending });
      }
      assert.deepEqual(
        sent.map((a) => a.key),
        ["provider_refused:xai:2026-12-06T09", "provider_refused:xai:2026-12-06T10"],
      );
      // a write failing after the alert: the alert still counts, nothing thrown
      sent.length = 0;
      ledger.clear();
      const writeOnlyBroken = { ...store, write: broken.write };
      assert.equal(
        await alertProviderRefused({ metadata: xai, accountId: null }, { alert: (a) => alert(a, H), now: () => H, store: writeOnlyBroken, pending }),
        true,
      );
    } finally {
      console.error = quiet;
    }
  }

  // ingestion still answers as today, even with no DB and no alert channel
  const { POST } = await import("../../app/api/events/route");
  const { NextRequest } = await import("next/server");
  const post = (body: unknown, secret = "test-internal-secret") =>
    POST(
      new NextRequest("http://localhost/api/events", {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-secret": secret },
        body: JSON.stringify(body),
      }),
    );
  const quiet = console.error;
  console.error = () => {};
  try {
    const res = await post({
      source: "agent",
      event: "realtime_provider_refused",
      message: "Realtime provider xai refused: status 403, code permission-denied, reason team_blocked",
      level: "error",
      metadata: xai,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    const probeRes = await post({
      source: "agent",
      event: "realtime_provider_refused",
      message: "Realtime provider openai refused: status 401, code invalid_api_key, reason auth",
      level: "error",
      metadata: { provider: "openai", status: 401, code: "invalid_api_key", reason: "auth", via: "heartbeat_probe" },
    });
    assert.equal(probeRes.status, 200);
    assert.deepEqual(await probeRes.json(), { ok: true });
    assert.equal((await post({ source: "agent", event: "x", message: "y" }, "wrong")).status, 403);
    assert.equal((await post({ source: "agent", event: "realtime_provider_refused" })).status, 400);
  } finally {
    console.error = quiet;
  }

  console.log("ok   provider-refused-alert");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
