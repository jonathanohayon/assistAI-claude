// The home's Features mocks show real dashboard settings, in the dashboard's
// own words, at the product's defaults (components/marketing/feature-mock-settings.ts):
//   - every message key the mocks read is one the Voice / Personality tile
//     reads, and exists in fr/en/he. The Voice tile is the voice module since
//     the follow-up PR (its own strings): each VoiceBrick key the mock reads
//     must carry, in every locale, the module's own wording of that control;
//   - the slider ranges are the tile's (the module's), the positions the product defaults;
//   - the client component hard-codes no setting label.
// Run with:  npx tsx scripts/tests/feature-mock-settings.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  AI_DISCLOSURE_DEFAULT,
  CONFIG_MOCK_SWITCHES,
  featureMockLabels,
  NOISE_RANGE,
  PATIENCE_RANGE,
  VOICE_MOCK_KEYS,
} from "../../components/marketing/feature-mock-settings";

import { MORE_FIELDS_MESSAGES } from "../../components/voice-module/more-fields/messages";
import { NOISE_RANGE as MODULE_NOISE, PATIENCE_RANGE as MODULE_PATIENCE } from "../../components/voice-module/more-fields/limits";
import { STYLE_MESSAGES } from "../../components/voice-module/style-messages";
import type { VoiceModuleLocale } from "../../components/voice-module/types";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const PERSONA_TILE = read("components/bricks/persona/PersonaBrick.tsx");
/** The voice module's wording of each VoiceBrick key the mock reads (the tile's own copy, per locale). */
const MODULE_WORD: Record<string, (l: VoiceModuleLocale) => string> = {
  paceLabel: (l) => STYLE_MESSAGES[l].paceLabel,
  "pace.very_slow": (l) => STYLE_MESSAGES[l].pace.very_slow,
  "pace.slow": (l) => STYLE_MESSAGES[l].pace.slow,
  "pace.normal": (l) => STYLE_MESSAGES[l].pace.normal,
  "pace.fast": (l) => STYLE_MESSAGES[l].pace.fast,
  "pace.very_fast": (l) => STYLE_MESSAGES[l].pace.very_fast,
  patienceLabel: (l) => MORE_FIELDS_MESSAGES[l].patienceLabel,
  patienceMin: (l) => MORE_FIELDS_MESSAGES[l].patienceMin,
  patienceMax: (l) => MORE_FIELDS_MESSAGES[l].patienceMax,
  noiseLabel: (l) => MORE_FIELDS_MESSAGES[l].noiseLabel,
  noiseMin: (l) => MORE_FIELDS_MESSAGES[l].noiseMin,
  noiseMax: (l) => MORE_FIELDS_MESSAGES[l].noiseMax,
  bargeInLabel: (l) => MORE_FIELDS_MESSAGES[l].bargeInLabel,
  languageLockLabel: (l) => MORE_FIELDS_MESSAGES[l].languageLockLabel,
};

// --- Keys: the tile's own, present in every locale -----------------------
const keys: [string, string][] = [
  ...Object.values(VOICE_MOCK_KEYS).flatMap((k) => Object.values(k).map((key): [string, string] => ["VoiceBrick", key])),
  ...CONFIG_MOCK_SWITCHES.map((s): [string, string] => [s.ns, s.key]),
];
// The mock's pace word (`pace.${default}`) is read too.
const paceDefaultKey = `pace.${featureMockLabels((k) => k, (k) => k).sliders.find((x) => x.id === "pace")!.value!.replace(/^pace\./, "")}`;
for (const [ns, key] of [...keys, ["VoiceBrick", paceDefaultKey] as [string, string]]) {
  if (ns === "VoiceBrick") assert.ok(MODULE_WORD[key], `VoiceBrick.${key}: the voice module has that control's word`);
  else assert.ok(PERSONA_TILE.includes(`t("${key}")`), `${ns} tile reads t("${key}")`);
  for (const l of ["fr", "en", "he"] as const) {
    const m = JSON.parse(read(`messages/${l}.json`));
    const v = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], m[ns]);
    assert.equal(typeof v, "string", `${l}: ${ns}.${key} exists`);
    if (ns === "VoiceBrick") assert.equal(v, MODULE_WORD[key](l), `${l}: ${ns}.${key} = the voice module's own word (no drift)`);
  }
}
// Presence: a drifted catalogue word is caught.
assert.notEqual("Rythme", MODULE_WORD.paceLabel("fr"), "sensor: a different word differs");

// --- Ranges: the tile's sliders ----------------------------------------
// The module's own ranges (components/voice-module/more-fields/limits.ts, the sliders' min / max).
assert.deepEqual({ ...MODULE_PATIENCE }, { ...PATIENCE_RANGE });
assert.deepEqual({ ...MODULE_NOISE }, { ...NOISE_RANGE });

// --- AI disclosure default: the column's ----------------------------------
assert.ok(
  read("lib/db/schema.ts").includes(`aiDisclosureEnabled: boolean("ai_disclosure_enabled").notNull().default(${AI_DISCLOSURE_DEFAULT})`),
  "AI_DISCLOSURE_DEFAULT = users.ai_disclosure_enabled default",
);

// --- Positions at the product defaults -----------------------------------
const id = (k: string) => k;
const { sliders, switches } = featureMockLabels(id, id);
const by = Object.fromEntries(sliders.map((s) => [s.id, s]));
assert.equal(by.pace.at, 50, "pace: Normal, the centre notch");
assert.deepEqual(by.pace.fill, [50, 0], "pace: no fill at Normal (the tile fills from the centre)");
assert.equal(by.pace.value, "pace.normal");
assert.equal(by.patience.at, 50, "patience: default 3 on 1–5");
assert.equal(Math.round(by.noise.at), 78, "noise: default 8 on 1–10");
assert.deepEqual(by.noise.fill, [0, by.noise.at], "noise: filled from the inline start to the thumb");
assert.deepEqual(
  switches.map((s) => [s.label, s.on]),
  [
    ["bargeInLabel", true],
    ["languageLockLabel", false],
    ["disclosureLabel", true],
  ],
);

// --- The client component hard-codes no setting label ---------------------
const bento = read("components/marketing/FeatureBento.tsx");
for (const word of ["Tone", "Speed", "Warmth", "Coral", "sliders."]) {
  assert.ok(!bento.includes(`"${word}`) && !bento.includes(`\`${word}`), `FeatureBento.tsx hard-codes no "${word}"`);
}
assert.ok(!/from "\.\/feature-mock-settings"/.test(bento.replace(/import type [^;]+;/g, "")), "FeatureBento imports only types (no dashboard defaults in the public bundle)");

console.log("feature-mock-settings: ok");
