// M5: the receptionist serves its STORED voice behind RECEPTION_STORED_VOICE,
// on REAL rows (a THROWAWAY Postgres, scripts/fixtures/reception-stored-voice-seed.sql)
// through the REAL buildInboundConfig / routes:
//   A. THROW-INJECTION: the stored read throwing, switch on → status 200 and the
//      payload byte-equal to the switch-off payload, plus exactly ONE admin
//      event row for three calls (the live sink, deduped); switch off with the
//      read throwing → no event row (after the sensor saw one);
//   B. the voice PICKER (lib/voice/choice-load.ts callVoiceForChoice → inboundCallVoice)
//      = the call's served voice, every account, switch off and on;
//   C. the agent-state dry run (DRY_INBOUND_EFFECTS) serves the same voice as the call;
//   D. the OPENER: /api/agent/greeting-audio's voice (x-voice, on a cache HIT:
//      both candidate voices pre-seeded, never a render) = the call's served
//      voice (session.agent.voice.voiceId, and the payload's `voice` on the
//      account's own engine), every account, switch off and on; the drifted
//      account's opener moves marin → cedar only with the switch on;
//   E. VOX_ENGINE_CHOICE=on AND the switch on: a stored explicit engine does
//      not beat the product override (the engine readout first shown to see
//      the override); an unreadable stored voice raises the reader's
//      voice_contract_fallback ("reception_call").
// The payload snapshots main (pinned) vs branch off / on run in scripts/reception-stored-voice-db.sh.
// Plain `npm test` skips it. Run it with:  bash scripts/reception-stored-voice-db.sh
// Only a 127.0.0.1/localhost URL; mock data only; no provider key, no network.

import assert from "node:assert/strict";

const url = process.env.RECEPTION_STORED_VOICE_DB_TEST_URL;
if (!url) {
  console.log("skip: reception stored voice DB part (no RECEPTION_STORED_VOICE_DB_TEST_URL — see scripts/reception-stored-voice-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
// Never a provider call: the opener render throws before any socket without a key.
delete process.env.OPENAI_API_KEY;
delete process.env.RECEPTION_STORED_VOICE;
delete process.env.VOX_ENGINE_CHOICE;

// Nothing leaves the process.
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const id = (s: string) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const ACCOUNTS: Record<string, string> = {
  null: id("5a1"),
  warm: id("5a2"),
  dynamic: id("5a3"),
  calm: id("5a4"),
  pro: id("5a5"),
  drift: id("5a6"),
  unreadable: id("5a7"),
  "grok-fr-calm": id("5a8"),
  "grok-he-fallback": id("5a9"),
};
const PHONES: Record<string, string> = Object.fromEntries(Object.keys(ACCOUNTS).map((k, i) => [k, `+155500005${11 + i}`]));
const ENGINE_DRIFT = id("5aa");

type Payload = Record<string, unknown> & {
  voice?: string;
  realtimeProvider?: string;
  model?: string;
  voiceConfig?: Record<string, unknown> & { engine?: string; voiceId?: string };
  session?: { agent?: { voice?: { voiceId?: string } } };
};

function setSwitch(env: { stored: boolean; engineChoice?: boolean }) {
  if (env.stored) process.env.RECEPTION_STORED_VOICE = "on";
  else delete process.env.RECEPTION_STORED_VOICE;
  if (env.engineChoice) process.env.VOX_ENGINE_CHOICE = "on";
  else delete process.env.VOX_ENGINE_CHOICE;
}

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS, LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  const { callVoiceForChoice, choiceEngineDeps } = await import("../../lib/voice/choice-load");
  const { RECEPTION_STORED_FAILED_EVENT, RECEPTION_STORED_WHERE, receptionStoredHooks } = await import("../../lib/voice/reception-stored-voice");
  const { setVoiceContractFallbackSink } = await import("../../lib/voice/read");
  const { buildOpenerText, openerHash } = await import("../../lib/opener");
  const { effectiveGreeting } = await import("../../lib/ai-disclosure");
  const { putGreetingAudio } = await import("../../lib/greeting-audio-storage");
  const session = await import("../../app/api/agent/session-config/route");
  const opener = await import("../../app/api/agent/greeting-audio/route");
  // The picker's fail-open alert is never sent from a test.
  choiceEngineDeps.alert = async () => true;

  const H = { "x-internal-secret": process.env.INTERNAL_SECRET ?? "" };
  assert.ok(H["x-internal-secret"], "INTERNAL_SECRET is set (mock)");
  const mask = (t: string) => t.replace(/"updatedAt":"[^"]+"/g, '"updatedAt":"*"');
  type Fx = typeof LIVE_INBOUND_EFFECTS;
  const quiet: Fx = { ...LIVE_INBOUND_EFFECTS, alertAdmins: async () => false, logEvent: async () => {} };
  const inbound = async (userId: string, fx: Fx = quiet) => {
    const res = await buildInboundConfig(new URLSearchParams(`userId=${userId}`), fx);
    return { status: res.status, text: mask(await res.text()) };
  };
  const payload = async (userId: string, fx: Fx = quiet): Promise<Payload> => {
    const r = await inbound(userId, fx);
    assert.equal(r.status, 200, `${userId}: the config builds`);
    return JSON.parse(r.text) as Payload;
  };
  const sessionPayload = async (userId: string): Promise<Payload> => {
    const res = await session.GET(new NextRequest(`http://localhost/x?origin=web&userId=${userId}`, { headers: H }));
    assert.equal(res.status, 200);
    return (await res.json()) as Payload;
  };
  const configRow = async (userId: string) => {
    const { agentConfigs, users } = await import("../../lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const [r] = await db.select({ config: agentConfigs, user: users }).from(agentConfigs).innerJoin(users, eq(users.id, agentConfigs.userId)).where(eq(agentConfigs.userId, userId));
    return r;
  };
  const eventCount = async (userId: string) => {
    const rows = (await db.execute(sql`SELECT count(*)::int AS n FROM events WHERE event = ${RECEPTION_STORED_FAILED_EVENT} AND user_id = ${userId}`)) as unknown as Array<{ n: number }>;
    return rows[0].n;
  };
  const settle = async (userId: string, want: number) => {
    for (let i = 0; i < 40 && (await eventCount(userId)) < want; i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 300)); // any late duplicate would land now
    return eventCount(userId);
  };
  const throwing = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = receptionStoredHooks.read;
    receptionStoredHooks.read = () => {
      throw new TypeError("injected");
    };
    try {
      return await fn();
    } finally {
      receptionStoredHooks.read = prev;
    }
  };

  // ── A. Throw-injection through the real buildInboundConfig ─────────────
  {
    const dyn = ACCOUNTS.dynamic;
    setSwitch({ stored: false });
    const today = await inbound(dyn);
    assert.equal(today.status, 200);
    setSwitch({ stored: true });
    const served = await inbound(dyn);
    assert.notEqual(served.text, today.text, "sensor: with the switch on and no throw, this account's payload DOES change");
    const thrown = await throwing(async () => [await inbound(dyn), await inbound(dyn), await inbound(dyn)]);
    for (const r of thrown) {
      assert.equal(r.status, 200, "a throw never fails the config");
      assert.equal(r.text, today.text, "a throw → today's payload, byte for byte");
    }
    assert.equal(await settle(dyn, 1), 1, "ONE admin event row for three throwing calls (the sensor: the capture sees a real one)");
    const [ev] = (await db.execute(sql`SELECT metadata, message FROM events WHERE event = ${RECEPTION_STORED_FAILED_EVENT} AND user_id = ${dyn}`)) as unknown as Array<{ metadata: Record<string, unknown>; message: string }>;
    assert.equal(ev.metadata.error, "TypeError", "the error class only");
    assert.ok(!JSON.stringify(ev).includes("injected"), "never the error's message");
    // Absence, now that the capture is proven: switch off, the read throwing → never reached, no row.
    const pro = ACCOUNTS.pro;
    setSwitch({ stored: false });
    const offThrown = await throwing(() => inbound(pro));
    assert.equal(offThrown.status, 200);
    assert.equal(await settle(pro, 0), 0, "switch off: the stored read never runs (no event)");
  }
  console.log("ok: A. throw-injection: today's payload byte for byte + ONE deduped admin event; off → none");

  // ── B + C. The picker and the dry run serve the call's voice ───────────
  for (const stored of [false, true]) {
    setSwitch({ stored });
    for (const [name, userId] of Object.entries(ACCOUNTS)) {
      const p = await payload(userId);
      const { config } = await configRow(userId);
      const picker = await callVoiceForChoice({ ...config, userId }, null);
      assert.deepEqual(JSON.parse(JSON.stringify(picker)), p.voiceConfig, `${name} (switch ${stored ? "on" : "off"}): the picker's voice = the call's`);
      const dry = await payload(userId, { ...DRY_INBOUND_EFFECTS });
      for (const k of ["voice", "speed", "voiceProfile", "voiceConfig", "realtimeProvider", "model", "noiseReductionLevel"]) {
        assert.deepEqual(dry[k], p[k], `${name} (switch ${stored ? "on" : "off"}): the dry run's ${k} = the call's`);
      }
    }
  }
  console.log("ok: B. the picker = the call, every account, off and on");
  console.log("ok: C. the agent-state dry run = the call");

  // ── D. The opener's voice = the call's served voice ────────────────────
  {
    // Declared provoked state: greeting_audio cache rows for BOTH candidate voices
    // (marin, cedar) of every account, distinct bytes, so the route always HITS.
    for (const [name, userId] of Object.entries(ACCOUNTS)) {
      const { config, user } = await configRow(userId);
      const language = config.primaryLanguage ?? "fr";
      const text = buildOpenerText(effectiveGreeting(config, user.displayName ?? ""), language);
      assert.ok(text, `${name}: an opener text`);
      for (const voice of ["marin", "cedar"]) {
        await putGreetingAudio({ userId, textHash: openerHash(text), voice, language }, Buffer.from(`${name}:${voice}`), 24000);
      }
    }
    const openerVoice = async (phone: string) => {
      const res = await opener.GET(new NextRequest(`http://localhost/api/agent/greeting-audio?phone=${encodeURIComponent(phone)}`, { headers: H }));
      assert.equal(res.status, 200, `${phone}: a cache hit (never a render)`);
      return res.headers.get("x-voice");
    };
    const seen: Record<string, string> = {};
    for (const stored of [false, true]) {
      setSwitch({ stored });
      for (const [name, userId] of Object.entries(ACCOUNTS)) {
        const v = await openerVoice(PHONES[name]);
        const s = await sessionPayload(userId);
        const label = `${name} (switch ${stored ? "on" : "off"})`;
        assert.equal(v, s.session?.agent?.voice?.voiceId, `${label}: the opener's voice = the served voice`);
        // On the account's own engine, the call's legacy voice field too (the Grok + he account runs on the fallback engine).
        if (name !== "grok-he-fallback") assert.equal(v, s.voice, `${label}: the opener's voice = the payload's voice`);
        seen[`${name}:${stored}`] = v ?? "";
      }
    }
    assert.deepEqual([seen["drift:false"], seen["drift:true"]], ["marin", "cedar"], "the drifted account's opener follows the switch");
    for (const name of Object.keys(ACCOUNTS)) {
      if (name !== "drift") assert.equal(seen[`${name}:true`], seen[`${name}:false`], `${name}: the opener's voice is unchanged`);
    }
  }
  console.log("ok: D. the opener's voice = the call's served voice, every account, off and on (drift: marin → cedar only on)");

  // ── E. VOX_ENGINE_CHOICE × the product override; the reader's event ────
  {
    const engineDeps = {
      overrides: async () => ({ ...noEngineOverrides(), reception: { engine: "gemini" as const, model: null } }),
      entitled: async () => ["reception" as const],
    };
    setSwitch({ stored: false });
    const none = await payload(ENGINE_DRIFT);
    const today = await payload(ENGINE_DRIFT, { ...quiet, engineDeps });
    assert.equal(none.realtimeProvider, "openai", "sensor: without the override, OpenAI");
    assert.equal(today.realtimeProvider, "gemini", "sensor: the override moves the call (the readout sees it)");
    setSwitch({ stored: true, engineChoice: true });
    const both = await payload(ENGINE_DRIFT, { ...quiet, engineDeps });
    for (const k of ["realtimeProvider", "model"] as const) assert.equal(both[k], today[k], `both switches on: ${k} unchanged`);
    assert.equal(both.voiceConfig?.engine, today.voiceConfig?.engine, "both switches on: the served engine unchanged");

    const fallbacks: Array<{ reason: string; where: string }> = [];
    const restore = setVoiceContractFallbackSink((e) => fallbacks.push(e));
    try {
      // Presence first (the capture sees the reader's event), then the absence.
      setSwitch({ stored: true });
      await payload(ACCOUNTS.unreadable);
      assert.ok(fallbacks.length >= 1 && fallbacks.every((e) => e.reason === "unreadable" && e.where === RECEPTION_STORED_WHERE), "switch on: the reader's own event");
      fallbacks.length = 0;
      setSwitch({ stored: false });
      await payload(ACCOUNTS.unreadable);
      assert.equal(fallbacks.length, 0, "switch off: the stored voice is not read");
    } finally {
      restore();
    }
  }
  setSwitch({ stored: false });
  console.log("ok: E. VOX_ENGINE_CHOICE on cannot beat the product override for the receptionist; unreadable → the reader's event");
  console.log("ALL RECEPTION-STORED-VOICE DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
