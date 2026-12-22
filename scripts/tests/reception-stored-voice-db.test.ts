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
//   D. the OPENER: /api/agent/greeting-audio (on a cache HIT: both candidate
//      voices pre-seeded, never a render) plays ONLY on an OpenAI-served call
//      and then in the call's voice; otherwise 204 (#618), every account,
//      switch off and on; the drifted account's opener moves marin → cedar
//      only with the switch on (keyed on the voice the call speaks);
//   E. VOX_ENGINE_CHOICE=on AND the switch on: a stored explicit engine does
//      not beat the product override (the engine readout first shown to see
//      the override); an unreadable stored voice raises the reader's
//      voice_contract_fallback ("reception_call");
//   F. (VP Q1) a connector on the dialed number WITHOUT its own voice follows
//      the account's voice: the STORED one with the switch on (the route first
//      shown to BE the connector's);
//   G. (VP Q2) the STYLED opener through the real route, renders FAKED (never
//      a real one): the styled render THROWING → the neutral opener is
//      rendered and served, the call still builds; a styled render carries the
//      call's style words + speed and is then served; switch off → the neutral
//      opener and no render at all;
//   H. (VP 09/12) the styled opener ONLY on an OpenAI-served call, through the
//      real route, gated by #618's openerPlayable (ONE rule): a Grok + he calm
//      account (falls back to OpenAI, same voice) asks for the styled render
//      (the probe); the Grok fr calm account (Grok-served) gets NO opener
//      (204) even with a styled row cached at its key, and nothing renders;
//   I. THE TRAP (VP): a drifted account, switch on, ONLY its column-voice
//      (marin) neutral row cached → 204, never the marin audio (probe: off, the
//      same row IS served); after the cedar render → 200 cedar. The oracle
//      (D) asserts on the ROW RETURNED (voice header + bytes), not the key asked.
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
const GROK_HE_CALM = id("5ac"); // +15550000521, OpenAI-served (the Hebrew fallback)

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
  const { companyName } = await import("../../lib/business");
  const { getGreetingAudio, putGreetingAudio } = await import("../../lib/greeting-audio-storage");
  const { openerDeps, openerCacheHash, openerNeutralHash } = await import("../../lib/greeting-opener");
  const { receptionistOpenerVoice } = await import("../../lib/voice/reception-stored-voice");
  const { mapOpenAI, resolveVoiceProfile } = await import("tamara-voice/engine");
  const session = await import("../../app/api/agent/session-config/route");
  const opener = await import("../../app/api/agent/greeting-audio/route");
  // The picker's fail-open alert is never sent from a test.
  choiceEngineDeps.alert = async () => true;
  // NEVER a real render: every render goes to this fake (default: throws), recorded.
  const renders: Array<{ voice: string; tone?: string; speed?: number }> = [];
  let renderImpl: (o: { tone?: string }) => Promise<{ pcm: Buffer; sampleRate: number }> = async () => {
    throw new Error("test: no render");
  };
  openerDeps.render = async (o) => {
    renders.push({ voice: o.voice, ...(o.tone !== undefined ? { tone: o.tone } : {}), ...(o.speed !== undefined ? { speed: o.speed } : {}) });
    return renderImpl(o);
  };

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
      const { config } = await configRow(userId);
      const language = config.primaryLanguage ?? "fr";
      const text = buildOpenerText(effectiveGreeting(config, companyName(config.business)), language);
      assert.ok(text, `${name}: an opener text`);
      for (const voice of ["marin", "cedar"]) {
        await putGreetingAudio({ userId, textHash: openerHash(text), voice, language }, Buffer.from(`${name}:${voice}`), 24000);
      }
    }
    const openerAt = async (phone: string) => {
      const res = await opener.GET(new NextRequest(`http://localhost/api/agent/greeting-audio?phone=${encodeURIComponent(phone)}`, { headers: H }));
      return { status: res.status, voice: res.headers.get("x-voice"), body: Buffer.from(await res.arrayBuffer()).toString() };
    };
    const seen: Record<string, string> = {};
    const speeds: Record<string, number> = {};
    for (const stored of [false, true]) {
      setSwitch({ stored });
      for (const [name, userId] of Object.entries(ACCOUNTS)) {
        const o = await openerAt(PHONES[name]);
        const s = await sessionPayload(userId);
        const label = `${name} (switch ${stored ? "on" : "off"})`;
        const served = { engine: s.realtimeProvider, voice: s.voice };
        if (o.status === 200) {
          // Played (#618's openerPlayable): an OpenAI-served call speaking the opener's voice.
          assert.equal(served.engine, "openai", `${label}: played only on an OpenAI-served call`);
          // The ORACLE: on the ROW ACTUALLY RETURNED (its voice header AND its bytes, seeded "<account>:<voice>"), never the key asked.
          assert.equal(o.voice, served.voice, `${label}: the returned row's voice = the call's voice`);
          assert.equal(o.body, `${name}:${served.voice}`, `${label}: the returned row's audio is the call's voice's`);
          assert.equal(o.voice, s.session?.agent?.voice?.voiceId, `${label}: = the served agent voice`);
        } else {
          assert.equal(o.status, 204, `${label}: 200 or 204 only`);
          // Not played: the call is not on OpenAI, or speaks another voice (the model greets), OR
          // (the fallback rule: an opener is served only if it was rendered at the speed the call
          // will speak) the call's speed is not 1 AND no row exists AT THAT SPEED. Nothing broader.
          const { config } = await configRow(userId);
          const ov = receptionistOpenerVoice(config);
          const notPlayable = served.engine !== "openai" || served.voice !== ov.voice;
          if (!notPlayable) {
            assert.notEqual(ov.speed, 1, `${label}: a playable call answers 204 only at a non-1 speed`);
            const language = config.primaryLanguage ?? "fr";
            const text = buildOpenerText(effectiveGreeting(config, companyName(config.business)), language);
            const atSpeed = [openerNeutralHash(text, ov.speed), ...(ov.style ? [openerCacheHash(text, ov.style)] : [])];
            for (const textHash of atSpeed) {
              assert.equal(await getGreetingAudio({ userId, textHash, voice: ov.voice, language }), null, `${label}: 204 only when NO row exists at the call's speed ${ov.speed}`);
            }
          }
        }
        speeds[`${name}:${stored}`] = receptionistOpenerVoice((await configRow(userId)).config).speed;
        seen[`${name}:${stored}`] = `${o.status}:${o.voice ?? ""}`;
      }
    }
    // Sensors (the 200 branch above really ran): OpenAI accounts are played, the Grok fr one is not.
    for (const name of ["null", "warm", "dynamic", "drift"]) assert.ok(seen[`${name}:false`].startsWith("200:"), `${name}: played (off)`);
    assert.ok(seen["grok-fr-calm:false"].startsWith("204"), "Grok-served: not played (#618)");
    assert.deepEqual([seen["drift:false"], seen["drift:true"]], ["200:marin", "200:cedar"], "the drifted account's opener follows the voice the call speaks");
    // The dynamic account, switch on: its call speaks the FAST stop on OpenAI (voice v2: 1.05,
    // tamara-voice OPENAI_SPEED_BY_STOP[3]; was the 1.08 style factor) and only the 1.0 neutral row is
    // seeded, so it answers 204: the 1.0 row is NEVER served at 1.05 (explicit, not excluded).
    assert.equal(speeds["dynamic:false"], 1, "dynamic, switch off: the columns' speed 1");
    assert.equal(speeds["dynamic:true"], 1.05, "dynamic, switch on: the call's speed 1.05 (the fast stop)");
    assert.equal(seen["dynamic:true"], "204:", "dynamic, switch on: 204, the 1.0 row is never served at 1.05");
    // A speed-1 account keeps today's row, byte-identical (the 200 branch checked its bytes).
    assert.equal(speeds["warm:true"], 1, "warm, switch on: speed 1");
    assert.ok(seen["warm:true"].startsWith("200:"), "warm, switch on: today's row served");
    for (const name of Object.keys(ACCOUNTS)) {
      if (name === "drift") continue;
      const playedOff = seen[`${name}:false`].startsWith("200:");
      if (playedOff && speeds[`${name}:true`] !== 1) {
        // Switch on moves this account's call off speed 1 (its stored style), and only the 1.0 row is
        // seeded: 204, by the fallback rule (the per-row check above proved no row exists at that speed).
        assert.equal(seen[`${name}:true`], "204:", `${name}: switch on at speed ${speeds[`${name}:true`]} → 204, never the 1.0 row`);
      } else {
        assert.equal(seen[`${name}:true`], seen[`${name}:false`], `${name}: the opener's status + voice unchanged`);
      }
    }
    // Sensor: the rule's branch really ran (at least the dynamic account took it).
    assert.ok(Object.keys(ACCOUNTS).some((n) => n !== "drift" && seen[`${n}:false`].startsWith("200:") && speeds[`${n}:true`] !== 1), "a speed-change account was exercised");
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

  // ── F. A connector without its own voice follows the account's voice ──
  {
    assert.equal(process.env.CLIENT_AGENT, "all", "the .sh sets CLIENT_AGENT=all (connector routing on)");
    const phoneCall = async () => {
      const res = await buildInboundConfig(new URLSearchParams("phone=+15550000520&caller=+15550000999"), quiet);
      assert.equal(res.status, 200);
      return JSON.parse(mask(await res.text())) as Payload & { clientAgent?: { url?: string } };
    };
    setSwitch({ stored: false });
    const off = await phoneCall();
    assert.equal(off.clientAgent?.url, "https://93.184.215.14/hook", "sensor: the call IS routed to the connector");
    setSwitch({ stored: true });
    const on = await phoneCall();
    assert.equal(on.clientAgent?.url, "https://93.184.215.14/hook");
    const changed = (a: unknown, b: unknown, p = ""): string[] => {
      if (JSON.stringify(a) === JSON.stringify(b)) return [];
      const o = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
      if (o(a) && o(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((k) => changed(a[k], b[k], p ? `${p}.${k}` : k));
      return [p || "<root>"];
    };
    // Voice v2: the dynamic preset is served as its pace stop (fast), no longer as a speed factor.
    assert.deepEqual(changed(off, on), ["voiceConfig.style", "voiceProfile.pace", "voiceProfile.speakingStyle"], "the account's stored dynamic style, exactly");
    setSwitch({ stored: false });
  }
  console.log("ok: F. a connector without its own voice follows the account's STORED voice (switch on)");

  // ── G. The styled opener, through the real route (renders faked) ───────
  {
    const calm = ACCOUNTS.calm;
    const phone = PHONES.calm;
    const get = () => opener.GET(new NextRequest(`http://localhost/api/agent/greeting-audio?phone=${encodeURIComponent(phone)}`, { headers: H }));
    const rowsOf = async () => (await db.execute(sql`SELECT text_hash, voice FROM greeting_audio WHERE user_id = ${calm}`)) as unknown as Array<{ text_hash: string }>;
    const until = async (n: number) => {
      for (let i = 0; i < 60 && (await rowsOf()).length < n; i++) await new Promise((r) => setTimeout(r, 50));
      return (await rowsOf()).length;
    };
    // Sensor: the render capture sees a real (faked) styled render: section D's non-warm misses asked for one.
    assert.ok(renders.some((r) => r.tone), "sensor: the render capture saw a styled render request");
    // Declared provoked state: the calm account's cached openers deleted.
    await db.execute(sql`DELETE FROM greeting_audio WHERE user_id = ${calm}`);
    setSwitch({ stored: true });
    const callOn = await payload(calm);
    // 1. The styled render THROWS → the neutral render (the existing one), then the neutral opener is served.
    renders.length = 0;
    renderImpl = async (o) => {
      if (o.tone) throw new Error("injected styled failure");
      return { pcm: Buffer.from("fake-neutral"), sampleRate: 24000 };
    };
    assert.equal((await get()).status, 204, "nothing cached yet: 204 (the model greeting, as on any miss)");
    assert.equal(await until(1), 1, "the styled failure fell back to ONE neutral render");
    assert.deepEqual(renders.map((r) => Boolean(r.tone)), [true, false], "styled tried, then neutral");
    const neutral = await get();
    assert.equal(neutral.status, 200, "the neutral opener is served");
    assert.equal(Buffer.from(await neutral.arrayBuffer()).toString(), "fake-neutral");
    assert.equal((await inbound(calm)).status, 200, "the call proceeds");
    // 2. A styled render that works: the call's style words + speed, then served.
    renders.length = 0;
    renderImpl = async (o) => ({ pcm: Buffer.from(o.tone ? "fake-styled" : "fake-neutral"), sampleRate: 24000 });
    const meanwhile = await get();
    assert.equal(Buffer.from(await meanwhile.arrayBuffer()).toString(), "fake-neutral", "a styled miss serves the cached neutral opener meanwhile");
    assert.equal(await until(2), 2, "the styled audio is cached under its own key");
    assert.equal(renders.length, 1);
    const speakingStyle = (callOn.voiceProfile as { speakingStyle: string }).speakingStyle;
    assert.ok(renders[0].tone && speakingStyle.startsWith(renders[0].tone), "the opener's style words = the call's");
    // Voice v2: the payload's `speed` is the BASE speed (1) and the calm preset travels as
    // voiceProfile.pace (slow). The speed the caller HEARS is the worker's OpenAI speed, computed
    // exactly as the worker does (worker main 7fa81a7, agent.ts:671-685
    //   const profile = resolveVoiceProfile(cfg.voiceProfile);
    //   const mapCtx = { model: cfg.model, speed: cfg.speed, primaryLanguage: cfg.primaryLanguage, webhookMode, … };
    // then src/openai-session-options.ts:28,38
    //   const oaMapped = mapOpenAI(input.profile, { ...input.mapCtx, model: input.model }); … speed: oaMapped.speed,
    // ): the opener renders at THAT effective speed, so the greeting and the call sound the same.
    assert.equal(callOn.realtimeProvider, "openai", "the calm account is OpenAI-served (the opener's only engine)");
    const callSpeaks = mapOpenAI(resolveVoiceProfile(callOn.voiceProfile), {
      model: callOn.model as string,
      speed: callOn.speed as number,
      primaryLanguage: (callOn.primaryLanguage as string | null) ?? null,
      webhookMode: false,
    }).speed;
    assert.notEqual(callSpeaks, callOn.speed, "sensor: the effective speed is NOT the payload's base speed (the calm stop applies)");
    assert.equal(renders[0].speed, callSpeaks, "the opener's speed = the call's EFFECTIVE speed (the worker's mapOpenAI)");
    const styled = await get();
    assert.equal(Buffer.from(await styled.arrayBuffer()).toString(), "fake-styled", "the styled opener is served");
    // 3. Switch off: the call speaks at speed 1 (the columns), but the only neutral row was rendered
    // at the switch-on call's speed (the fallback render above). By the fallback rule that row is NOT
    // served: 204, ONE neutral render at speed 1 (no speed field: today's key), then that row is served.
    setSwitch({ stored: false });
    renders.length = 0;
    const off = await get();
    assert.equal(off.status, 204, "switch off: no row at speed 1 yet → 204, never the row rendered at the other speed");
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(renders.length, 1, "switch off: ONE render");
    assert.equal(renders[0].tone, undefined, "switch off: a neutral render");
    assert.equal(renders[0].speed, undefined, "switch off: at speed 1 (no speed field: today's render options)");
    const offAfter = await get();
    assert.equal(Buffer.from(await offAfter.arrayBuffer()).toString(), "fake-neutral", "switch off: then the speed-1 neutral opener (today's key)");
  }
  console.log("ok: G. styled opener: a failing styled render → the neutral opener at the call's speed; a styled render carries the call's words + speed; off → 204 then ONE speed-1 neutral render (the other-speed row never served)");
  // ── H. Styled only when OpenAI-served ──────────────────────────────────
  {
    const getOpener = (phone: string) => opener.GET(new NextRequest(`http://localhost/api/agent/greeting-audio?phone=${encodeURIComponent(phone)}`, { headers: H }));
    const keyParts = async (userId: string) => {
      const { config } = await configRow(userId);
      const language = config.primaryLanguage ?? "fr";
      const text = buildOpenerText(effectiveGreeting(config, companyName(config.business)), language);
      return { config, language, text };
    };
    setSwitch({ stored: true });
    renderImpl = async () => {
      throw new Error("test: no render");
    };
    // Probe: the Grok + he calm account is OpenAI-served → the styled render is asked for.
    {
      const { config: heConfig, language, text } = await keyParts(GROK_HE_CALM);
      // Declared provoked state: its neutral cedar row, rendered at the speed the call speaks (the
      // fallback rule: only a row at the call's speed may be served meanwhile).
      const heSpeed = receptionistOpenerVoice(heConfig).speed;
      await putGreetingAudio({ userId: GROK_HE_CALM, textHash: openerNeutralHash(text, heSpeed), voice: "cedar", language }, Buffer.from("grok-he-calm:cedar"), 24000);
      renders.length = 0;
      const res = await getOpener("+15550000521");
      assert.equal(res.status, 200);
      assert.equal(Buffer.from(await res.arrayBuffer()).toString(), "grok-he-calm:cedar", "the neutral audio meanwhile");
      for (let i = 0; i < 40 && !renders.length; i++) await new Promise((r) => setTimeout(r, 50));
      assert.ok(renders.length >= 1 && renders[0].tone, "probe: OpenAI-served (Hebrew fallback) → the styled render is asked for");
    }
    // Grok-served fr calm: NOT playable (#618's rule, the ONE rule) → 204, even with a styled row cached at its styled key; nothing renders.
    {
      const grokFr = ACCOUNTS["grok-fr-calm"];
      const { config, language, text } = await keyParts(grokFr);
      const pure = receptionistOpenerVoice(config);
      assert.ok(pure.style, "the account's stored style IS non-warm (else this case proves nothing)");
      // Declared provoked state: a styled row at the key a styled opener would ask for.
      await putGreetingAudio({ userId: grokFr, textHash: openerCacheHash(text, pure.style), voice: pure.voice, language }, Buffer.from("styled-must-not-serve"), 24000);
      renders.length = 0;
      const res = await getOpener(PHONES["grok-fr-calm"]);
      assert.equal(res.status, 204, "Grok-served → no opener at all (the model greets), never the styled row");
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(renders.length, 0, "Grok-served → nothing renders");
    }
    setSwitch({ stored: false });
  }
  console.log("ok: H. the styled opener only on an OpenAI-served call (Grok + he fallback → styled; Grok fr → neutral, no render)");
  // ── I. THE TRAP: a drifted account, switch on, only the COLUMN-voice row cached ─
  {
    const drift = ACCOUNTS.drift;
    const phone = PHONES.drift;
    const get = async () => {
      const res = await opener.GET(new NextRequest(`http://localhost/api/agent/greeting-audio?phone=${encodeURIComponent(phone)}`, { headers: H }));
      return { status: res.status, voice: res.headers.get("x-voice"), body: Buffer.from(await res.arrayBuffer()).toString() };
    };
    const { config } = await configRow(drift);
    const language = config.primaryLanguage ?? "fr";
    const text = buildOpenerText(effectiveGreeting(config, companyName(config.business)), language);
    // Declared provoked state: the drifted account's cache = ONLY its marin (column) neutral row.
    await db.execute(sql`DELETE FROM greeting_audio WHERE user_id = ${drift}`);
    await putGreetingAudio({ userId: drift, textHash: openerHash(text), voice: "marin", language }, Buffer.from("marin-only"), 24000);
    renderImpl = async () => ({ pcm: Buffer.from("cedar-rendered"), sampleRate: 24000 });
    // Probe first: switch off, the call speaks marin → that row IS served.
    setSwitch({ stored: false });
    renders.length = 0;
    assert.deepEqual(await get(), { status: 200, voice: "marin", body: "marin-only" }, "probe: off, the marin row is served");
    // Switch on: the call speaks cedar → the marin row is NEVER served: 204 (the model greets) + a cedar render.
    setSwitch({ stored: true });
    const s = await sessionPayload(drift);
    assert.deepEqual([s.realtimeProvider, s.voice], ["openai", "cedar"], "the call is OpenAI-served on cedar");
    const first = await get();
    assert.equal(first.status, 204, "on: never the marin audio");
    assert.notEqual(first.body, "marin-only");
    for (let i = 0; i < 60; i++) {
      const rows = (await db.execute(sql`SELECT voice FROM greeting_audio WHERE user_id = ${drift} AND voice = 'cedar'`)) as unknown as unknown[];
      if (rows.length) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.deepEqual(renders.map((r) => [r.voice, r.tone ?? null]), [["cedar", null]], "ONE neutral render, on the served voice");
    assert.deepEqual(await get(), { status: 200, voice: "cedar", body: "cedar-rendered" }, "after the cedar render → 200 cedar");
    setSwitch({ stored: false });
  }
  console.log("ok: I. drifted + switch on + only the column-voice row cached → 204 (never the marin audio); after the cedar render → 200 cedar");
  console.log("ALL RECEPTION-STORED-VOICE DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
