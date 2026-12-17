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
import { micProfileFor, stateDirty, stateForView, voxAcceptsEdit, voxApply, voxCapabilities, voxDraft, voxSaveBody, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { patienceToScreen, screenToPatience } from "../../components/bricks/voice/voice-ui";
import type { VoxVoiceChoice } from "../../components/vox/voices";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { tenantVoiceProfile, toBrowserView, type BrowserVoiceView } from "../../lib/voice/connector-voice-view";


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
/** One module edit on a state: the module's draft with that control changed, then voxApply. */

// VP 18/12: vox shows « Plus de réglages » + « Réglages développeur » like reception. The view carries the stored
// keys (tamaraVlad's back end: patience 1..5 as stored, bargeIn, noiseReduction, languageLock, keyTerms,
// pronunciations, advanced { minInterruptionMs, idleHangupSec, maxDurationMin, speed }); here they are planted on a
// view the server builds today, exactly as his view will carry them.
const MORE = { patience: 3, bargeIn: true, noiseReduction: 8, languageLock: false, keyTerms: ["Prestige"], pronunciations: [{ term: "SAV", sayAs: "S A V" }], advanced: { minInterruptionMs: 400, idleHangupSec: 30, maxDurationMin: 15, speed: null } };
const withMore = (v: BrowserVoiceView): BrowserVoiceView => ({ ...v, profile: { ...(v.profile as object), ...MORE } as unknown as BrowserVoiceView["profile"] });
const BASE = viewOf(stored(), "openai", "tenant");
// A view WITHOUT the stored keys (a back end that doesn't send them): both sections must stay off.
const KEYS = ["patience", "bargeIn", "noiseReduction", "languageLock", "keyTerms", "pronunciations", "advanced"];
const bare = (v: BrowserVoiceView): BrowserVoiceView => ({ ...v, profile: Object.fromEntries(Object.entries(v.profile ?? {}).filter(([k]) => !KEYS.includes(k))) as unknown as BrowserVoiceView["profile"] });
const S = (v: BrowserVoiceView = withMore(BASE)): VoiceStyleState => stateForView(v, "liat", false);
const apply = (s: VoiceStyleState, over: Partial<VoiceModuleDraft>, e: VoiceModuleEdit, role: "lead" | "voice" = "lead") => voxApply(s, { ...voxDraft(s), ...over }, e, role);

async function main() {
  await test("no stored keys in the view (back end not there yet) → both sections OFF, nothing half-works", () => {
    const s = S(bare(BASE));
    assert.equal(s.more, null);
    const c = voxCapabilities(s, VIEWER, "lead");
    assert.equal(c.moreSettings, false);
    assert.equal(c.developer, false);
    assert.equal(c.patience, false);
    assert.equal(c.devLimits, false);
  });
  await test("lead: every « Plus de réglages » field + the limits + the exact speed; the admin engine kit stays off", () => {
    const c = voxCapabilities(S(), VIEWER, "lead");
    for (const k of ["moreSettings", "developer", "patience", "bargeIn", "languageLock", "noise", "keyTerms", "pronunciations", "devLimits", "devSpeed"] as const) assert.equal(c[k], true, `lead: ${k}`);
    assert.equal(c.adminEngine, false, "the admin kit is the next PR");
  });
  await test("lend-voice: the listening fields + the limits; pronunciations, the exact speed, style and engine HIDDEN", () => {
    const c = voxCapabilities(S(), VIEWER, "voice");
    for (const k of ["moreSettings", "developer", "patience", "bargeIn", "languageLock", "noise", "keyTerms", "devLimits"] as const) assert.equal(c[k], true, `lend: ${k}`);
    for (const k of ["pronunciations", "devSpeed", "pace", "presets", "engineRow", "voiceChoice"] as const) assert.equal(c[k], false, `lend: ${k} hidden`);
    assert.deepEqual(c.fineScales, [], "lend: no fine scale");
  });
  await test("the module's draft: patience flipped as reception, the rest as stored", () => {
    const d = voxDraft(S());
    assert.equal(d.patience, patienceToScreen(3));
    assert.equal(d.bargeIn, true);
    assert.deepEqual(d.keyTerms, ["Prestige"]);
    assert.deepEqual(d.dev, { limits: { minInterruptionMs: 400, idleHangupSec: 30, maxDurationMin: 15 }, speed: null });
  });
  await test("lead: an edit sends ONLY its key (patience stored as the contract's value, not the screen's)", () => {
    const s0 = S();
    const s1 = apply(s0, { patience: 5 }, { kind: "patience" });
    assert.ok(stateDirty(s1), "dirty after the edit");
    const body = voxSaveBody(s1, s1.draft, [{ kind: "patience" }], "lead")!;
    assert.deepEqual(body.profile, { patience: screenToPatience(5) });
    assert.equal(body.engineTag, s0.view.engineTag);
    assert.equal(body.ifMatch, s0.view.ifMatch);
  });
  await test("lead: several edits → exactly their keys, the limits under advanced", () => {
    let s = S();
    s = apply(s, { bargeIn: false }, { kind: "bargeIn" });
    s = apply(s, { dev: { limits: { minInterruptionMs: 400, idleHangupSec: 60, maxDurationMin: 15 }, speed: null } }, { kind: "devLimit", key: "idleHangupSec" });
    s = apply(s, { dev: { limits: { minInterruptionMs: 400, idleHangupSec: 60, maxDurationMin: 15 }, speed: 1.2 } }, { kind: "devSpeed" });
    const body = voxSaveBody(s, s.draft, [{ kind: "bargeIn" }, { kind: "devLimit", key: "idleHangupSec" }, { kind: "devSpeed" }], "lead")!;
    assert.deepEqual(body.profile, { bargeIn: false, advanced: { idleHangupSec: 60, speed: 1.2 } });
  });
  await test("lead: a voice edit + a « Plus de réglages » edit travel together", () => {
    let s = S();
    s = apply(s, { voiceId: "noam" }, { kind: "voice" });
    s = apply(s, { keyTerms: ["Prestige", "Ashdod"] }, { kind: "keyTerms" });
    const body = voxSaveBody(s, s.draft, [{ kind: "voice" }, { kind: "keyTerms" }], "lead")!;
    assert.deepEqual(body.profile, { voiceId: "noam", keyTerms: ["Prestige", "Ashdod"] });
  });
  await test("lend-voice: pronunciations and the exact speed are REFUSED (state unchanged, nothing sent); patience goes", () => {
    const s0 = S();
    assert.equal(voxAcceptsEdit("voice", { kind: "pronunciations" }), false);
    assert.equal(voxAcceptsEdit("voice", { kind: "devSpeed" }), false);
    assert.equal(voxAcceptsEdit("voice", { kind: "patience" }), true);
    assert.equal(apply(s0, { pronunciations: [] }, { kind: "pronunciations" }, "voice"), s0, "pronunciations refused");
    assert.equal(apply(s0, { dev: { limits: { minInterruptionMs: 400, idleHangupSec: 30, maxDurationMin: 15 }, speed: 2 } }, { kind: "devSpeed" }, "voice"), s0, "exact speed refused");
    const s1 = apply(s0, { patience: 1 }, { kind: "patience" }, "voice");
    const body = voxSaveBody(s1, s1.draft, [{ kind: "patience" }, { kind: "pronunciations" }, { kind: "devSpeed" }], "voice")!;
    assert.deepEqual(body.profile, { patience: screenToPatience(1) }, "only the accepted key, whatever was recorded");
  });
  await test("back to the saved value → not dirty; a fresh view (after a save) rebuilds the values from it", () => {
    const s0 = S();
    const s1 = apply(s0, { bargeIn: false }, { kind: "bargeIn" });
    const s2 = apply(s1, { bargeIn: true }, { kind: "bargeIn" });
    assert.equal(stateDirty(s2), false);
    const saved = S(withMore({ ...BASE, ifMatch: "00000000000000ff" }));
    assert.equal(saved.more!.bargeIn, true);
  });
  await test("the MIC TEST's draft never carries the owner keys (its validator doesn't take them yet: tamaraVlad)", () => {
    let s = S();
    s = apply(s, { patience: 5 }, { kind: "patience" });
    s = apply(s, { keyTerms: ["Prestige", "Ashdod"] }, { kind: "keyTerms" });
    s = apply(s, { dev: { limits: { minInterruptionMs: 400, idleHangupSec: 60, maxDurationMin: 15 }, speed: 1.2 } }, { kind: "devSpeed" });
    s = apply(s, { voiceId: "noam" }, { kind: "voice" });
    const mic = micProfileFor(s) as Record<string, unknown>;
    for (const k of ["patience", "bargeIn", "noiseReduction", "languageLock", "keyTerms", "pronunciations", "advanced"]) assert.ok(!(k in mic), `mic draft: no ${k}`);
    assert.equal(mic.voiceId, "noam", "presence: the mic draft DOES carry the voice edit");
  });
  console.log(`voice-module-vox-more: ${passed} passed`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
