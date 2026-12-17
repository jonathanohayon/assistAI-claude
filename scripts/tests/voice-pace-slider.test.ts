// Voice brick V9b: the pace slider. Since the follow-up PR (VoiceBrick deleted) the slider is the voice module's
// (components/voice-module/PaceSlider.tsx, behind capability `pace`), mounted on reception only. Mock data only.
// Run with:  npx tsx scripts/tests/voice-pace-slider.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { CLIENT_DEFAULT_VOICE, VOICE_PACES, mergeClientVoice, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { PACE_SPEED, paceFill, paceNotch, paceResettable } from "../../components/bricks/voice/voice-ui";
import { outboundVoiceConfigUpdates } from "../../lib/voice/route-writes";
import { STYLE_MESSAGES } from "../../components/voice-module/style-messages";
import { DEV_MESSAGES } from "../../components/voice-module/dev-fields/dev-messages";
import { receptionCapabilities } from "../../components/voice-module-adapters/reception";
import { outboundAgentCapabilities } from "../../components/voice-module-adapters/outbound-agent";
import { wowPreviewCapabilities } from "../../components/voice-module-adapters/wow-preview";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const voice = (pace: string, speed: number | null): ClientVoice =>
  ({ ...CLIENT_DEFAULT_VOICE, pace, advanced: { ...CLIENT_DEFAULT_VOICE.advanced, speed } }) as ClientVoice;

// 1. Five notches, slowest → fastest, Normal in the centre
{
  assert.deepEqual([...VOICE_PACES], ["very_slow", "slow", "normal", "fast", "very_fast"]);
  assert.equal(VOICE_PACES.indexOf("normal"), 2);
  const speeds = VOICE_PACES.map((p) => PACE_SPEED[p]);
  assert.ok(speeds.every((s, i) => i === 0 || s > speeds[i - 1]), "speeds increase");
}

// 2. Where the slider sits; a legacy custom speed → nearest notch, "Custom"
{
  assert.deepEqual(paceNotch(voice("fast", null)), { index: 3, custom: false });
  assert.deepEqual(paceNotch(voice("normal", 1.13)), { index: 3, custom: true }, "1.13 is nearest Fast (1.15)");
  assert.deepEqual(paceNotch(voice("normal", 0.5)), { index: 0, custom: true });
  assert.deepEqual(paceNotch(voice("normal", 2)), { index: 4, custom: true });
}

// 3. Reset only off plain Normal; touching the slider or Reset clears a custom speed
{
  assert.equal(paceResettable(voice("normal", null)), false);
  assert.equal(paceResettable(voice("slow", null)), true);
  assert.equal(paceResettable(voice("normal", 1.13)), true, "custom on the Normal notch can be reset");
  const r = mergeClientVoice(voice("normal", 1.13), { pace: "normal" });
  assert.ok(r.ok && r.value.advanced.speed === null && r.value.pace === "normal");
  // The module's « Réinitialiser » (reception's only pace surface): shown off Normal; the reception adapter sends
  // { pace: "normal" } (voice-module-adapters-reception.test.ts). An exact speed reads « Custom » and the first touch
  // clears it (paceTouch; rendered in voice-module-reception-states.test.ts « pace-custom-touched »).
  const slider = read("components/voice-module/PaceSlider.tsx");
  assert.match(slider, /\{paceResettable\(value, custom\) && \(/);
  assert.match(slider, /onPointerUp=\{touch\}/);
  assert.match(slider, /onKeyUp=\{keyTouch\}/);
  assert.match(slider, /if \(paceTouchKey\(e\.key\)\) touch\(e\);/, "Q1: a key-up touches only for a value key (behaviour: voice-module-style.test.ts)");
  assert.match(slider, /const notch = paceTouch\(custom, moved, Number\(el\.value\)\);/);
}

// 4. Words, never a number; no chips; level 1; native range (RTL mirrors it)
{
  const src = read("components/voice-module/PaceSlider.tsx");
  assert.match(src, /aria-valuetext=\{current\}/);
  assert.match(src, /type="range"\s*min=\{0\}\s*max=\{PACE_NOTCHES - 1\}/);
  const style = read("components/voice-module/StyleSection.tsx");
  // Q3: the pace sits in its (held) slot: `{(cap.pace || hiddenPace) && slot("pace", …`.
  const at = style.indexOf('{(cap.pace || hiddenPace) && slot("pace"');
  assert.ok(at > 0 && at < style.indexOf('<Disclosure name="more"'), "pace is level 1 (before « Plus de réglages »)");
  assert.doesNotMatch(style, /paceLabel[^\n]*options=/, "no pace chips");
  for (const l of ["fr", "en", "he"] as const) {
    const m = STYLE_MESSAGES[l];
    for (const p of [...VOICE_PACES, "custom"] as const) assert.ok(m.pace[p] && !/\d/.test(m.pace[p]), `${l} pace.${p} in words`);
    assert.ok(m.paceReset && DEV_MESSAGES[l].label.speed && DEV_MESSAGES[l].hintOf.speed && DEV_MESSAGES[l].speedFollowsPace, l);
  }
}

// 5. Receptionist only; outbound (and the « wow » preview) show no pace control (the outbound call doesn't read `pace`)
{
  // Reception mounts the voice module (ReceptionVoiceModule), which asks the adapter for the pace control.
  assert.match(read("app/[locale]/dashboard/config-form.tsx"), /<ReceptionVoiceModule\b/);
  assert.match(read("components/bricks/voice/ReceptionVoiceModule.tsx"), /receptionModuleProps\(\{[\s\S]*?\bshowPace: surface\.showPace,[\s\S]*?\}\)/);
  assert.match(read("components/voice-module-adapters/reception.ts"), /RECEPTION_SURFACE: ReceptionSurface = \{ showPace: true/);
  assert.doesNotMatch(read("app/[locale]/dashboard/campaigns/agents/agent-editor.tsx"), /showPace/);
  for (const isAdmin of [false, true]) {
    assert.equal(receptionCapabilities({ isAdmin, developerMode: true, showPace: true }).pace, true, "reception: pace");
    assert.equal(outboundAgentCapabilities({ isAdmin, developerMode: true, agentId: "a" }).pace, false, "outbound: no pace");
  }
  assert.equal(wowPreviewCapabilities({ developerMode: true }).pace, false, "wow: no pace");
  assert.equal(receptionCapabilities({ isAdmin: false, developerMode: false }).pace, false, "no showPace → no pace (the old default)");
}

// 6. Outbound: saving another field keeps the legacy speed EXACTLY (every slider step, with or without a stored voice)
{
  for (const stored of [false, true])
    for (let vitesse = 1; vitesse <= 10; vitesse++) {
      const row = { voice: "marin", personality: { vitesse }, noiseReductionLevel: 5, voiceConfig: null as unknown };
      const save = (body: Record<string, unknown>) => {
        const r = outboundVoiceConfigUpdates(body, row, false);
        assert.ok(r && "updates" in r, "the save is accepted");
        return r;
      };
      if (stored) row.voiceConfig = save({ voiceConfig: { noiseReduction: 6 } }).voice;
      const personality = save({ voiceConfig: { bargeIn: false } }).updates.personality as { vitesse: number };
      assert.equal(personality.vitesse, vitesse, `stored=${stored} vitesse ${vitesse}`);
    }
}

// 7. Design review: the track fills from Normal to the thumb (a deviation, not a quantity), mirrored by logical offsets
{
  assert.deepEqual(paceFill(2, 5), { insetInlineStart: "50%", width: "0%" }, "empty at Normal");
  assert.deepEqual(paceFill(4, 5), { insetInlineStart: "50%", width: "50%" }, "Very fast: centre → end");
  assert.deepEqual(paceFill(1, 5), { insetInlineStart: "25%", width: "25%" }, "Slow: notch → centre");
  const src = read("components/voice-module/PaceSlider.tsx");
  assert.match(src, /style=\{paceFill\(index\)\}/);
  assert.doesNotMatch(src, /accent-\[/, "no native fill from the slow end");
  assert.match(src, /appearance-none bg-transparent [^`]*\$\{THUMB\}/);
}

console.log("ALL VOICE-PACE-SLIDER TESTS PASSED");
