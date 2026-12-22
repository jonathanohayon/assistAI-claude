// How each voice takes the speed, said honestly on the screen (Jonathan 22/12: nothing hidden).
//   1. the server's word per engine = tamara-voice's own table; the field's limits = the band a call is kept in;
//   2. the receptionist's word follows the engine really served, GPT-Live included (vox: connector-voice-view.test.ts);
//   3. the screen: "exact" → enabled, 0.9 to 1.1; "steps" / "asked" → shown, disabled, one sentence;
//      "asked" → one sentence under the notches; no word (older view) → as before;
//   4. a saved value outside the limits: shown as saved, never committed by leaving the field, still accepted by the save.
// Mock data only, no DB, no network. Run with:  npx tsx scripts/tests/voice-speed-kind.test.ts
import assert from "node:assert/strict";
import Module from "node:module";

import { createElement } from "react";
import { OPENAI_SPEED_BAND, SPEED_BY_ENGINE } from "tamara-voice/engine";

import { EXACT_SPEED_LIMITS, SPEED_LIMITS, speedRangeFor } from "../../components/bricks/voice/voice-ui";
import { commitSpeed } from "../../components/voice-module/dev-fields/dev-edits";
import type { VoiceModuleCapabilities, VoiceModuleDraft, VoiceModuleProps, VoiceSpeedKind } from "../../components/voice-module/types";
import { receptionistSpeedKind } from "../../lib/voice/choice-load";
import { DEFAULT_VOICE, voiceSchema } from "../../lib/voice/contract";
import { speedKindOf } from "../../lib/voice/speed-kind";

globalThis.fetch = (async () => {
  throw new Error("network blocked in this test");
}) as typeof fetch;

const ON: VoiceModuleCapabilities = {
  voiceChoice: false, engineRow: false, languageRow: false, presets: false, pace: true, fineScales: [], moreSettings: false,
  developer: true, admin: true, micTest: false, devSpeed: true,
} as VoiceModuleCapabilities;
const draft = (speed: number | null) =>
  ({ engineId: null, language: null, voiceId: "marin", preset: null, pace: 2, scales: {}, dev: { speed } }) as unknown as VoiceModuleDraft;

// VoiceModule imports its structure sheet, which Node cannot load: a no-op loader for .css.
(Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};

async function render(kind: VoiceSpeedKind | undefined, speed: number | null, locale: "fr" | "en" | "he" = "fr"): Promise<string> {
  const { VoiceModule } = await import("../../components/voice-module/VoiceModule");
  const { DisclosurePrimed } = await import("../../components/voice-module/Disclosure");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { ADVANCED_LIMITS } = await import("../../components/bricks/voice/voice-ui");
  const props: VoiceModuleProps = {
    locale, capabilities: ON, voices: [], value: draft(speed), onChange: () => {},
    devFields: { limitRanges: ADVANCED_LIMITS, speedRange: speedRangeFor(kind) },
    ...(kind ? { speedKind: kind } : {}),
  };
  return renderToStaticMarkup(createElement(DisclosurePrimed.Provider, { value: true }, createElement(VoiceModule, props)));
}
/** The one <input> whose value or placeholder is the exact speed's. */
const speedInput = (html: string) => {
  const all = (html.match(/<input[^>]*>/g) ?? []).filter((t) => /inputMode="decimal"/i.test(t));
  assert.equal(all.length, 1, `one exact-speed input (${all.length})`);
  return all[0];
};

async function main() {
  // 1. the package's table is the source.
  assert.equal(speedKindOf("openai"), "exact");
  assert.equal(speedKindOf("xai"), "steps");
  assert.equal(speedKindOf("gemini"), "asked");
  assert.equal(speedKindOf("openai", true), "asked", "GPT-Live");
  assert.deepEqual([SPEED_BY_ENGINE.gemini, SPEED_BY_ENGINE.openai_live], [null, null], "no speed setting there");
  assert.ok(SPEED_BY_ENGINE.xai && SPEED_BY_ENGINE.openai, "a real setting there");
  assert.deepEqual({ ...EXACT_SPEED_LIMITS }, { min: OPENAI_SPEED_BAND[0], max: OPENAI_SPEED_BAND[1] }, "the field's limits = the call's");
  assert.deepEqual([speedRangeFor("steps"), speedRangeFor("asked"), speedRangeFor(undefined)], [SPEED_LIMITS, SPEED_LIMITS, SPEED_LIMITS]);
  console.log("ok: 1. the word per engine and the limits come from tamara-voice");

  // 2. the receptionist's calls.
  const saved = process.env.GPT_LIVE_SERVED;
  const kindOf = (realtimeProvider: string | null, engine: "openai" | "xai" | "gemini", primaryLanguage: string, live: string) => {
    process.env.GPT_LIVE_SERVED = live;
    return receptionistSpeedKind({ realtimeProvider, primaryLanguage }, engine);
  };
  assert.equal(kindOf("openai", "openai", "fr", "on"), "exact");
  assert.equal(kindOf("xai", "xai", "fr", "on"), "steps");
  assert.equal(kindOf("gemini", "gemini", "fr", "on"), "asked");
  assert.equal(kindOf("openai_live", "openai", "fr", "on"), "asked", "GPT-Live served");
  assert.equal(kindOf("openai_live", "openai", "he", "on"), "exact", "Hebrew is served on OpenAI, not GPT-Live");
  assert.equal(kindOf("openai_live", "openai", "fr", "off"), "exact", "switch off: OpenAI is served");
  assert.equal(kindOf("openai_live", "xai", "fr", "on"), "steps", "the calls moved to another engine");
  if (saved === undefined) delete process.env.GPT_LIVE_SERVED;
  else process.env.GPT_LIVE_SERVED = saved;
  console.log("ok: 2. the receptionist's word follows the engine really served");

  // The receptionist's adapter passes the word and the limits; an older payload has neither.
  const { receptionModuleProps } = await import("../../components/voice-module-adapters/reception");
  const { CLIENT_DEFAULT_VOICE } = await import("../../components/bricks/voice/voice-client");
  const adapted = (speedKind?: VoiceSpeedKind) =>
    receptionModuleProps({ value: CLIENT_DEFAULT_VOICE, isAdmin: true, developerMode: true, showPace: true, choice: { current: null, options: [], ...(speedKind ? { speedKind } : {}) }, nameOf: (x: string) => x } as never);
  assert.deepEqual([adapted("exact").speedKind, adapted("exact").devFields.speedRange], ["exact", EXACT_SPEED_LIMITS]);
  assert.equal(adapted("asked").speedKind, "asked");
  assert.deepEqual(["speedKind" in adapted(), adapted().devFields.speedRange], [false, SPEED_LIMITS]);

  // 3. the screen.
  const S = {
    fr: { none: "pas de vitesse exacte", limits: "Entre 0,9 et 1,1", asked: "le rythme est une consigne" },
    en: { none: "This voice has no exact speed", limits: "Between 0.9 and 1.1", asked: "the pace is an instruction" },
    he: { none: "אין מהירות מדויקת", limits: "בין 0.9 ל־1.1", asked: "הקצב הוא הנחיה" },
  } as const;
  for (const l of ["fr", "en", "he"] as const) {
    const exact = await render("exact", null, l);
    assert.ok(!/\sdisabled=/.test(speedInput(exact)), `${l} exact: enabled`);
    assert.ok(exact.includes(S[l].limits) && !exact.includes(S[l].none) && !exact.includes(S[l].asked), `${l} exact: the limits only`);
    for (const k of ["steps", "asked"] as const) {
      const html = await render(k, null, l);
      assert.match(speedInput(html), /\sdisabled=/, `${l} ${k}: shown, disabled`);
      assert.ok(html.includes(S[l].none) && !html.includes(S[l].limits), `${l} ${k}: the reason`);
      assert.equal(html.includes(S[l].asked), k === "asked", `${l} ${k}: the notches' sentence`);
      assert.equal(/data-vm-pace-note/.test(html), k === "asked");
      assert.ok(!/openai|gemini|grok|xai|gpt/i.test(html), `${l} ${k}: no engine name`);
    }
    const old = await render(undefined, null, l);
    assert.ok(!/\sdisabled=/.test(speedInput(old)), `${l} no word: enabled, as before`);
    for (const t of Object.values(S[l])) assert.ok(!old.includes(t), `${l} no word: no new sentence`);
  }
  console.log("ok: 3. the field and the notches, fr / en / he");

  // 4. a saved 1.3.
  assert.match(speedInput(await render("exact", 1.3)), /value="1[.,]3"/, "shown as saved");
  assert.match(speedInput(await render("asked", 1.3)), /value="1[.,]3"/, "shown as saved, disabled");
  assert.equal(commitSpeed(null, 1.3, EXACT_SPEED_LIMITS), undefined, "leaving the field untouched changes nothing");
  assert.equal(commitSpeed("1.3", 1.3, EXACT_SPEED_LIMITS), 1.1, "typed again: into the limits");
  assert.equal(commitSpeed("", 1.3, EXACT_SPEED_LIMITS), null, "emptied: follows the pace");
  assert.ok(voiceSchema.safeParse({ ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, speed: 1.3 } }).success, "the save still accepts it");
  console.log("ok: 4. a saved value outside the limits stays as it is");
  console.log("ALL VOICE-SPEED-KIND TESTS PASSED");
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
