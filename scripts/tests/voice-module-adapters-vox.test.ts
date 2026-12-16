// Vox's site adapter for the ONE voice module (components/voice-module-adapters/vox.ts):
//   - the capabilities: engineRow = the page's engine-choice rule (the state carries it), languageRow = the view
//     offers languages, fineScales = the SERVER's visible controls ∩ { warmth, emotion } (hidden stays hidden, also
//     after an engine change), pace = the view shows speed, presets off (step 2), moreSettings = fine scales,
//     developer = admin, micTest = the page's rule;
//   - each module edit = the block's own draft operation (pickVoice / changeLanguage / editDraftScale / withEngine);
//   - voxSaveBody, the v2 rule « a setting changes only when its own control was edited »: untouched → null (no
//     voice key, nothing sent); only the voice → only voiceId; only the pace → only style.speed; the language →
//     only language; presence control: a moved stop whose control has no edit is DROPPED;
//   - saveVoxVoice: the existing PATCH (ifMatch, the 409's saved view) unchanged.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-adapters-vox.test.ts
import assert from "node:assert/strict";

import { DEFAULT_VOICE_V2, parseVoiceV2 } from "tamara-voice";
import { scaleState, styleControls, type OpenedStyles, type StyleViewer } from "tamara-voice/ui-core/voice-style";

import type { VoiceModuleDraft, VoiceModuleEdit } from "../../components/voice-module/types";
import { saveVoxVoice, stateForView, voxApply, voxCapabilities, voxDraft, voxModuleProps, voxSaveBody, withEngine, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import type { VoiceStyleIO } from "../../components/vox/voice-style-client";
import { changeLanguage, draftFromView, editDraftScale, pickVoice } from "../../components/vox/voice-style-draft";
import type { VoxVoiceChoice } from "../../components/vox/voices";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { tenantVoiceProfile, toBrowserView, type BrowserVoiceView } from "../../lib/voice/connector-voice-view";
import { MOCK_BY_OPTION, MOCK_ENGINE_CHOICE, OPT_A, OPT_B } from "./fixtures/engine-choice-mock";

/** Reception's « Plus de réglages » fields: every one off on vox. */
const MORE_FIELDS_OFF = { patience: false, bargeIn: false, languageLock: false, noise: false, keyTerms: false, pronunciations: false };

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const stored = (over: Record<string, unknown> = {}) => {
  const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, ...over });
  assert.ok(r.ok);
  return r.value;
};
const LANGS = [
  { code: "fr" as const, isDefault: true },
  { code: "en" as const, isDefault: false },
  { code: "he" as const, isDefault: false },
];
let tag = 0;
/** A browser view built with ui-core as the server builds it (the hidden-control rule is the server's). */
function viewOf(voice: unknown, engine: RealtimeProvider | null, viewer: StyleViewer, languages = LANGS, opened: OpenedStyles = {}): BrowserVoiceView {
  const controls = engine
    ? styleControls(engine, viewer, opened).flatMap((c) => {
        const s = scaleState(voice, c.key);
        return s ? [{ key: c.key, inTest: c.inTest, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset }] : [];
      })
    : [];
  return toBrowserView({ profile: tenantVoiceProfile(voice), engine, model: engine ? "mock-model-1" : null, ifMatch: `00000000000000${String(++tag).padStart(2, "0")}`, display: { controls, languages: engine ? languages : [] } });
}
const CHOICE: VoxVoiceChoice = {
  current: "liat",
  options: [
    { slug: "liat", label: "Liat", gender: "f", recommended: true },
    { slug: "noam", label: "Noam", gender: "m", recommended: true },
    { slug: "dana", label: "Dana", gender: "f", recommended: false },
  ],
};
const LABELS = { autoEngine: "AUTO-MOCK", language: (code: string) => `LANG-${code}` };
const VIEWER = { admin: false, micTest: false, labels: LABELS };
const stateOf = (view: BrowserVoiceView, pick = "liat"): VoiceStyleState => ({ view, draft: draftFromView(view, pick), status: null });
/** One module edit on a state: the module's draft with that control changed, then voxApply. */
const edit = (s: VoiceStyleState, over: Partial<VoiceModuleDraft>, e: VoiceModuleEdit) => voxApply(s, { ...voxDraft(s), ...over }, e);

const OPENAI = stored({ engine: "openai", style: { speed: 3, warmth: 4 } });

async function main() {
  console.log("voice module × vox adapter");

  await test("capabilities: languages, pace, fine scales from the SERVER's controls; presets off; developer = admin; micTest = the page's rule", () => {
    const tenant = stateOf(viewOf(OPENAI, "openai", "tenant"));
    assert.deepEqual(voxCapabilities(tenant, { admin: false, micTest: false }), { engineRow: false, languageRow: true, presets: false, pace: true, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: false, ...MORE_FIELDS_OFF, devLimits: false, devSpeed: false, adminLanguageHint: false, adminFillers: false, adminSpeakingStyle: false, adminEngine: false });
    const admin = stateOf(viewOf(OPENAI, "openai", "admin"));
    assert.deepEqual(voxCapabilities(admin, { admin: true, micTest: true }), { engineRow: false, languageRow: true, presets: false, pace: true, fineScales: ["warmth", "emotion"], moreSettings: true, developer: true, admin: true, micTest: true, ...MORE_FIELDS_OFF, devLimits: false, devSpeed: false, adminLanguageHint: false, adminFillers: false, adminSpeakingStyle: false, adminEngine: false });
    const opened = stateOf(viewOf(OPENAI, "openai", "tenant", LANGS, { openai: ["warmth"] }));
    assert.deepEqual(voxCapabilities(opened, VIEWER).fineScales, ["warmth"], "a style the admin opened: that one only");
    const grok = stateOf(viewOf(stored({ engine: "xai", style: { warmth: 4 } }), "xai", "tenant"), "ella");
    // Voice v2 (tamara-voice 0.6.0): the server view shows the speed on Grok (native speed) → the pace; warmth stays hidden.
    assert.deepEqual([voxCapabilities(grok, VIEWER).pace, voxCapabilities(grok, VIEWER).fineScales], [true, []], "Grok tenant: the pace, no scale (a stored warmth stays hidden)");
    const none = stateOf(viewOf(OPENAI, null, "tenant"));
    assert.equal(voxCapabilities(none, VIEWER).languageRow, false, "no language offered → no row");
    // The draft the module shows.
    assert.deepEqual(voxDraft(admin), { engineId: null, language: "fr", voiceId: "liat", preset: null, pace: 3, scales: { warmth: 4, emotion: 2 } });
    // No exact speed on vox: the draft has no dev → the pace slider never reads « Custom » (voice-module-style.test.ts 9).
    assert.equal("dev" in voxDraft(admin), false, "vox draft: no exact speed");
  });

  await test("engine row: only with the engine-choice state; a control hidden for the chosen engine stays hidden", () => {
    const base: BrowserVoiceView = { ...viewOf(OPENAI, "openai", "tenant"), engineChoice: MOCK_ENGINE_CHOICE, byOption: MOCK_BY_OPTION, byLanguage: MOCK_BY_OPTION[OPT_A].byLanguage as BrowserVoiceView["byLanguage"] };
    assert.equal(voxCapabilities(stateForView(base, "liat", false), VIEWER).engineRow, false, "switch off → no row");
    const on = stateForView(base, "liat", true);
    const p = voxModuleProps(on, null, {}, VIEWER);
    assert.equal(p.capabilities.engineRow, true);
    assert.deepEqual(p.engines!.map((e) => e.id), ["auto", ...MOCK_ENGINE_CHOICE.options.map((o) => o.key)]);
    // OPT_B (the mock's Grok option) shows no control: after the engine edit, no pace, no fine scale.
    const b = edit(on, { engineId: OPT_B }, { kind: "engine" });
    assert.equal(b.engine!.option, OPT_B);
    assert.deepEqual(b, withEngine(on, OPT_B), "a module engine edit = withEngine");
    assert.deepEqual([voxCapabilities(b, VIEWER).pace, voxCapabilities(b, VIEWER).fineScales], [false, []], "hidden on that engine → hidden");
  });

  await test("each module edit = the block's own draft operation", () => {
    const v = viewOf(OPENAI, "openai", "admin");
    const s = stateOf(v);
    assert.deepEqual(edit(s, { voiceId: "noam" }, { kind: "voice" }).draft, pickVoice(s.draft, "noam"));
    assert.deepEqual(edit(s, { pace: 0 }, { kind: "pace" }).draft, editDraftScale(v, s.draft, "speed", 0));
    assert.deepEqual(edit(edit(s, { pace: 0 }, { kind: "pace" }), {}, { kind: "paceReset" }).draft.scales.find((x) => x.key === "speed")!.stop, 2, "« Réinitialiser » → the middle notch");
    assert.deepEqual(edit(s, { scales: { warmth: 1 } }, { kind: "scale", key: "warmth" }).draft, editDraftScale(v, s.draft, "warmth", 1));
    assert.deepEqual(edit(s, { language: "he" }, { kind: "language" }).draft, changeLanguage(v, s.draft, "he"));
    assert.equal(edit(s, { preset: "calm" }, { kind: "preset" }), s, "a preset (step 2): nothing");
    assert.equal(edit(s, { pace: 9 }, { kind: "pace" }), s, "out of range: nothing");
    // The cards: the recommended voices only (as the block), with the DRAFT language's samples.
    const p = voxModuleProps(s, CHOICE, { liat: { fr: "/s/liat/fr", en: "/s/liat/en" } }, VIEWER);
    assert.deepEqual(p.voices.map((x) => [x.id, x.name, x.gender, x.sampleUrl ?? null]), [["liat", "Liat", "female", "/s/liat/fr"], ["noam", "Noam", "male", null]]);
    assert.deepEqual(p.languages, [{ id: "fr", label: "LANG-fr" }, { id: "en", label: "LANG-en" }, { id: "he", label: "LANG-he" }]);
  });

  await test("voxSaveBody, v2: untouched → null (no voice key, nothing sent); each control → ONLY its own key", () => {
    const v = viewOf(OPENAI, "openai", "admin");
    const s = stateOf(v);
    assert.equal(voxSaveBody(s, s.draft, []), null, "untouched: no body at all");
    const voice = edit(s, { voiceId: "noam" }, { kind: "voice" });
    assert.deepEqual(voxSaveBody(voice, voice.draft, [{ kind: "voice" }]), { profile: { voiceId: "noam" }, engineTag: v.engineTag!, ifMatch: v.ifMatch }, "only the voice → only voiceId");
    const pace = edit(s, { pace: 1 }, { kind: "pace" });
    assert.deepEqual(voxSaveBody(pace, pace.draft, [{ kind: "pace" }])!.profile, { style: { speed: 1 } }, "only the pace → only style.speed");
    const lang = edit(s, { language: "en" }, { kind: "language" });
    assert.deepEqual(voxSaveBody(lang, lang.draft, [{ kind: "language" }])!.profile, { language: { preferred: "en" } }, "the language → only language");
    const warm = edit(s, { scales: { warmth: 0 } }, { kind: "scale", key: "warmth" });
    assert.deepEqual(voxSaveBody(warm, warm.draft, [{ kind: "scale", key: "warmth" }])!.profile, { style: { warmth: 0 } }, "a fine scale → only that key");
    // Moved back: nothing.
    const back = edit(pace, { pace: 3 }, { kind: "pace" });
    assert.equal(voxSaveBody(back, back.draft, [{ kind: "pace" }, { kind: "pace" }]), null, "a scale moved back → nothing");
    // Presence control: a moved stop whose control was NOT edited is dropped (the filter, not editedProfile, decides).
    const both = { ...voice, draft: editDraftScale(v, voice.draft, "speed", 0) };
    assert.deepEqual(voxSaveBody(both, both.draft, [{ kind: "voice" }])!.profile, { voiceId: "noam" }, "speed moved without a pace edit → dropped");
    assert.deepEqual(voxSaveBody(both, both.draft, [{ kind: "voice" }, { kind: "pace" }])!.profile, { voiceId: "noam", style: { speed: 0 } }, "control: with its edit it travels");
    assert.equal(voxSaveBody(both, both.draft, [{ kind: "scale", key: "emotion" }]), null, "only an unmoved emotion edit: the moved voice / speed have no edit → null");
  });

  await test("the engine: engineOption only with an engine edit; the equivalent voice rides with it", () => {
    const base: BrowserVoiceView = { ...viewOf(OPENAI, "openai", "tenant"), engineChoice: MOCK_ENGINE_CHOICE, byOption: MOCK_BY_OPTION, byLanguage: MOCK_BY_OPTION[OPT_A].byLanguage as BrowserVoiceView["byLanguage"] };
    const b = edit(stateForView(base, "liat", true), { engineId: OPT_B }, { kind: "engine" });
    const body = voxSaveBody(b, b.draft, [{ kind: "engine" }])!;
    assert.equal((body as { engineOption?: string }).engineOption, OPT_B);
    assert.ok(body.profile.voiceId, "the pre-selected equivalent voice (decision 7) travels with the engine edit");
    assert.equal(voxSaveBody(b, b.draft, [{ kind: "pace" }]), null, "mutant: without the engine edit, nothing (no engineOption, no voice)");
  });

  await test("saveVoxVoice: the existing PATCH (the filtered body, ifMatch); 200 → the answer's view; 409 → its saved view", async () => {
    const v = viewOf(OPENAI, "openai", "tenant");
    const s = edit(stateOf(v), { pace: 4 }, { kind: "pace" });
    const sent: unknown[] = [];
    const saved = viewOf(stored({ engine: "openai", style: { speed: 4 } }), "openai", "tenant");
    const io = (status: number, body: unknown): VoiceStyleIO => ({ saveVoice: async (_id, b) => (sent.push(b), { status, body }), fetchVoiceView: async () => assert.fail("no GET") });
    const ok = await saveVoxVoice(s, [{ kind: "pace" }], { io: io(200, saved), connectorId: "c-mock" });
    assert.deepEqual(sent[0], { profile: { style: { speed: 4 } }, engineTag: v.engineTag, ifMatch: v.ifMatch });
    assert.equal(ok!.view, saved);
    assert.equal(ok!.status?.kind, "saved");
    const stale = await saveVoxVoice(s, [{ kind: "pace" }], { io: io(409, { error: "stale", view: saved }), connectorId: "c-mock" });
    assert.equal(stale!.view, saved);
    assert.deepEqual(stale!.status, { kind: "error", sentence: { kind: "error", key: "stale" } });
    assert.equal(await saveVoxVoice(stateOf(v), [], { io: io(200, saved), connectorId: "c-mock" }), null, "nothing edited → no request");
    assert.equal(sent.length, 2);
  });

  console.log(`voice-module-adapters-vox: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
