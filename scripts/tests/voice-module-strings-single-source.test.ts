// The voice module is the SINGLE source of its strings (VP decision, the follow-up PR that deleted VoiceBrick).
// The module's string files (components/voice-module/{messages,style-messages,test-messages}.ts, more-fields/
// messages.ts, dev-fields/{dev,admin}-messages.ts) were COPIED from site catalogue keys, each citing its source key.
// Once VoiceBrick was gone, every source key that nothing else reads was removed from the catalogues
// (messages/{fr,en,he}.json, messages/vox/{fr,en}.json); the module's own string is now the original.
//   1. every key the module's strings were copied from (FORMER_SOURCES, frozen here: the citations are removed with
//      the keys) is ABSENT from its catalogues, in every locale — unless it is in STILL_USED, an explicit list where
//      each entry says who still reads it;
//   2. every STILL_USED key is still PRESENT (the list cannot go stale and hide a removable duplicate);
//   3. a « copied from » citation left in a module string file names a STILL_USED key only (a citation of a gone
//      key is removed with it);
//   4. presence controls: a module key re-added to messages/fr.json (in memory) → RED; a still-used key removed (in
//      memory) → RED.
// No DB, no network. Run with:  npx tsx scripts/tests/voice-module-strings-single-source.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

type Catalogue = "site" | "vox";
const CATALOGUES: Record<Catalogue, string[]> = {
  site: ["messages/fr.json", "messages/en.json", "messages/he.json"],
  vox: ["messages/vox/fr.json", "messages/vox/en.json"],
};
const catalogueOf = (key: string): Catalogue => (key.startsWith("Vox.") ? "vox" : "site");

/** Every source key the module's strings were copied from, as cited in its string files before the removal. */
export const FORMER_SOURCES: readonly string[] = [
  // components/voice-module/messages.ts (one citation per line)
  "AdminEngine.label",
  "Vox.settings.engine",
  "Vox.account.engineSelect.adminOnly",
  "Vox.account.voiceStyle.languageLabel",
  "VoiceBrick.voiceLabel",
  "VoiceBrick.genderFilter",
  "VoiceBrick.genderAll",
  "VoiceBrick.genderF",
  "VoiceBrick.genderM",
  "VoiceBrick.allVoices",
  "VoiceBrick.fewerVoices",
  "Vox.account.voiceName.listen",
  "Vox.account.engineSelect.autoMeans",
  "Vox.account.engineSelect.storedMismatch",
  "Vox.account.engineSelect.chooseLanguage",
  "Vox.account.voiceStyle.closestVoice",
  "Vox.account.voiceStyle.closestVoiceNoSample",
  "Vox.account.voiceStyle.closestEngineVoice",
  "Vox.account.voiceStyle.closestEngineVoiceNoSample",
  "Vox.account.voiceStyle.chooseVoice",
  "Vox.account.voiceStyle.chooseVoiceEngine",
  "Vox.account.agent.voiceCurrentNamed",
  "Vox.account.voiceName.unnamed.f",
  "Vox.account.voiceName.unnamed.m",
  "Vox.account.voiceStyle.voiceHint",
  "Vox.account.voiceStyle.voiceHintMic",
  "Vox.account.voiceStyle.inTest",
  "Vox.account.voiceStyle.inTestHint",
  // components/voice-module/style-messages.ts (header: VoiceBrick style.*, paceLabel, pace.*, paceReset; Bricks;
  // Vox.account.voiceStyle warmth / emotion and their stops)
  "VoiceBrick.styleLabel",
  "VoiceBrick.style.warm",
  "VoiceBrick.style.professional",
  "VoiceBrick.style.dynamic",
  "VoiceBrick.style.calm",
  "VoiceBrick.paceLabel",
  "VoiceBrick.pace.very_slow",
  "VoiceBrick.pace.slow",
  "VoiceBrick.pace.normal",
  "VoiceBrick.pace.fast",
  "VoiceBrick.pace.very_fast",
  "VoiceBrick.pace.custom",
  "VoiceBrick.paceReset",
  "Bricks.moreSettings",
  "Bricks.developerSettings",
  "Vox.account.voiceStyle.warmth",
  "Vox.account.voiceStyle.warmthLow",
  "Vox.account.voiceStyle.warmthHigh",
  "Vox.account.voiceStyle.emotion",
  "Vox.account.voiceStyle.emotionLow",
  "Vox.account.voiceStyle.emotionHigh",
  "Vox.account.voiceStyle.default",
  "Vox.account.voiceStyle.stop",
  "Vox.account.voiceStyle.stopDefault",
  // components/voice-module/more-fields/messages.ts (header list)
  ...[
    "patienceLabel", "patienceHint", "patienceMin", "patienceMax", "bargeInLabel", "bargeInOn", "bargeInOff",
    "languageLockLabel", "languageLockOn", "languageLockOff", "noiseLabel", "noiseHint", "noiseMin", "noiseMax",
    "keyTermsLabel", "keyTermsHint", "keyTermsPlaceholder", "remove", "add", "pronunciationsLabel",
    "pronunciationsHint", "saidAs", "termLabel", "sayAsLabel",
  ].map((k) => `VoiceBrick.${k}`),
  // components/voice-module/dev-fields/dev-messages.ts (header list)
  "VoiceBrick.developerHint",
  ...["minInterruptionMs", "idleHangupSec", "maxDurationMin", "speed"].flatMap((k) => [`VoiceBrick.advanced.${k}`, `VoiceBrick.advancedHint.${k}`]),
  "VoiceBrick.unit.ms",
  "VoiceBrick.unit.s",
  "VoiceBrick.unit.min",
  "VoiceBrick.speedFollowsPace",
  // components/voice-module/dev-fields/admin-messages.ts (header list)
  "AdminVoiceProfile.title",
  "AdminVoiceProfile.fields.languageHint.label",
  ...["auto", "fr", "he", "en"].map((v) => `AdminVoiceProfile.options.languageHint.${v}`),
  "AdminVoiceProfile.fields.fillers.label",
  "AdminVoiceProfile.on",
  "AdminVoiceProfile.off",
  "AdminVoiceProfile.fields.speakingStyle.label",
  "ToolsBrick.loading",
  // components/voice-module/test-messages.ts (one citation per line)
  ...[
    "title", "status.idle", "status.connecting", "status.connected", "status.error", "startAria", "stopAria", "mute",
    "muted", "hintLive", "hintIdle", "conversation", "emptyLive", "emptyIdle", "errors.notConfigured",
    "errors.rateLimited", "errors.rateLimitedNoTime", "errors.unavailable", "errors.planRequired",
    "errors.unauthorized", "errors.connectFailed", "errors.failed",
  ].map((k) => `LiveTest.${k}`),
  "Vox.account.voiceStyle.mic.error.refused",
  "Vox.account.voiceStyle.mic.error.noMicrophone",
  "Vox.account.voiceStyle.mic.error.connectionLost",
  "Vox.account.voiceStyle.mic.error.connectorOff",
];

/**
 * Source keys KEPT in the catalogues because something other than the module still reads them. A key ending in
 * « .* » covers its whole subtree. Each entry: who reads it.
 */
export const STILL_USED: Readonly<Record<string, string>> = {
  "AdminEngine.label": "reception's admin kit (components/bricks/voice/reception-admin-fields.ts, tE(\"label\"))",
  "Bricks.moreSettings": "components/bricks/MoreSettings.tsx (the persona / knowledge / tools bricks)",
  "Bricks.developerSettings": "components/bricks/MoreSettings.tsx (the persona / knowledge / tools bricks)",
  "LiveTest.*": "components/LiveTestPanelLK.tsx (the page's live-test column) and components/preview/LiveTestPreview.tsx",
  "ToolsBrick.loading": "the tools brick (components/bricks/tools)",
  // The admin voice-profile copy: one label / option per lib/voice-profile field, in fr / en / he
  // (scripts/tests/voice-profile-copy.test.ts pins that contract for every field; the admin kit reads the namespace).
  "AdminVoiceProfile.title": "the voice-profile copy contract (voice-profile-copy.test.ts « sections and shared strings »)",
  "AdminVoiceProfile.on": "the voice-profile copy contract (shared strings)",
  "AdminVoiceProfile.off": "the voice-profile copy contract (shared strings)",
  "AdminVoiceProfile.fields.languageHint.label": "the voice-profile copy contract (every lib/voice-profile field has its label)",
  "AdminVoiceProfile.fields.fillers.label": "the voice-profile copy contract (every lib/voice-profile field has its label)",
  "AdminVoiceProfile.fields.speakingStyle.label": "the voice-profile copy contract (every lib/voice-profile field has its label)",
  "AdminVoiceProfile.options.languageHint.*": "the voice-profile copy contract (every option has its label)",
  // The home's Features mock (components/marketing/feature-mock-settings.ts, FeatureBentoSection: getTranslations("VoiceBrick")).
  "VoiceBrick.paceLabel": "the home's Features mock (feature-mock-settings.ts)",
  "VoiceBrick.pace.*": "the home's Features mock (feature-mock-settings.ts: pace.very_slow / normal / very_fast + pace.${default})",
  "VoiceBrick.patienceLabel": "the home's Features mock (feature-mock-settings.ts)",
  "VoiceBrick.patienceMin": "the home's Features mock (feature-mock-settings.ts)",
  "VoiceBrick.patienceMax": "the home's Features mock (feature-mock-settings.ts)",
  "VoiceBrick.noiseLabel": "the home's Features mock (feature-mock-settings.ts)",
  "VoiceBrick.noiseMin": "the home's Features mock (feature-mock-settings.ts)",
  "VoiceBrick.noiseMax": "the home's Features mock (feature-mock-settings.ts)",
  "VoiceBrick.bargeInLabel": "the home's Features mock (feature-mock-settings.ts CONFIG_MOCK_SWITCHES)",
  "VoiceBrick.languageLockLabel": "the home's Features mock (feature-mock-settings.ts CONFIG_MOCK_SWITCHES)",
  // Vox (messages/vox): read by the vox site's own code or by the tamara-voice package's message-key tables.
  "Vox.settings.engine": "components/vox/EngineSelect.tsx, components/vox/AgentEditor.tsx",
  "Vox.account.engineSelect.adminOnly": "components/vox/EngineSelect.tsx",
  "Vox.account.engineSelect.autoMeans": "components/vox/EngineSelect.tsx",
  "Vox.account.engineSelect.storedMismatch": "components/vox/EngineSelect.tsx",
  "Vox.account.engineSelect.chooseLanguage": "components/vox/voice-style-client.ts, components/voice-module-adapters/vox.ts",
  "Vox.account.agent.voiceCurrentNamed": "components/vox/voice-label.ts",
  "Vox.account.voiceName.listen": "components/vox/voice-label.ts",
  "Vox.account.voiceName.unnamed.*": "components/vox/voice-label.ts (account.voiceName.unnamed.${gender})",
  "Vox.account.voiceStyle.chooseVoice": "components/voice-module-adapters/vox.ts (its note keys)",
  "Vox.account.voiceStyle.chooseVoiceEngine": "components/voice-module-adapters/vox.ts (its note keys)",
  "Vox.account.voiceStyle.closestVoice": "components/voice-module-adapters/vox.ts (its note keys)",
  "Vox.account.voiceStyle.closestVoiceNoSample": "components/voice-module-adapters/vox.ts (its note keys)",
  "Vox.account.voiceStyle.closestEngineVoice": "components/voice-module-adapters/vox.ts (its note keys)",
  "Vox.account.voiceStyle.closestEngineVoiceNoSample": "components/voice-module-adapters/vox.ts (its note keys)",
  "Vox.account.voiceStyle.voiceHint": "components/voice-module-adapters/vox.ts (voiceHintKey)",
  "Vox.account.voiceStyle.voiceHintMic": "components/voice-module-adapters/vox.ts (voiceHintKey)",
  "Vox.account.voiceStyle.inTest": "tamara-voice ui-core's scale message keys (voiceStyle.inTest)",
  "Vox.account.voiceStyle.default": "tamara-voice ui-core's scale message keys (voiceStyle.default)",
  "Vox.account.voiceStyle.warmth": "tamara-voice ui-core's scale message keys",
  "Vox.account.voiceStyle.warmthLow": "tamara-voice ui-core's scale message keys",
  "Vox.account.voiceStyle.warmthHigh": "tamara-voice ui-core's scale message keys",
  "Vox.account.voiceStyle.emotion": "tamara-voice ui-core's scale message keys",
  "Vox.account.voiceStyle.emotionLow": "tamara-voice ui-core's scale message keys",
  "Vox.account.voiceStyle.emotionHigh": "tamara-voice ui-core's scale message keys",
};

const covers = (pattern: string, key: string) => (pattern.endsWith(".*") ? key.startsWith(pattern.slice(0, -1)) : pattern === key);
const stillUsed = (key: string) => Object.keys(STILL_USED).some((p) => covers(p, key));

function get(tree: unknown, path: string): unknown {
  let at = tree;
  for (const seg of path.split(".")) {
    if (!at || typeof at !== "object" || !(seg in (at as Record<string, unknown>))) return undefined;
    at = (at as Record<string, unknown>)[seg];
  }
  return at;
}

/** The judgement, pure over loaded catalogues: the duplicated keys (present though nothing else reads them) and the stale STILL_USED entries. */
export function problems(catalogues: Record<string, unknown>): { duplicates: string[]; stale: string[] } {
  const duplicates: string[] = [];
  for (const key of FORMER_SOURCES) {
    if (stillUsed(key)) continue;
    for (const file of CATALOGUES[catalogueOf(key)]) if (get(catalogues[file], key) !== undefined) duplicates.push(`${file}: ${key}`);
  }
  const stale: string[] = [];
  for (const p of Object.keys(STILL_USED)) {
    const keys = FORMER_SOURCES.filter((k) => covers(p, k));
    if (keys.length === 0) stale.push(`${p}: no former source key`);
    for (const key of keys) for (const file of CATALOGUES[catalogueOf(key)]) if (get(catalogues[file], key) === undefined) stale.push(`${file}: ${key} (listed as still used)`);
  }
  return { duplicates, stale };
}

const loaded: Record<string, unknown> = Object.fromEntries([...CATALOGUES.site, ...CATALOGUES.vox].map((f) => [f, JSON.parse(read(f))]));

// 0. Sensors: the lists are real.
assert.equal(new Set(FORMER_SOURCES).size, FORMER_SOURCES.length, "no key listed twice");
assert.ok(FORMER_SOURCES.length >= 100, `the former sources are read (${FORMER_SOURCES.length})`);
const removed = FORMER_SOURCES.filter((k) => !stillUsed(k));
assert.ok(removed.length >= 40, `sensor: the removed set is not empty (${removed.length})`);

// 1 + 2. The real catalogues.
const real = problems(loaded);
assert.deepEqual(real.duplicates, [], "a module string's source key is still in a catalogue though nothing else reads it");
assert.deepEqual(real.stale, [], "a STILL_USED entry no longer matches a catalogue key");
console.log(`ok: ${removed.length} former source keys absent from every catalogue; ${FORMER_SOURCES.length - removed.length} kept (still read elsewhere, each listed)`);

// 3. The module's string files cite only kept keys (a citation of a gone key is removed with it).
const STRING_FILES = [
  "components/voice-module/messages.ts",
  "components/voice-module/style-messages.ts",
  "components/voice-module/test-messages.ts",
  "components/voice-module/more-fields/messages.ts",
  "components/voice-module/dev-fields/dev-messages.ts",
  "components/voice-module/dev-fields/admin-messages.ts",
];
const CITATION = /\/\/[^\n]*?\b((?:VoiceBrick|Vox|LiveTest|AdminEngine|AdminVoiceProfile|Bricks|ToolsBrick)\.[A-Za-z0-9_.]*[A-Za-z0-9_])/g;
export function goneCitations(file: string, src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(CITATION)) {
    const key = m[1]!;
    if (FORMER_SOURCES.includes(key) && !stillUsed(key)) out.push(`${file}: cites ${key}, which is gone`);
  }
  return out;
}
const cites = STRING_FILES.flatMap((f) => goneCitations(f, read(f)));
assert.deepEqual(cites, [], "a module string file still cites a removed key");
assert.deepEqual(goneCitations("x.ts", 'voiceLabel: "Voix", // VoiceBrick.voiceLabel'), ["x.ts: cites VoiceBrick.voiceLabel, which is gone"], "presence: a citation of a gone key is seen");
assert.deepEqual(goneCitations("x.ts", 'title: "Tester en direct", // LiveTest.title'), [], "a kept key's citation is fine");
console.log(`ok: ${STRING_FILES.length} module string files cite no removed key`);

// 4. Presence controls on planted catalogues (in memory).
const planted = structuredClone(loaded) as Record<string, Record<string, Record<string, unknown>>>;
planted["messages/fr.json"].VoiceBrick.genderF = "Féminine";
assert.deepEqual(problems(planted).duplicates, ["messages/fr.json: VoiceBrick.genderF"], "RED: a module key re-added to messages/fr.json");
const plantedVox = structuredClone(loaded) as Record<string, Record<string, Record<string, Record<string, Record<string, unknown>>>>>;
plantedVox["messages/vox/en.json"].Vox.account.voiceStyle.stopDefault = "{label}: default";
assert.deepEqual(problems(plantedVox).duplicates, ["messages/vox/en.json: Vox.account.voiceStyle.stopDefault"], "RED: a vox key re-added");
const gone = structuredClone(loaded) as Record<string, Record<string, Record<string, unknown>>>;
delete gone["messages/he.json"].VoiceBrick.paceLabel;
assert.deepEqual(problems(gone).stale, ["messages/he.json: VoiceBrick.paceLabel (listed as still used)"], "RED: a still-used key missing");
console.log("ok: presence: a planted duplicate (site and vox) → RED; a still-used key removed → RED");

console.log("voice-module-strings-single-source: all passed");
