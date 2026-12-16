// The receptionist's « Écouter » preview plays the pre-rendered sample at the
// CALL's tempo: playbackRate = the call's OpenAI speed ÷ the sample's own
// rendered speed, on an OpenAI-served account only (Gemini / Grok: pace is
// spoken instructions, no numeric speed → exactly 1).
// REUSES #640's 46-case table and worker-side speed
// (scripts/tests/fixtures/opener-speed-cases.ts): the call's speed is the
// payload the web builds read by tamara-voice's own mapOpenAI. Mock data only.
//   1. previewPlaybackRate per engine × the 46 cases: OpenAI → call ÷ sample;
//      xAI / Gemini → 1;
//   2. receptionistListenRate (what the server sends): `stored` = the case
//      as saved; `pace[p]` = the call once pace p is picked (custom speed
//      cleared) for every p, admin (the stored style's sample) and tenant
//      (the warm sample); xAI / Gemini → no rate at all (the payload as
//      before);
//   3. the call speed IS the opener's (receptionistOpenerVoice), every case;
//   4. sensors: a mutant ignoring the sample's speed, or the opener's old
//      servedV1Speed, disagrees;
//   5. the client pick (listenPlaybackRate) through the form's real merge:
//      untouched → stored, a picked pace → pace[p], no rate → 1.
// Run with:  npx tsx scripts/tests/listen-preview-rate.test.ts

import assert from "node:assert/strict";

import { CLIENT_DEFAULT_VOICE, mergeClientVoice, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { listenPlaybackRate } from "../../components/bricks/voice/voice-ui";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { receptionistListenRate } from "../../lib/voice/choice-load";
import { servedV1Speed } from "../../lib/voice/engine";
import { previewPlaybackRate } from "../../lib/voice/preview-rate";
import { receptionistCallSpeeds, receptionistOpenerVoice, receptionistServedVoice } from "../../lib/voice/reception-stored-voice";
import { sampleRendering } from "../../lib/voice/samples-store";
import { currentInboundVoice } from "../../lib/voice/store";
import { PACES, openerSpeedCases, row, withEnv, workerSpeed } from "./fixtures/opener-speed-cases";

const ENGINES: RealtimeProvider[] = ["openai", "xai", "gemini"];
const cases = openerSpeedCases();
assert.equal(cases.length, 46, "#640's table: 46 cases");

/** The speed the listed sample was rendered at (the render's own options; absent = 1). */
const sampleSpeedOf = (style: Parameters<typeof sampleRendering>[0]["style"]) => sampleRendering({ voiceId: "marin", style, language: "fr" }).speed ?? 1;

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => {
  assert.equal(a, b, msg);
  checks++;
};

// ── 1. The pure helper, engine × the 46 cases ─────────────────────────────
for (const c of cases) {
  const call = withEnv(c.env, () => workerSpeed(c.r));
  const voice = currentInboundVoice(c.r.voiceConfig, c.r);
  const sample = sampleSpeedOf(voice.style);
  for (const engine of ENGINES) {
    const got = previewPlaybackRate({ engine, callSpeed: call, sampleSpeed: sample });
    eq(got, engine === "openai" ? call / sample : 1, `${c.label} × ${engine}: previewPlaybackRate`);
  }
}
eq(previewPlaybackRate({ engine: "openai", callSpeed: 1.15, sampleSpeed: 0 }), 1, "a zero sample speed → 1 (never Infinity)");
eq(previewPlaybackRate({ engine: "openai", callSpeed: Number.NaN, sampleSpeed: 1 }), 1, "a NaN call speed → 1");
console.log(`ok: 1. previewPlaybackRate: ${cases.length} cases × ${ENGINES.length} engines (OpenAI → call ÷ sample; xAI / Gemini → 1)`);

// ── 2. What the server sends (admin + tenant) ─────────────────────────────
let openaiRates = 0;
for (const c of cases) {
  const voice = currentInboundVoice(c.r.voiceConfig, c.r);
  for (const isAdmin of [true, false]) {
    // Admin: the stored style's sample; tenant: warm (style selector admin-only today).
    const sample = sampleSpeedOf(isAdmin ? voice.style : "warm");
    for (const engine of ENGINES) {
      const got = withEnv(c.env, () => receptionistListenRate(c.r, voice, engine, isAdmin));
      const who = `${c.label} × ${engine} × ${isAdmin ? "admin" : "tenant"}`;
      if (engine !== "openai") {
        eq(got, null, `${who}: no rate (1, the payload as before)`);
        continue;
      }
      assert.ok(got, `${who}: an OpenAI account gets a rate`);
      eq(got.stored, withEnv(c.env, () => workerSpeed(c.r)) / sample, `${who}: stored = the call ÷ the sample`);
      for (const p of PACES) {
        // Pace p picked on screen = the row saved with pace p and no custom speed (base 1).
        const callAtP = withEnv(c.env, () => workerSpeed(row(1, p, c.style)));
        eq(got.pace[p], callAtP / sample, `${who}: pace ${p} = the call at ${p} ÷ the sample`);
      }
      openaiRates++;
    }
  }
}
console.log(`ok: 2. receptionistListenRate: ${openaiRates} OpenAI rates (stored + 5 paces, admin + tenant) = the worker's speed ÷ the sample's; xAI / Gemini → none`);

// ── 3. The call speed is the opener's (one function) ─────────────────────
for (const c of cases) {
  const s = withEnv(c.env, () => receptionistCallSpeeds(c.r));
  eq(s.stored, withEnv(c.env, () => receptionistOpenerVoice(c.r).speed), `${c.label}: stored speed = receptionistOpenerVoice's`);
}
console.log(`ok: 3. receptionistCallSpeeds.stored = receptionistOpenerVoice(...).speed on all ${cases.length} cases`);

// ── 4. Sensors ────────────────────────────────────────────────────────────
{
  const calmSlow = cases.find((c) => c.label === "on calm slow 1")!;
  const voice = currentInboundVoice(calmSlow.r.voiceConfig, calmSlow.r);
  const r = withEnv(calmSlow.env, () => receptionistListenRate(calmSlow.r, voice, "openai", true))!;
  // The call speaks the slow stop (tamara-voice mapOpenAI); the calm sample was rendered at 0.92.
  const callCalmSlow = withEnv(calmSlow.env, () => workerSpeed(calmSlow.r));
  assert.notEqual(callCalmSlow, 1, "calm + slow is off the base speed");
  assert.equal(sampleSpeedOf("calm"), 0.92, "the calm sample's own speed");
  eq(r.stored, callCalmSlow / 0.92, "calm + slow, admin: the call ÷ 0.92 (the calm sample)");
  let mutantSample = 0;
  let mutantV1 = 0;
  for (const c of cases) {
    const v = currentInboundVoice(c.r.voiceConfig, c.r);
    const got = withEnv(c.env, () => receptionistListenRate(c.r, v, "openai", true))!;
    const call = withEnv(c.env, () => workerSpeed(c.r));
    if (call !== got.stored) mutantSample++; // a rate that forgets the sample's own speed
    const v1 = withEnv(c.env, () => servedV1Speed(receptionistServedVoice(c.r, c.r.model)));
    if (v1 / sampleSpeedOf(v.style) !== got.stored) mutantV1++; // the pre-#640 speed
  }
  assert.ok(mutantSample >= 10, `mutant (sample speed ignored) red on ${mutantSample} cases`);
  assert.ok(mutantV1 >= 20, `mutant (servedV1Speed) red on ${mutantV1} cases`);
  checks += 2;
  console.log(`ok: 4. sensors: calm + slow = ${r.stored.toFixed(4)}; mutant (sample speed ignored) red on ${mutantSample}; mutant (servedV1Speed) red on ${mutantV1}`);
}

// ── 5. The client pick, through the form's real merge ─────────────────────
{
  const rate = { stored: 0.5, pace: { very_slow: 0.8, slow: 0.9, normal: 1, fast: 1.15, very_fast: 1.3 } };
  const choice = { current: "voice-101", options: [], listenRate: rate };
  const custom: ClientVoice = { ...CLIENT_DEFAULT_VOICE, pace: "fast", advanced: { ...CLIENT_DEFAULT_VOICE.advanced, speed: 1.2 } };
  eq(listenPlaybackRate(choice, custom), 0.5, "a kept custom speed (untouched) → stored");
  eq(listenPlaybackRate(choice, { ...custom, advanced: { ...custom.advanced, speed: null } }), 1.15, "no custom speed → the pace on screen");
  for (const p of PACES) {
    const picked = mergeClientVoice(custom, { pace: p });
    assert.ok(picked.ok);
    eq(listenPlaybackRate(choice, picked.value), rate.pace[p], `pace ${p} picked (custom speed cleared by the merge) → pace[${p}]`);
  }
  eq(listenPlaybackRate(null, custom), 1, "no choice → 1");
  eq(listenPlaybackRate({ current: null, options: [] }, custom), 1, "no rate served (xAI / Gemini) → 1");
  eq(listenPlaybackRate({ ...choice, listenRate: { stored: Number.NaN, pace: {} } }, custom), 1, "a bad number → 1");
  console.log("ok: 5. listenPlaybackRate: untouched → stored; a picked pace → pace[p] (the real merge); no rate → 1");
}

console.log(`ALL LISTEN-PREVIEW-RATE TESTS PASSED (${checks} checks)`);
