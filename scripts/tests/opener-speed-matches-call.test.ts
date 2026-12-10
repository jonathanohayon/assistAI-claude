// The pre-rendered opener of a reception call must play at the speed the
// live OpenAI call speaks. The CALL's speed is the worker's: tamara-voice
// mapOpenAI(payload.voiceProfile, { speed: payload.speed }).speed (base x
// style factor x PACE_FACTOR, clamped, 2 decimals). The OPENER's speed is
// the `speed` its render receives (absent = OpenAI's default 1.0).
//
// PROBE (this commit): records TODAY's mismatch, driven through the real
// payload composition (inboundCallVoice -> toEngineSettings ->
// withCallLanguageHint, JSON round trip) and the real opener entry
// (resolveOpenerAudio) on fake I/O. No DB, never a real render.
// Run with:  npx tsx scripts/tests/opener-speed-matches-call.test.ts

import assert from "node:assert/strict";

import { mapOpenAI, resolveVoiceProfile } from "tamara-voice/engine";

import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { openerDeps, resolveOpenerAudio } from "../../lib/greeting-opener";
import { fromInboundColumns } from "../../lib/voice/adapters";
import type { Voice } from "../../lib/voice/contract";
import { toEngineSettings, withCallLanguageHint } from "../../lib/voice/engine";
import { inboundCallVoice, inboundTodayModel, type InboundCallConfig } from "../../lib/voice/inbound-call-voice";

const UID = "00000000-0000-4000-8000-00000000f501";
const NO_OVERRIDE: EngineForCall = { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" };
const TEXT = "Hello! How can I help you?";

type Row = InboundCallConfig & { id: string; userId: string; voice: string; model: string; voiceConfig: unknown };
type Pace = "very_slow" | "slow" | "normal" | "fast" | "very_fast";

function row(speed: number, pace: Pace, style: Voice["style"] | null): Row {
  const r: Row = {
    id: "00000000-0000-4000-8000-00000000f5a1",
    userId: UID,
    voice: "marin",
    model: "gpt-realtime-2",
    speed,
    realtimeProvider: null,
    voiceProfile: { pace },
    noiseReductionLevel: 8,
    primaryLanguage: "fr",
    voiceConfig: null,
  };
  if (style) r.voiceConfig = JSON.parse(JSON.stringify({ ...fromInboundColumns(r), style }));
  return r;
}

function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    prev[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}
const OFF = { RECEPTION_STORED_VOICE: undefined };
const ON = { RECEPTION_STORED_VOICE: "on" };

/** The worker side: the receptionist payload the web builds, read by tamara-voice's own mapOpenAI. */
function workerSpeed(r: Row): number {
  const voice = inboundCallVoice({ config: r, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
  const engine = toEngineSettings(voice, { defaultModel: inboundTodayModel(r), stored: null });
  const payload = JSON.parse(JSON.stringify(withCallLanguageHint(engine, { language: "fr", fromAgent: false })));
  assert.equal(payload.realtimeProvider, "openai");
  return mapOpenAI(resolveVoiceProfile(payload.voiceProfile), { model: payload.model, speed: payload.speed, primaryLanguage: "fr", webhookMode: false }).speed;
}

/** The opener side: the speed the opener render receives on a cold cache (absent = 1.0). */
async function openerRender(r: Row): Promise<Record<string, unknown>> {
  const prev = { ...openerDeps };
  const renders: Array<Record<string, unknown>> = [];
  openerDeps.get = async () => null;
  openerDeps.put = async () => {};
  openerDeps.render = async (o) => {
    renders.push({ ...o });
    return { pcm: Buffer.from("x"), sampleRate: 24000 };
  };
  try {
    const { pending } = await resolveOpenerAudio({ config: r, userId: UID, text: TEXT, language: "fr" });
    await pending;
    assert.equal(renders.length, 1, "one render on a cold cache");
    return renders[0];
  } finally {
    Object.assign(openerDeps, prev);
  }
}
const speedOf = (o: Record<string, unknown>) => (typeof o.speed === "number" ? o.speed : 1);

async function main() {
  // Switch ON, calm + slow at base 1.0: the opener renders 0.92, the call speaks 0.83.
  const calmSlow = row(1, "slow", "calm");
  const onCalmSlow = await withEnv(ON, () => openerRender(calmSlow));
  assert.equal(speedOf(onCalmSlow), 0.92, "PROBE: today's opener speed (calm + slow)");
  assert.equal(withEnv(ON, () => workerSpeed(calmSlow)), 0.83, "PROBE: the worker's speed (calm + slow)");

  // Switch OFF, column pace fast: the neutral opener is rendered with NO speed; the call is 1.15.
  const offFast = row(1, "fast", null);
  const offRender = await withEnv(OFF, () => openerRender(offFast));
  assert.equal("speed" in offRender, false, "PROBE: OFF + fast -> the neutral render carries no speed");
  assert.equal(withEnv(OFF, () => workerSpeed(offFast)), 1.15, "PROBE: the worker's speed (OFF + fast)");

  // Over the limit: dynamic + very_fast at base 1.2 -> today's opener 1.685, the worker clamps to 1.5.
  const over = row(1.2, "very_fast", "dynamic");
  assert.equal(speedOf(await withEnv(ON, () => openerRender(over))), 1.685, "PROBE: today's over-limit opener speed");
  assert.equal(withEnv(ON, () => workerSpeed(over)), 1.5, "PROBE: the worker clamps");

  // The 30-case matrix: how many cases disagree today.
  let mismatches = 0;
  for (const pace of ["very_slow", "slow", "normal", "fast", "very_fast"] as const) {
    for (const style of ["warm", "calm", "dynamic"] as const) {
      for (const base of [1, 1.2]) {
        const r = row(base, pace, style);
        if (speedOf(await withEnv(ON, () => openerRender(r))) !== withEnv(ON, () => workerSpeed(r))) mismatches++;
      }
    }
  }
  assert.ok(mismatches > 0, "PROBE: today's opener and call disagree");
  console.log(`ok: PROBE: today ${mismatches}/30 switch-on cases render the opener at another speed than the call`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
