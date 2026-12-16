// Reception's site adapter for the ONE voice module (components/voice-module-adapters/reception.ts):
//   - the capabilities reproduce TODAY's VoiceBrick gating exactly (tenant / tenant in developer mode / admin;
//     showPace): nothing newly opened to an owner;
//   - the module's preset ids ARE reception's style values (STYLE_PRESET_IDS = VOICE_STYLES);
//   - each edit goes through VoiceBrick's own apply() (mergeClientVoice): the next ClientVoice, the form's
//     voicePatch and so the PUT body are byte-identical to what VoiceBrick's handler produces;
//   - the cards: the choice's order (recommended interleaved, then the rest), names, samples, featured;
//   - presence controls: a mutant gating / mapping is RED.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-adapters-reception.test.ts
import assert from "node:assert/strict";

import { STYLE_PRESET_IDS, type VoiceModuleDraft, type VoiceModuleEdit } from "../../components/voice-module/types";
import { receptionApply, receptionCapabilities, receptionDraft, receptionModuleProps, receptionPatch } from "../../components/voice-module-adapters/reception";
import { CLIENT_DEFAULT_VOICE, mergeClientVoice, STYLE_SELECTOR_TENANT_VISIBLE, VOICE_PACES, VOICE_STYLES, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { listenPlaybackRate, voicePatch, type ServedVoiceChoice } from "../../components/bricks/voice/voice-ui";
import { voiceSlug } from "../../lib/voice/voice-label";

/** VoiceBrick level 2 renders all six « Plus de réglages » fields for every viewer. */
const MORE_FIELDS_ON = { patience: true, bargeIn: true, languageLock: true, noise: true, keyTerms: true, pronunciations: true };

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const BASE: ClientVoice = { ...CLIENT_DEFAULT_VOICE, voiceId: "liat", style: "warm", pace: "normal" };
const CHOICE: ServedVoiceChoice = {
  current: "voice-101",
  options: [
    { id: "voice-101", gender: "f", recommended: true, sampleUrl: "/api/voice/samples/liat/warm/fr?v=1" },
    { id: "voice-102", gender: "m", recommended: true },
    { id: "voice-104", gender: "f", recommended: true },
    { id: "voice-103", gender: "m", recommended: false },
  ],
  listenRate: { stored: 1.1, pace: { slow: 0.9, normal: 1, fast: 1.15 } },
};
const draftOf = (v: ClientVoice, over: Partial<VoiceModuleDraft> = {}, choice: ServedVoiceChoice | null = null): VoiceModuleDraft => ({ ...receptionDraft(v, choice), ...over });
/** What VoiceBrick's own handler produces for that patch (its apply()). */
const brick = (prev: ClientVoice, patch: Record<string, unknown>) => mergeClientVoice(prev, patch);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

console.log("voice module × reception adapter");

test("capabilities = TODAY's VoiceBrick gating (tenant, tenant in developer mode, admin; showPace)", () => {
  assert.equal(STYLE_SELECTOR_TENANT_VISIBLE, false, "the premise: the style selector is closed to tenants today");
  const tenant = receptionCapabilities({ isAdmin: false, developerMode: false, showPace: true });
  assert.deepEqual(tenant, { engineRow: false, languageRow: false, presets: false, presetsAdminOnly: false, pace: true, fineScales: [], moreSettings: true, developer: false, admin: false, micTest: true, ...MORE_FIELDS_ON, devLimits: false, devSpeed: false, adminLanguageHint: false, adminFillers: false, adminSpeakingStyle: false, adminEngine: false });
  const dev = receptionCapabilities({ isAdmin: false, developerMode: true, showPace: true });
  assert.deepEqual(dev, { ...tenant, developer: true, devLimits: true, devSpeed: true }, "developer mode opens level 3 only (showLevel3), never the presets");
  const admin = receptionCapabilities({ isAdmin: true, developerMode: false, showPace: true });
  assert.deepEqual(admin, { ...tenant, presets: true, presetsAdminOnly: true, developer: true, admin: true, devLimits: true, devSpeed: true, adminLanguageHint: true, adminFillers: true, adminSpeakingStyle: true, adminEngine: true }, "an admin: presets (with the badge), level 3");
  assert.equal(receptionCapabilities({ isAdmin: false, developerMode: false }).pace, false, "no showPace → no pace (VoiceBrick's default)");
  // Presence control: a mutant opening the presets to an owner differs from the real gating.
  const mutant = { ...tenant, presets: true };
  assert.ok(!same(mutant, tenant), "mutant: presets opened to an owner → RED");
});

test("the preset ids ARE reception's style values (warm / professional / dynamic / calm), one to one", () => {
  assert.deepEqual([...STYLE_PRESET_IDS], [...VOICE_STYLES]);
  for (const s of VOICE_STYLES) {
    const v = { ...BASE, style: s };
    assert.equal(receptionDraft(v).sampleStyle, s, `${s}: shown as its chip`);
    const r = receptionApply(BASE, draftOf(BASE, { sampleStyle: s }), { kind: "preset" });
    assert.ok(r.ok && same(r.value, (brick(BASE, { style: s }) as { value: ClientVoice }).value), `${s}: the same voice as the brick's chip`);
  }
});

test("pace: notch 0..4 ↔ VOICE_PACES; the next voice, voicePatch and the PUT body are the brick's, byte for byte", () => {
  VOICE_PACES.forEach((pace, i) => {
    const r = receptionApply(BASE, draftOf(BASE, { style: { speed: i } }), { kind: "pace" });
    const want = brick(BASE, { pace });
    assert.ok(r.ok && want.ok);
    assert.equal(JSON.stringify(r.value), JSON.stringify(want.value), `${pace}: the same ClientVoice`);
    assert.equal(JSON.stringify(voicePatch(BASE, r.value)), JSON.stringify(voicePatch(BASE, want.value)), `${pace}: the same voicePatch (the PUT body)`);
    assert.deepEqual(voicePatch(BASE, r.value), pace === "normal" ? null : { pace }, `${pace}: only the pace travels`);
    assert.equal(receptionDraft(r.value).style.speed, i, "the notch reads back");
  });
  // A kept custom speed: the draft sits on its nearest notch; touching that notch clears the speed (the brick's rule).
  const custom: ClientVoice = { ...BASE, advanced: { ...BASE.advanced, speed: 1.14 } };
  assert.equal(receptionDraft(custom).style.speed, 3, "1.14 → the « fast » notch");
  const touched = receptionApply(custom, draftOf(custom), { kind: "pace" });
  assert.ok(touched.ok);
  assert.deepEqual(voicePatch(custom, touched.value), { pace: "fast", advanced: { speed: null } }, "the custom speed cleared, as the brick's slider");
  const reset = receptionApply(custom, draftOf(custom), { kind: "paceReset" });
  assert.ok(reset.ok && same(reset.value, (brick(custom, { pace: "normal" }) as { value: ClientVoice }).value), "« Réinitialiser » = onPace(normal)");
  // Presence control: an off-by-one mapping is caught.
  assert.notDeepEqual(receptionPatch(draftOf(BASE, { style: { speed: 1 } }), { kind: "pace" }), { pace: VOICE_PACES[2] }, "mutant: notch 1 ≠ normal");
  const bad = receptionApply(BASE, draftOf(BASE, { style: { speed: 7 } }), { kind: "pace" });
  assert.ok(bad.ok && bad.value === BASE, "an out-of-range notch changes nothing");
});

test("voice: the choice's slug; re-picking the served voice sends the voice AS SERVED (VoiceBrick's servedName)", () => {
  const served: ClientVoice = { ...BASE, voiceId: "marin-legacy" };
  assert.equal(receptionDraft(served, CHOICE).voiceId, "liat", "the served current option's card is selected");
  const other = receptionApply(served, draftOf(served, { voiceId: voiceSlug("voice-102") }, CHOICE), { kind: "voice" }, { choice: CHOICE, servedVoiceId: "marin-legacy" });
  assert.ok(other.ok);
  assert.deepEqual(voicePatch(served, other.value), { voiceId: voiceSlug("voice-102") }, "another voice → its slug");
  const back = receptionApply(other.value, draftOf(other.value, { voiceId: "liat" }, CHOICE), { kind: "voice" }, { choice: CHOICE, servedVoiceId: "marin-legacy" });
  assert.ok(back.ok);
  assert.equal(voicePatch(served, back.value), null, "back on the served voice → nothing to save (the stored form, not its slug)");
  // Without a choice: the slug list, as VoicePicker.
  const plain = receptionApply(BASE, draftOf(BASE, { voiceId: "noam" }), { kind: "voice" });
  assert.ok(plain.ok && same(plain.value, (brick(BASE, { voiceId: "noam" }) as { value: ClientVoice }).value));
  // An unknown card in choice mode changes nothing.
  const unknown = receptionApply(served, draftOf(served, { voiceId: "nobody" }, CHOICE), { kind: "voice" }, { choice: CHOICE });
  assert.ok(unknown.ok && unknown.value === served);
});

test("engine / language / scale edits: reception has no such control → the same voice object, nothing dirty", () => {
  for (const edit of [{ kind: "engine" }, { kind: "language" }, { kind: "scale", key: "warmth" }] as VoiceModuleEdit[]) {
    const r = receptionApply(BASE, draftOf(BASE, { engineOption: "x", language: { preferred: "he" }, style: { warmth: 4 } }), edit);
    assert.ok(r.ok && r.value === BASE, `${edit.kind}: unchanged`);
  }
});

test("the cards: the choice's order (recommended interleaved f | m, then the rest), names, samples, featured; previewRate", () => {
  const p = receptionModuleProps({ value: BASE, isAdmin: false, developerMode: false, showPace: true, choice: CHOICE });
  assert.deepEqual(p.voices.map((v) => v.id), ["voice-101", "voice-102", "voice-104", "voice-103"].map(voiceSlug));
  assert.deepEqual(p.voices.map((v) => v.gender), ["female", "male", "female", "male"]);
  assert.deepEqual(p.voices.map((v) => !!v.featured), [true, true, true, false]);
  assert.equal(p.voices[0].sampleUrl, CHOICE.options[0].sampleUrl);
  assert.ok(!("sampleUrl" in p.voices[1]), "no sample → no listen");
  assert.equal(p.voices[0].name, "Liat", "the one name map");
  assert.equal(p.previewRate, listenPlaybackRate(CHOICE, BASE));
  const names = receptionModuleProps({ value: BASE, isAdmin: false, developerMode: false, choice: CHOICE, nameOf: (id) => `N-${id}` });
  assert.equal(names.voices[0].name, "N-voice-101", "the page's own name helper");
  // Without a choice: the slug list with the listed samples.
  const list = receptionModuleProps({ value: BASE, isAdmin: false, developerMode: false, availableVoices: ["liat", "noam", "zz"], sampleUrl: (id, style) => (id === "liat" ? `/s/${id}/${style}` : null) });
  assert.deepEqual(list.voices.map((v) => [v.id, v.sampleUrl ?? null, !!v.featured]), [["liat", "/s/liat/warm", true], ["noam", null, true], ["zz", null, false]]);
  assert.equal(list.previewRate, 1);
});

console.log(`voice-module-adapters-reception: ${passed} passed`);
