// Voice sample plans follow OUR engine language table: no plan ever holds an
// (engine, language) pair the table refuses (VP: "a sample for a pairing we
// refuse at save is a lie in waiting"). Pure: no DB, no provider, mock data.
//   1. THE INVARIANT, over every engine × language, for the default table and
//      several edited tables (per-model entries included);
//   2. the default-table totals: OpenAI 72, Gemini 12 (no Hebrew), Grok 12;
//   3. Grok's TTS limit stays an extra intersection, REPORTED as unrenderable;
//   4. orphaned samples (stored for a refused pair): never servable, counted.
// Run with:  npx tsx scripts/tests/voice-sample-plans.test.ts
import assert from "node:assert/strict";

import { DEFAULT_ENGINE_LANGUAGES, defaultEngineLanguages, engineSpeaks, type EngineLanguages } from "../../lib/engine-languages";
import { LEGACY_DEFAULT_OPENAI_MODEL, latestOpenaiModel } from "../../lib/openai-latest-model";
import { REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";
import { recommendedVoices } from "../../lib/voice/catalogue";
import { SAMPLE_TTS_LANGUAGES } from "../../lib/voice/engine-samples";
import { SAMPLE_LANGUAGES, VOICE_STYLES } from "../../lib/voice/public";
import { RECOMMENDED_VOICE_IDS } from "../../lib/voice/stored-defaults";
import { enginePlan, SAMPLE_RENDER_ENGINES, sampleEngineStatus, sampleKeyEngine, servableSamples } from "../../lib/voice/sample-engines";
import { sampleLanguagesFor } from "../../lib/voice/sample-plans";

const T = DEFAULT_ENGINE_LANGUAGES;
// OpenAI samples render on the offered latest model, READ from the catalogue (never typed).
const OPENAI_RENDER = latestOpenaiModel();
const modelOf = (e: (typeof SAMPLE_RENDER_ENGINES)[number]) => (e === "openai" ? OPENAI_RENDER : REALTIME_PROVIDER_MODEL[e]);
const edit = (patch: Partial<EngineLanguages>): EngineLanguages => ({ ...defaultEngineLanguages(), ...patch });

const TABLES: Record<string, EngineLanguages> = {
  default: T,
  "gemini speaks he": edit({ gemini: { "*": ["fr", "en", "he"] } }),
  "openai without he": edit({ openai: { "*": ["fr", "en"] } }),
  "xai speaks he (TTS cannot)": edit({ xai: { "*": ["fr", "en", "he"] } }),
  "english only everywhere": { openai: { "*": ["en"] }, gemini: { "*": ["en"] }, xai: { "*": ["en"] } },
  "nothing at all": { openai: { "*": [] }, gemini: { "*": [] }, xai: { "*": [] } },
  // A per-model entry for the model the samples render on (the offered latest) REPLACES "*".
  "openai default model fr only": edit({ openai: { "*": ["fr", "en", "he"], [OPENAI_RENDER]: ["fr"] } }),
  "gemini live model adds he": edit({ gemini: { "*": ["fr"], [REALTIME_PROVIDER_MODEL.gemini]: ["fr", "en", "he"] } }),
  // An entry for ANOTHER model does not change the samples (not the model the calls use by default).
  "openai other model only": edit({ openai: { "*": ["fr", "en", "he"], "gpt-realtime-mock-other": ["fr"] } }),
};

// 1. The invariant: every planned key's pair is spoken; every refused pair is absent.
for (const [name, table] of Object.entries(TABLES)) {
  for (const e of SAMPLE_RENDER_ENGINES) {
    const plan = enginePlan(e, table);
    const model = modelOf(e);
    for (const l of SAMPLE_LANGUAGES) {
      const speaks = engineSpeaks(e, model, l, table);
      const planned = plan.filter((k) => k.language === l);
      if (!speaks) assert.equal(planned.length, 0, `${name}: ${e} + ${l} is refused by the table, yet planned`);
      // Allowed and renderable → the full grid for that language.
      const renderable = e === "openai" || SAMPLE_TTS_LANGUAGES[e].includes(l);
      if (speaks && renderable) assert.equal(planned.length, e === "openai" ? RECOMMENDED_VOICE_IDS.length * VOICE_STYLES.length : 6, `${name}: ${e} + ${l}`);
      if (speaks && !renderable) assert.equal(planned.length, 0, `${name}: ${e} + ${l} cannot be rendered`);
    }
    assert.equal(new Set(plan.map((k) => `${k.voiceId}/${k.style}/${k.language}`)).size, plan.length, `${name}: ${e} no duplicates`);
    for (const k of plan) assert.equal(sampleKeyEngine(k.voiceId), e, `${name}: ${k.voiceId} belongs to ${e}`);
  }
}

// 2. Default table: Gemini + he absent; the totals.
assert.deepEqual(sampleLanguagesFor("gemini", T), ["fr", "en"]);
assert.ok(!enginePlan("gemini", T).some((k) => k.language === "he"), "Gemini + he absent with the default table");
assert.deepEqual(
  SAMPLE_RENDER_ENGINES.map((e) => enginePlan(e, T).length),
  [72, 12, 12],
  "default table: OpenAI 6 × 4 × fr/he/en, Gemini 6 × warm × fr/en, Grok 6 × warm × fr/en",
);
assert.deepEqual([...new Set(enginePlan("gemini", T).map((k) => k.voiceId))].sort(), recommendedVoices("gemini").map((v) => v.id).sort(), "the 6 recommended voices");
assert.equal(enginePlan("openai", TABLES["openai without he"]).length, 48);
assert.equal(enginePlan("openai", TABLES["openai default model fr only"]).length, 24);
assert.equal(enginePlan("openai", TABLES["openai other model only"]).length, 72);
// The legacy typed id is not the render model: an entry for it does not change the samples
// (only meaningful while the catalogue's latest differs from the legacy id).
if (OPENAI_RENDER !== LEGACY_DEFAULT_OPENAI_MODEL) {
  assert.equal(enginePlan("openai", edit({ openai: { "*": ["fr", "en", "he"], [LEGACY_DEFAULT_OPENAI_MODEL]: ["fr"] } })).length, 72);
}
assert.equal(enginePlan("gemini", TABLES["gemini speaks he"]).length, 18);
assert.equal(enginePlan("gemini", TABLES["gemini live model adds he"]).length, 18);
assert.equal(enginePlan("xai", TABLES["xai speaks he (TTS cannot)"]).length, 12);

// 3. Grok's TTS limit: skipped AND reported (never silently).
{
  const s = sampleEngineStatus([], TABLES["xai speaks he (TTS cannot)"], {});
  assert.deepEqual(s.xai.unrenderable, ["he"]);
  assert.equal(s.xai.total, 12);
  assert.deepEqual(sampleEngineStatus([], T, {}).xai.unrenderable, [], "default table: nothing unrenderable");
}

// 4. Orphans: stored for a pair the table refuses → never servable, counted per engine, kept.
{
  const stored = [
    { voiceId: "marin", style: "warm" as const, language: "he" as const, createdAt: new Date(1) },
    { voiceId: "marin", style: "warm" as const, language: "fr" as const, createdAt: new Date(1) },
    { voiceId: "voice-226", style: "warm" as const, language: "he" as const, createdAt: new Date(1) },
    { voiceId: "voice-226", style: "warm" as const, language: "fr" as const, createdAt: new Date(1) },
    { voiceId: "voice-309", style: "warm" as const, language: "he" as const, createdAt: new Date(1) },
  ];
  const served = servableSamples(stored, T).map((k) => `${k.voiceId}/${k.language}`);
  assert.deepEqual(served, ["marin/he", "marin/fr", "voice-226/fr"], "Gemini + he and Grok + he are not served under the default table");
  const s = sampleEngineStatus(stored, T, {});
  assert.deepEqual([s.openai.orphaned, s.gemini.orphaned, s.xai.orphaned], [0, 1, 1]);
  assert.deepEqual([s.openai.ready, s.gemini.ready, s.xai.ready], [2, 1, 0]);
  // The table changes: OpenAI loses Hebrew → its he sample is orphaned, Gemini gains it → served again.
  const t2 = edit({ openai: { "*": ["fr", "en"] }, gemini: { "*": ["fr", "en", "he"] } });
  assert.deepEqual(servableSamples(stored, t2).map((k) => `${k.voiceId}/${k.language}`), ["marin/fr", "voice-226/he", "voice-226/fr"]);
  const s2 = sampleEngineStatus(stored, t2, {});
  assert.deepEqual([s2.openai.orphaned, s2.gemini.orphaned, s2.xai.orphaned], [1, 0, 1]);
  assert.deepEqual([s2.openai.total, s2.gemini.total], [48, 18]);
}

console.log("ALL VOICE-SAMPLE-PLANS TESTS PASSED");
