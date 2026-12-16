// The voice module's site hooks (VP 16/12: nothing a vox owner or admin sees today is lost), each present when
// given and absent when not:
//   (a) slots.engineNote under the engine row (only when that row shows);
//   (b) scaleTags: a small label beside a shown fine scale (« en test »);
//   (c) slots.voiceNote under the cards;
//   (d) stopVoicePreview(): stops every registered « Écouter » player; the bar's save stops playback BEFORE the PATCH;
//   plus the vox adapter's content for them (voxExtras + VoxVoiceSection): EngineSelect's autoMeans hint,
//   storedMismatch line and admin-pin tag; the current voice outside the list; the « Écouter » hint; « en test »
//   for an admin's view only, with today's words.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-adapters-hooks.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_VOICE_V2, parseVoiceV2 } from "tamara-voice";
import { scaleState, styleControls, type StyleViewer } from "tamara-voice/ui-core/voice-style";

import { registerVoicePreview, stopVoicePreview } from "../../components/voice-module/VoiceCards";
import { VoiceModule } from "../../components/voice-module/VoiceModule";
import type { VoiceModuleCapabilities, VoiceModuleDraft } from "../../components/voice-module/types";
import { saveVoxVoice, stateForView, voxApply, voxDraft, voxExtras, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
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
const NOTE = h("p", { "data-mock-note": "" }, "NOTE-MOCK");
const wrap = (node: ReactNode) => renderToStaticMarkup(h(VoxIntlProvider, { locale: "fr", messages: voxMessages("fr") }, node));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/[ \t\n\r]+/g, " ");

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
  console.log("voice module site hooks");

  await test("(a) slots.engineNote: under the engine row when given; absent when not given or without the row", () => {
    const on = mod({ slots: { engineNote: NOTE } });
    assert.ok(on.includes("data-voice-engine-note") && on.includes("NOTE-MOCK"));
    assert.ok(on.indexOf("data-voice-engine-note") > on.indexOf('data-voice-row="engine"') && on.indexOf("data-voice-engine-note") < on.indexOf("data-voice-cards"), "under the engine row, above the cards");
    assert.ok(!mod().includes("data-voice-engine-note"), "not given → nothing");
    assert.ok(!mod({ slots: { engineNote: NOTE } }, { engineRow: false }).includes("NOTE-MOCK"), "no engine row → no note");
  });

  await test("(b) scaleTags: a tag beside a SHOWN fine scale when given; none otherwise", () => {
    const on = mod({ scaleTags: { warmth: "TAG-MOCK" } });
    assert.match(on, /data-vm-scale="warmth"[\s\S]*?data-vm-scale-tag="true"[^>]*>TAG-MOCK</);
    assert.ok(!mod().includes("data-vm-scale-tag"), "not given → none");
    assert.ok(!mod({ scaleTags: { emotion: "TAG-MOCK" } }).includes("TAG-MOCK"), "a tag for a scale not shown → none");
  });

  await test("(c) slots.voiceNote: under the cards when given; absent when not", () => {
    const on = mod({ slots: { voiceNote: NOTE } });
    assert.ok(on.includes("data-voice-note-slot") && on.indexOf("NOTE-MOCK") > on.indexOf("data-voice-cards"));
    assert.ok(!mod().includes("data-voice-note-slot"));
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

  await test("vox engine note: autoMeans only on « Comme le compte »; the legacy mismatch line; the admin-pin tag (today's words)", () => {
    const base: BrowserVoiceView = { ...viewOf(OPENAI, "tenant"), engineChoice: MOCK_ENGINE_CHOICE, byOption: MOCK_BY_OPTION, byLanguage: MOCK_BY_OPTION[OPT_A].byLanguage as BrowserVoiceView["byLanguage"] };
    const auto = voxExtras(stateForView(base, "liat", true), null, {}, false);
    assert.ok(auto.engine?.autoMeans && !auto.engine.mismatch && !auto.engine.adminPin);
    const explicit = voxExtras(stateForView({ ...base, engineChoice: { ...MOCK_ENGINE_CHOICE, current: OPT_B } }, "liat", true), null, {}, false);
    assert.equal(explicit.engine?.autoMeans, null, "an explicit option → no hint");
    assert.equal(voxExtras(stateForView(base, "liat", false), null, {}, false).engine, null, "no engine row → no note");
    const pinned = { ...base, engineChoice: { ...MOCK_ENGINE_CHOICE, current: OPT_B, options: MOCK_ENGINE_CHOICE.options.map((o) => (o.key === OPT_B ? { ...o, adminOnly: true as const } : o)) } };
    assert.equal(voxExtras(stateForView(pinned, "liat", true), null, {}, false).engine?.adminPin, true);
    const legacy = { ...base, profile: { voiceId: "ella", language: { preferred: "he" as const } }, display: { controls: [], languages: (["fr", "en"] as const).map((code) => ({ code, isDefault: code === "fr" })) }, engineChoice: MOCK_LEGACY_CHOICE, byLanguage: MOCK_BY_OPTION[OPT_B].byLanguage as BrowserVoiceView["byLanguage"] };
    assert.ok(voxExtras(stateForView(legacy, "ella", true), null, {}, false).engine?.mismatch, "legacy → the mismatch line");
    const html = wrap(h(VoxVoiceSection, { locale: "fr", connectorId: "c-mock", target: { viewer: "tenant" }, view: pinned, voiceChoice: null, samples: {}, write: true, engineChoiceOn: true }));
    assert.ok(html.includes("data-engine-admin-only") && text(html).includes("(réglage administrateur)"), "the pin tag in the engine note");
    const legacyHtml = wrap(h(VoxVoiceSection, { locale: "fr", connectorId: "c-mock", target: { viewer: "tenant" }, view: legacy, voiceChoice: null, samples: {}, write: true, engineChoiceOn: true }));
    assert.ok(text(legacyHtml).includes("La langue enregistrée (Hébreu) n'est pas parlée par ce moteur"), "the mismatch line");
  });

  await test("vox voice note: the current voice outside the list (+ its « Écouter »), the « Écouter » hint only with a sample", () => {
    const v = viewOf(OPENAI, "tenant");
    const s: VoiceStyleState = { view: v, draft: draftFromView(v, ""), status: null };
    const x = voxExtras(s, CHOICE, { dana: { fr: "/s/dana/fr" } }, false);
    assert.equal(x.outside?.voice.slug, "dana");
    assert.equal(x.outside?.sampleUrl, "/s/dana/fr");
    assert.equal(x.voiceHintKey, "account.voiceStyle.voiceHint");
    assert.equal(voxExtras(s, CHOICE, {}, false).voiceHintKey, null, "no sample → no hint");
    assert.equal(voxExtras(s, CHOICE, { liat: { fr: "/s" } }, true).voiceHintKey, "account.voiceStyle.voiceHintMic", "with the mic: its form");
    assert.equal(voxExtras(s, { ...CHOICE, current: "liat" }, {}, false).outside, null, "a listed current voice → no line");
    const html = wrap(h(VoxVoiceSection, { locale: "fr", connectorId: "c-mock", target: { viewer: "tenant" }, view: v, voiceChoice: CHOICE, samples: { dana: { fr: "/s/dana/fr" } }, write: true }));
    assert.ok(html.includes("data-voice-outside") && html.includes('data-listen="dana"'), "the outside row + its listen, in the voiceNote slot");
    assert.ok(text(html).includes("fait entendre la voix seule"), "the hint");
  });

  await test("vox « en test »: tags + the hint for an admin's view only (the server sends inTest controls to an admin)", () => {
    const admin = viewOf(OPENAI, "admin");
    assert.deepEqual(voxExtras({ view: admin, draft: draftFromView(admin, "liat"), status: null }, null, {}, false).inTest, ["warmth", "emotion"]);
    const tenant = viewOf(OPENAI, "tenant");
    assert.deepEqual(voxExtras({ view: tenant, draft: draftFromView(tenant, "liat"), status: null }, null, {}, false).inTest, []);
    const html = wrap(h(VoxVoiceSection, { locale: "fr", connectorId: "c-mock", target: { viewer: "admin", userId: "u-mock" }, view: admin, voiceChoice: null, samples: {}, write: true }));
    assert.equal((html.match(/data-vm-scale-tag/g) ?? []).length, 2, "two « en test » tags");
    assert.ok((text(html).match(/visible par les administrateurs uniquement/g) ?? []).length === 1, "the hint once");
    const tHtml = wrap(h(VoxVoiceSection, { locale: "fr", connectorId: "c-mock", target: { viewer: "tenant" }, view: tenant, voiceChoice: null, samples: {}, write: true }));
    assert.ok(!tHtml.includes("data-vm-scale-tag") && !tHtml.includes("data-in-test-hint"), "a tenant: none");
  });

  console.log(`voice-module-adapters-hooks: ${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
