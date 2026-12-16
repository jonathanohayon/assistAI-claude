// Unit tests for the 5-notch pace (V9a), voice v2: the web serves the STOP
// (all 5 values, no end-pace fold, no pace words, the base speed); the
// worker maps it per engine (tamara-voice speedFor).
// Run with:  npx tsx scripts/tests/voice-pace.test.ts
import assert from "node:assert/strict";

import { DEFAULT_VOICE, mergeVoice, VOICE_STYLES, type Voice } from "../../lib/voice/contract";
import { toEngineSettings } from "../../lib/voice/engine";
import { inboundColumnsFromVoice } from "../../lib/voice/store";
import { fromInboundColumns } from "../../lib/voice/adapters";
import { PACE_SPEED, VOICE_PACES } from "../../lib/voice/public";

const WORKER_PACE_FACTOR = { slow: 0.9, normal: 1, fast: 1.15 } as const; // worker src/voice-profile.ts
const ctx = { defaultModel: "gpt-realtime-2" };
const voice = (pace: string, engine: Voice["engine"] = "auto", extra: Partial<Voice> = {}): Voice => {
  const m = mergeVoice({ ...DEFAULT_VOICE, engine, ...extra }, { pace });
  assert.ok(m.ok, JSON.stringify(m));
  return m.value;
};

// The order and today's values.
assert.deepEqual([...VOICE_PACES], ["very_slow", "slow", "normal", "fast", "very_fast"]);
for (const p of ["slow", "normal", "fast"] as const) assert.equal(PACE_SPEED[p], WORKER_PACE_FACTOR[p], `${p} keeps today's factor`);
const f = VOICE_PACES.map((p) => PACE_SPEED[p]);
assert.ok(f.every((x, i) => i === 0 || x > f[i - 1]), "factors increase very_slow → very_fast");

// Every pace, every engine: the stop as is, the base speed, no pace words.
for (const p of VOICE_PACES) {
  for (const engine of ["auto", "openai", "gemini", "xai"] as const) {
    const e = toEngineSettings(voice(p, engine, { advanced: { ...DEFAULT_VOICE.advanced, speakingStyle: "Ton chaleureux." } }), ctx);
    assert.equal(e.voiceProfile.pace, p, `${engine} ${p}: the stop served`);
    assert.equal(e.speed, 1, `${engine} ${p}: the base speed`);
    assert.equal(e.voiceProfile.speakingStyle, "Ton chaleureux.", `${engine} ${p}: no pace words`);
  }
}
// slow / normal / fast without a speaking style: byte-identical to before.
for (const p of ["slow", "normal", "fast"] as const) {
  for (const engine of ["auto", "gemini", "xai"] as const) {
    assert.equal(toEngineSettings(voice(p, engine), ctx).voiceProfile.speakingStyle, "");
  }
}

// The legacy columns keep the REAL pace, and read back exactly.
for (const p of VOICE_PACES) {
  const cols = inboundColumnsFromVoice(voice(p), "gpt-realtime-2");
  assert.equal((cols.voiceProfile as { pace: string }).pace, p);
  assert.equal(cols.speed, 1, "base speed in the column");
  const back = fromInboundColumns({ ...cols, realtimeProvider: null });
  assert.equal(back.pace, p);
}

// Legacy custom speeds: kept exactly while untouched; any pace write clears them (the screen's "Custom").
for (const speed of [1.13, 0.87, 1.5]) {
  const v: Voice = { ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, speed } };
  assert.equal(toEngineSettings(v, ctx).speed, speed, `${speed} served exactly`);
  assert.equal(voice("very_fast", "auto", { advanced: v.advanced }).advanced.speed, null);
}

// Every style × pace: the base speed; the pace stop is the voice's own,
// or at "normal" the speed-carrying preset's stop (dynamic fast, calm slow).
for (const style of VOICE_STYLES) {
  for (const p of VOICE_PACES) {
    const e = toEngineSettings(voice(p, "auto", { style }), ctx);
    assert.equal(e.speed, 1, `${style} + ${p}`);
    const want = p !== "normal" ? p : style === "dynamic" ? "fast" : style === "calm" ? "slow" : "normal";
    assert.equal(e.voiceProfile.pace, want, `${style} + ${p}`);
  }
}

console.log("ALL VOICE-PACE TESTS PASSED");
