// The voice module's own lines from DATA (VP 16/12: no site JSX; nothing a vox owner or admin sees today is lost),
// each shown when its data is given and absent when not, its words in fr / en / he (./messages.ts):
//   engineStatus (autoMeans, storedMismatch, adminPinned) under the engine row; languageNote; voiceNote (its
//   « Écoutez-la » form only with a sample on the selected card); currentVoiceOutsideList (+ its « Écouter »);
//   listenHint (its mic form with the mic card); testingScales (« en test »: admins only);
//   stopVoicePreview(): the bar's save stops playback BEFORE the PATCH;
//   the vox adapter fills that data from the view (voxModuleProps); reception passes none.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-adapters-hooks.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_VOICE_V2, parseVoiceV2 } from "tamara-voice";
import { scaleState, styleControls, type StyleViewer } from "tamara-voice/ui-core/voice-style";

import { registerVoicePreview, stopVoicePreview } from "../../components/voice-module/VoiceCards";
import { VoiceModule } from "../../components/voice-module/VoiceModule";
import { VOICE_MODULE_MESSAGES } from "../../components/voice-module/messages";
import { receptionModuleProps } from "../../components/voice-module-adapters/reception";
import { CLIENT_DEFAULT_VOICE } from "../../components/bricks/voice/voice-client";
import type { VoiceModuleCapabilities, VoiceModuleDraft } from "../../components/voice-module/types";
import { saveVoxVoice, stateForView, voxApply, voxDraft, voxModuleProps, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { VoxVoiceSection } from "../../components/voice-module-adapters/VoxVoiceSection";
import { voxMessages } from "../../components/vox/i18n";
import type { VoiceStyleIO } from "../../components/vox/voice-style-client";
import { draftFromView } from "../../components/vox/voice-style-draft";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { VoxVoiceChoice } from "../../components/vox/voices";
import { tenantVoiceProfile, toBrowserView, type BrowserVoiceView } from "../../lib/voice/connector-voice-view";
import { MOCK_BY_OPTION, MOCK_ENGINE_CHOICE, MOCK_LEGACY_CHOICE, OPT_A, OPT_B } from "./fixtures/engine-choice-mock";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const CAP: VoiceModuleCapabilities = { engineRow: true, languageRow: false, presets: false, pace: false, fineScales: ["warmth"], moreSettings: true, developer: false, admin: false, micTest: false };
const DRAFT: VoiceModuleDraft = { engineId: "std", language: null, voiceId: "liat", preset: null, pace: null, scales: { warmth: 2 } };
const VOICES = [{ id: "liat", name: "Liat", gender: "female" as const, featured: true }];
const ENGINES = [{ id: "std", label: "Standard" }];
const mod = (over: Record<string, unknown> = {}, cap: Partial<VoiceModuleCapabilities> = {}) =>
  renderToStaticMarkup(h(VoiceModule, { locale: "fr", capabilities: { ...CAP, ...cap }, voices: VOICES, engines: ENGINES, value: DRAFT, onChange() {}, ...over }));
const wrap = (node: ReactNode) => renderToStaticMarkup(h(VoxIntlProvider, { locale: "fr", messages: voxMessages("fr") }, node));

const stored = (over: Record<string, unknown> = {}) => {
  const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, ...over });
  assert.ok(r.ok);
  return r.value;
};
function viewOf(voice: unknown, viewer: StyleViewer): BrowserVoiceView {
  const controls = styleControls("openai", viewer, {}).flatMap((c) => {
    const s = scaleState(voice, c.key);
    return s ? [{ key: c.key, inTest: c.inTest, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset }] : [];
  });
  return toBrowserView({ profile: tenantVoiceProfile(voice), engine: "openai", model: "mock-model-1", ifMatch: "0000000000000001", display: { controls, languages: [{ code: "fr", isDefault: true }] } });
}
const OPENAI = stored({ engine: "openai", style: { speed: 3, warmth: 4 } });
const CHOICE: VoxVoiceChoice = {
  current: "dana",
  options: [
    { slug: "liat", label: "Liat", gender: "f", recommended: true },
    { slug: "dana", label: "Dana", gender: "f", recommended: false },
  ],
};

async function main() {
  console.log("voice module lines from data");
  const LOCALES = ["fr", "en", "he"] as const;
  const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

  await test("engineStatus: each line only when given, under the engine row, in fr / en / he; none without the row", () => {
    for (const l of LOCALES) {
      const m = VOICE_MODULE_MESSAGES[l];
      const html = (st: object, cap: Partial<VoiceModuleCapabilities> = {}) => renderToStaticMarkup(h(VoiceModule, { locale: l, capabilities: { ...CAP, ...cap }, voices: VOICES, engines: ENGINES, value: DRAFT, onChange() {}, engineStatus: st }));
      const auto = html({ autoMeans: "Engine-Mock 1" });
      assert.ok(plain(auto).includes(m.autoMeans.replace(/<\/?engine>/g, "").replace("{name}", "Engine-Mock 1")), `${l}: autoMeans`);
      assert.ok(auto.includes("data-voice-engine-name") && !auto.includes("data-voice-stored-mismatch") && !auto.includes("data-voice-admin-pinned"), `${l}: only that line`);
      assert.ok(auto.indexOf("data-voice-engine-status") > auto.indexOf('data-voice-row="engine"') && auto.indexOf("data-voice-engine-status") < auto.indexOf("data-voice-cards"), `${l}: under the engine row`);
      const mis = html({ storedMismatch: { language: "LANG-MOCK", engine: "Engine-Mock 2" } });
      assert.ok(mis.includes("data-voice-stored-mismatch") && plain(mis).includes("LANG-MOCK") && plain(mis).includes("Engine-Mock 2"), `${l}: storedMismatch`);
      const pin = html({ adminPinned: true });
      assert.ok(pin.includes("data-voice-admin-pinned") && plain(pin).includes(m.adminOnly), `${l}: the admin-pin tag`);
      assert.ok(!html({}).includes("data-voice-engine-status"), `${l}: empty status → nothing`);
      assert.ok(!mod().includes("data-voice-engine-status"), `${l}: not given → nothing`);
      assert.ok(!html({ autoMeans: "X" }, { engineRow: false }).includes("data-voice-engine-status"), `${l}: no engine row → nothing`);
    }
  });

  await test("languageNote / voiceNote / currentVoiceOutsideList / listenHint: each only when given, in fr / en / he", () => {
    const SAMPLED = [{ ...VOICES[0], sampleUrl: "/s/liat" }];
    for (const l of LOCALES) {
      const m = VOICE_MODULE_MESSAGES[l];
      const r = (over: Record<string, unknown>, voices: object[] = VOICES, cap: Partial<VoiceModuleCapabilities> = {}) =>
        plain(renderToStaticMarkup(h(VoiceModule, { locale: l, capabilities: { ...CAP, languageRow: true, ...cap }, voices, engines: ENGINES, languages: [{ id: "fr", label: "FR" }, { id: "en", label: "EN" }], value: DRAFT, onChange() {}, ...over })));
      assert.ok(r({ languageNote: "chooseLanguage" }).includes(m.chooseLanguage) && !r({}).includes(m.chooseLanguage), `${l}: languageNote`);
      assert.ok(r({ voiceNote: "closestLanguage" }, SAMPLED).includes(m.closestLanguage), `${l}: closest (language), with a sample`);
      assert.ok(r({ voiceNote: "closestLanguage" }).includes(m.closestLanguageNoSample), `${l}: closest (language), no sample`);
      assert.ok(r({ voiceNote: "closestEngine" }, SAMPLED).includes(m.closestEngine) && r({ voiceNote: "closestEngine" }).includes(m.closestEngineNoSample), `${l}: closest (engine)`);
      assert.ok(r({ voiceNote: "chooseVoice" }).includes(m.chooseVoice), `${l}: choose a voice`);
      assert.ok(![m.chooseVoice, m.closestLanguageNoSample, m.closestEngineNoSample].some((x) => r({}).includes(x)), `${l}: no voiceNote → none`);
      const outside = r({ currentVoiceOutsideList: { name: "Dana", gender: "female", sampleUrl: "/s/dana" } });
      assert.ok(outside.includes(m.currentVoice.replace("{name}", "Dana")), `${l}: the outside voice`);
      assert.ok(renderToStaticMarkup(h(VoiceModule, { locale: l, capabilities: CAP, voices: VOICES, value: DRAFT, onChange() {}, currentVoiceOutsideList: { name: "Dana", gender: "female", sampleUrl: "/s/dana" } })).includes('data-voice-listen="__current-outside__"'), `${l}: its « Écouter »`);
      assert.ok(!renderToStaticMarkup(h(VoiceModule, { locale: l, capabilities: CAP, voices: VOICES, value: DRAFT, onChange() {}, currentVoiceOutsideList: { name: "Dana", gender: "female" } })).includes("data-voice-listen"), `${l}: no sample → no « Écouter »`);
      assert.ok(!r({}).includes(m.currentVoice.replace("{name}", "Dana")), `${l}: not given → none`);
      assert.ok(r({ listenHint: true }, SAMPLED).includes(m.listenHint), `${l}: the listen hint with a sample`);
      assert.ok(!r({ listenHint: true }).includes(m.listenHint), `${l}: no sample → no hint`);
      assert.ok(!r({}, SAMPLED).includes(m.listenHint), `${l}: not given → no hint`);
      assert.ok(r({ listenHint: true, startTest: async () => assert.fail("never") }, SAMPLED, { micTest: true }).includes(m.listenHintMic), `${l}: its mic form with the mic card`);
    }
  });

  await test("testingScales: « en test » tags + the hint ONLY for an admin, only on a shown scale, in fr / en / he", () => {
    for (const l of LOCALES) {
      const m = VOICE_MODULE_MESSAGES[l];
      const r = (over: Record<string, unknown>, cap: Partial<VoiceModuleCapabilities> = {}) => renderToStaticMarkup(h(VoiceModule, { locale: l, capabilities: { ...CAP, ...cap }, voices: VOICES, value: DRAFT, onChange() {}, ...over }));
      const admin = r({ testingScales: ["warmth"] }, { admin: true });
      assert.match(admin, new RegExp(`data-vm-scale-tag="true"[^>]*>${m.testing}<`), `${l}: the tag`);
      assert.ok(plain(admin).includes(m.testingHint) && admin.includes("data-voice-testing-hint"), `${l}: the hint`);
      assert.ok(!r({ testingScales: ["warmth"] }).includes("data-vm-scale-tag"), `${l}: a non-admin never sees it`);
      assert.ok(!r({}, { admin: true }).includes("data-vm-scale-tag"), `${l}: not given → none`);
      assert.ok(!r({ testingScales: ["emotion"] }, { admin: true }).includes("data-vm-scale-tag"), `${l}: a scale not shown → none`);
    }
  });

  await test("(d) stopVoicePreview stops every registered player; the bar's save stops playback BEFORE the PATCH", async () => {
    const log: string[] = [];
    const off = registerVoicePreview({ stop: () => log.push("stop") });
    stopVoicePreview();
    assert.deepEqual(log, ["stop"]);
    off();
    stopVoicePreview();
    assert.deepEqual(log, ["stop"], "unregistered → not stopped");
    const reg = registerVoicePreview({ stop: () => log.push("stop") });
    const v = viewOf(OPENAI, "tenant");
    const s0: VoiceStyleState = { view: v, draft: draftFromView(v, "liat"), status: null };
    const s = voxApply(s0, { ...voxDraft(s0), pace: 0 }, { kind: "pace" });
    const io: VoiceStyleIO = { saveVoice: async () => (log.push("patch"), { status: 200, body: v }), fetchVoiceView: async () => assert.fail("no GET") };
    await saveVoxVoice(s, [{ kind: "pace" }], { io, connectorId: "c-mock", stopPlayback: stopVoicePreview });
    assert.deepEqual(log, ["stop", "stop", "patch"], "stop, then the request");
    reg();
  });

  await test("the vox adapter fills the data from the view; reception passes none", () => {
    const base: BrowserVoiceView = { ...viewOf(OPENAI, "tenant"), engineChoice: MOCK_ENGINE_CHOICE, byOption: MOCK_BY_OPTION, byLanguage: MOCK_BY_OPTION[OPT_A].byLanguage as BrowserVoiceView["byLanguage"] };
    const V = (s: VoiceStyleState, choice: VoxVoiceChoice | null = null, samples = {}, admin = false) => voxModuleProps(s, choice, samples, { admin, micTest: false, labels: { autoEngine: "AUTO", language: (c) => `LANG-${c}` } });
    assert.ok(V(stateForView(base, "liat", true)).engineStatus?.autoMeans, "« Comme le compte » → autoMeans");
    assert.equal(V(stateForView({ ...base, engineChoice: { ...MOCK_ENGINE_CHOICE, current: OPT_B } }, "liat", true)).engineStatus?.autoMeans, undefined, "explicit → none");
    assert.equal(V(stateForView(base, "liat", false)).engineStatus, undefined, "switch off → no status");
    const pinned = { ...base, engineChoice: { ...MOCK_ENGINE_CHOICE, current: OPT_B, options: MOCK_ENGINE_CHOICE.options.map((o) => (o.key === OPT_B ? { ...o, adminOnly: true as const } : o)) } };
    assert.equal(V(stateForView(pinned, "liat", true)).engineStatus?.adminPinned, true);
    const legacy = { ...base, profile: { voiceId: "ella", language: { preferred: "he" as const } }, display: { controls: [], languages: (["fr", "en"] as const).map((code) => ({ code, isDefault: code === "fr" })) }, engineChoice: MOCK_LEGACY_CHOICE, byLanguage: MOCK_BY_OPTION[OPT_B].byLanguage as BrowserVoiceView["byLanguage"] };
    assert.equal(V(stateForView(legacy, "ella", true)).engineStatus?.storedMismatch?.language, "LANG-he", "legacy → the mismatch line (the language's site label)");
    const v = viewOf(OPENAI, "tenant");
    const s: VoiceStyleState = { view: v, draft: draftFromView(v, ""), status: null };
    assert.deepEqual(V(s, CHOICE, { dana: { fr: "/s/dana/fr" } }).currentVoiceOutsideList, { name: "Dana", gender: "female", sampleUrl: "/s/dana/fr" });
    assert.equal(V(s, { ...CHOICE, current: "liat" }).currentVoiceOutsideList, undefined, "a listed current voice → none");
    assert.equal(V(s).listenHint, true, "vox: the hint (the module shows it only with a sample)");
    const admin = viewOf(OPENAI, "admin");
    assert.deepEqual(V({ view: admin, draft: draftFromView(admin, "liat"), status: null }, null, {}, true).testingScales, ["warmth", "emotion"]);
    assert.equal(V(s).testingScales, undefined, "a tenant's view: none");
    const html = wrap(h(VoxVoiceSection, { locale: "fr", connectorId: "c-mock", target: { viewer: "admin", userId: "u-mock" }, view: admin, voiceChoice: null, samples: {}, write: true }));
    assert.equal((html.match(/data-vm-scale-tag/g) ?? []).length, 2, "the section: two « en test » tags for an admin");
    const rec = receptionModuleProps({ value: CLIENT_DEFAULT_VOICE, isAdmin: true, developerMode: true, showPace: true }) as unknown as Record<string, unknown>;
    for (const k of ["engineStatus", "languageNote", "voiceNote", "currentVoiceOutsideList", "listenHint", "testingScales"]) assert.ok(!(k in rec), `reception passes no ${k}`);
  });

  console.log(`voice-module-adapters-hooks: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
