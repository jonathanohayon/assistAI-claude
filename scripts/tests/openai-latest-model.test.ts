// OpenAI's default model = the supplier's LATEST offered model
// (lib/openai-latest-model.ts, VP 2026-12-08), unit level (no DB):
//   0. DRIFT: the resolver reads tamara-voice/catalogue offeredModels("openai")[0]
//      (the ONE typed model id of this file, updated at each catalogue bump);
//   1. the rule: empty / the column default → the latest; any other stored id kept;
//   2. fail-open: an unusable catalogue → today's model + ONE alert, never a throw;
//   3. the call-path pieces (inbound model, today's engine choice, the served
//      voice, the ENGINE × LANGUAGE fallback's OpenAI default) follow a MOCK
//      catalogue: nothing types the model;
//   4. the admin picker: no option names the column default marker; every
//      option, written through the real voice write, serves exactly its model.
// The DB suite (scripts/openai-latest-model-db.sh) runs the same through the
// real routes and buildInboundConfig.
// Run with:  npx tsx scripts/tests/openai-latest-model.test.ts

import assert from "node:assert/strict";

import { offeredModels } from "tamara-voice/catalogue";

import { ADMIN_ENGINE_OPTIONS, currentEngineOption } from "../../lib/realtime-provider";
import { CLIENT_DEFAULT_MODEL, followsLatestOpenaiModel } from "../../lib/openai-default-model";
import {
  defaultOpenaiModel,
  latestOpenaiModel,
  OPENAI_LATEST_MODEL_ALERT_KEY,
  servedOpenaiModel,
  setOpenaiCatalogueForTests,
} from "../../lib/openai-latest-model";
import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { engineOptionCoverage } from "../../lib/engine-override";
import { inboundToday } from "../../lib/engine-override-load";
import { languageGuardedVoice } from "../../lib/engine-language-voice";
import { inboundCallVoice, inboundOpenaiModel } from "../../lib/voice/inbound-call-voice";
import { servedInboundVoice } from "../../lib/voice/serve";
import { servedConnectorVoice } from "../../lib/connectors/route";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import { voiceEngineOf } from "../../lib/voice/choice";
import { engineVoices } from "../../lib/voice/catalogue";
import { inboundVoiceConfigUpdates } from "../../lib/voice/route-writes";
import { toEngineSettings } from "../../lib/voice/engine";
import { engineOptionOf, engineOptionPatch } from "../../components/bricks/voice/voice-admin";

const MOCK = "gpt-mock-latest";
const NO_OVERRIDE: EngineForCall = { apply: false, engine: "openai", model: "x", servedModel: "x", source: "default" };

type Alert = { key: string; subject: string; body: string; dedupMs: number; severity?: string };
function sink() {
  const calls: Alert[] = [];
  return { calls, alert: async (a: Alert) => void calls.push(a) };
}

function account(provider: string | null, lang: string, model: string) {
  return {
    userId: "00000000-0000-4000-8000-00000000f021",
    voice: "marin",
    model,
    speed: 1,
    realtimeProvider: provider,
    voiceProfile: null,
    noiseReductionLevel: null,
    primaryLanguage: lang,
    voiceConfig: null,
  };
}

async function main() {
  // ── 0. DRIFT: the catalogue is the source ─────────────────────────────
  assert.equal(latestOpenaiModel(), offeredModels("openai")[0], "the resolver = offeredModels(\"openai\")[0]");
  // DRIFT (update at each tamara-voice bump): v0.4.4 offers gpt-realtime-2.1.
  assert.equal(latestOpenaiModel(), "gpt-realtime-2.1", "DRIFT: tamara-voice v0.4.4's latest OpenAI model");
  console.log("ok: 0. the resolver reads the catalogue");

  // ── 1. The rule (a mock catalogue: no typed model) ────────────────────
  {
    const s = sink();
    const restore = setOpenaiCatalogueForTests({ offered: () => [MOCK, "gpt-mock-older"], alert: s.alert });
    try {
      assert.equal(latestOpenaiModel(), MOCK);
      for (const stored of ["", "   ", null, undefined, CLIENT_DEFAULT_MODEL, ` ${CLIENT_DEFAULT_MODEL} `]) {
        assert.equal(servedOpenaiModel(stored), MOCK, `stored ${JSON.stringify(stored)} = the default → the latest`);
        assert.equal(followsLatestOpenaiModel(stored), true);
      }
      for (const stored of ["gpt-realtime-2.1", "gpt-realtime-mini", "gpt-realtime-1.5", "gpt-realtime-2-mock"]) {
        assert.equal(servedOpenaiModel(stored), stored, `explicit ${stored} kept as stored`);
        assert.equal(followsLatestOpenaiModel(stored), false);
      }
      assert.equal(s.calls.length, 0, "a usable catalogue never alerts");
    } finally {
      restore();
    }
  }
  console.log("ok: 1. default → the latest, explicit ids kept");

  // ── 2. Fail-open ──────────────────────────────────────────────────────
  for (const [label, offered] of [
    ["throws", () => { throw new Error("mock catalogue failure"); }],
    ["empty", () => []],
    ["blank id", () => [""]],
    ["malformed id", () => ["not a model id"]],
  ] as Array<[string, () => readonly string[]]>) {
    const s = sink();
    const restore = setOpenaiCatalogueForTests({ offered, alert: s.alert });
    try {
      assert.throws(() => latestOpenaiModel(), `${label}: the strict reader throws`);
      for (let i = 0; i < 5; i++) {
        assert.equal(defaultOpenaiModel(), CLIENT_DEFAULT_MODEL, `${label}: today's model`);
        assert.equal(servedOpenaiModel(""), CLIENT_DEFAULT_MODEL);
        assert.equal(servedOpenaiModel("gpt-realtime-mini"), "gpt-realtime-mini", `${label}: an explicit id never reads the catalogue`);
      }
      // The pieces of a config build still answer (never a throw).
      assert.equal(inboundOpenaiModel({ model: CLIENT_DEFAULT_MODEL }), CLIENT_DEFAULT_MODEL);
      assert.equal(s.calls.length, 1, `${label}: ONE alert for many resolutions`);
      assert.equal(s.calls[0].key, OPENAI_LATEST_MODEL_ALERT_KEY);
      assert.equal(s.calls[0].severity, "warning");
      assert.equal(s.calls[0].dedupMs, 24 * 60 * 60 * 1000, "the ledger dedups per day");
      assert.doesNotMatch(s.calls[0].body, /mock catalogue failure/, "the error class only, never its message");
    } finally {
      restore();
    }
  }
  {
    // A throwing alert sink never fails the caller.
    const restore = setOpenaiCatalogueForTests({ offered: () => [], alert: () => { throw new Error("sink down"); } });
    try {
      assert.equal(defaultOpenaiModel(), CLIENT_DEFAULT_MODEL);
    } finally {
      restore();
    }
  }
  {
    const env = process.env as Record<string, string | undefined>;
    const prev = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      assert.throws(() => setOpenaiCatalogueForTests({ offered: () => [MOCK] }), /refused in production/);
    } finally {
      env.NODE_ENV = prev;
    }
  }
  console.log("ok: 2. fail-open: today's model + one alert, never a throw");

  // ── 3. The call-path pieces follow the catalogue ──────────────────────
  {
    const restore = setOpenaiCatalogueForTests({ offered: () => [MOCK], alert: async () => undefined });
    try {
      const dflt = account(null, "fr", CLIENT_DEFAULT_MODEL);
      const explicit = account(null, "fr", "gpt-realtime-mini");
      assert.equal(inboundOpenaiModel(dflt), MOCK);
      assert.equal(inboundOpenaiModel(explicit), "gpt-realtime-mini");
      assert.deepEqual(inboundToday(dflt), { engine: "openai", model: MOCK }, "the engine decision's today = the latest");
      assert.deepEqual(inboundToday(explicit), { engine: "openai", model: "gpt-realtime-mini" });
      // The served voice and the legacy `model` field.
      const v = inboundCallVoice({ config: dflt, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
      assert.equal(v.advanced.model, MOCK);
      assert.equal(toEngineSettings(v, { defaultModel: inboundOpenaiModel(dflt) }).model, MOCK);
      const ve = inboundCallVoice({ config: explicit, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
      assert.equal(ve.advanced.model, "gpt-realtime-mini", "an explicit model is served as is");
      // A stored voice naming the column default (a connector's) follows too; an explicit one is kept.
      assert.equal(servedConnectorVoice({ ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, model: CLIENT_DEFAULT_MODEL } }, MOCK).advanced.model, MOCK);
      assert.equal(servedConnectorVoice({ ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, model: null } }, MOCK).advanced.model, MOCK);
      assert.equal(servedConnectorVoice({ ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime-mini" } }, MOCK).advanced.model, "gpt-realtime-mini");
      assert.equal(servedInboundVoice({ ...dflt, model: CLIENT_DEFAULT_MODEL }, MOCK).advanced.model, MOCK);
      // Grok + Hebrew → the fallback runs OpenAI on the latest (the default account).
      const grokHe = inboundCallVoice({ config: account("xai", "he", CLIENT_DEFAULT_MODEL), connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES });
      assert.equal(grokHe.guard.kind, "fallback");
      assert.equal(voiceEngineOf(grokHe.voice), "openai");
      assert.equal(grokHe.voice.advanced.model, MOCK, "Grok + he → OpenAI on the latest");
      // Grok + fr: speaks, the engine is untouched.
      const grokFr = inboundCallVoice({ config: account("xai", "fr", CLIENT_DEFAULT_MODEL), connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES });
      assert.equal(grokFr.guard.kind, "speaks");
      assert.equal(voiceEngineOf(grokFr.voice), "xai");
      // The fallback's SECOND OpenAI candidate (OpenAI's default) is the latest:
      // the account's explicit model doesn't speak Hebrew, the latest does.
      const table = { ...DEFAULT_ENGINE_LANGUAGES, openai: { "gpt-realtime-mini": ["fr"], [MOCK]: ["fr", "he"] } };
      const g = languageGuardedVoice({
        path: "inbound",
        voice: { ...DEFAULT_VOICE, engine: "openai", advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime-mini" } },
        language: "he",
        openaiModel: "gpt-realtime-mini",
        languages: table,
        remap: (fb) => ({ ...DEFAULT_VOICE, engine: fb.engine, advanced: { ...DEFAULT_VOICE.advanced, model: fb.model } }),
      });
      assert.equal(g.guard.kind, "fallback");
      assert.deepEqual(g.guard.kind === "fallback" ? [g.guard.engine, g.guard.model] : null, ["openai", MOCK], "the second candidate = the latest");
    } finally {
      restore();
    }
  }
  console.log("ok: 3. inbound model, today's choice, served voice, language fallback follow the catalogue");

  // ── 4. The admin picker ───────────────────────────────────────────────
  {
    // No option (the voice picker's, the product override's) names the marker.
    for (const o of ADMIN_ENGINE_OPTIONS) assert.notEqual(o.model as string | null | undefined, CLIENT_DEFAULT_MODEL, `${o.id}: never the marker`);
    for (const p of ["reception", "reception_multi", "sales"] as const) {
      const opts = engineOptionCoverage(p, { ...DEFAULT_ENGINE_LANGUAGES, openai: { ...DEFAULT_ENGINE_LANGUAGES.openai, [CLIENT_DEFAULT_MODEL]: ["fr"] } });
      assert.ok(!opts.some((o) => o.engine === "openai" && o.model === CLIENT_DEFAULT_MODEL), `${p}: the override picker never offers the marker (even from the table)`);
      assert.ok(opts.some((o) => o.engine === "openai" && o.model === null), `${p}: OpenAI's default is offered (model null)`);
    }
    assert.equal(currentEngineOption({ realtimeProvider: null, model: CLIENT_DEFAULT_MODEL }), "openai-default");
    assert.equal(currentEngineOption({ realtimeProvider: null, model: "gpt-realtime-2.1" }), "openai-2.1");

    // Every option, saved through the real voice write from two starting
    // states (the default, a pinned 2.1), serves exactly its model.
    const restore = setOpenaiCatalogueForTests({ offered: () => [MOCK], alert: async () => undefined });
    try {
      const allowAll = () => engineVoices("openai").map((v) => v.name).concat(engineVoices("gemini").map((v) => v.name), engineVoices("xai").map((v) => v.name));
      const want: Record<string, { engine: string; model: string | null }> = {
        "openai-default": { engine: "openai", model: MOCK },
        "openai-2.1": { engine: "openai", model: "gpt-realtime-2.1" },
        gemini: { engine: "gemini", model: null },
        xai: { engine: "xai", model: null },
      };
      assert.deepEqual(Object.keys(want).sort(), ADMIN_ENGINE_OPTIONS.map((o) => o.id).sort(), "every option is checked");
      for (const start of [CLIENT_DEFAULT_MODEL, "gpt-realtime-2.1"]) {
        for (const o of ADMIN_ENGINE_OPTIONS) {
          const row = account(null, "fr", start);
          const w = inboundVoiceConfigUpdates({ voiceConfig: engineOptionPatch(o.id) }, row, true, allowAll);
          assert.ok(w && "updates" in w, `${o.id} from ${start}: accepted`);
          const after = { ...row, ...(w.updates as Partial<typeof row>) };
          const served = inboundCallVoice({ config: after, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
          assert.equal(voiceEngineOf(served), want[o.id].engine, `${o.id} from ${start}: the engine`);
          if (want[o.id].model) assert.equal(served.advanced.model, want[o.id].model, `${o.id} from ${start}: exactly its model`);
          assert.equal(engineOptionOf(w.voice), o.id, `${o.id} from ${start}: read back as the same option`);
          if (o.id === "openai-default") assert.equal(after.model, CLIENT_DEFAULT_MODEL, "the default option un-pins (the column marker)");
          if (o.id === "gemini" || o.id === "xai") assert.equal(after.model, start, `${o.id}: the OpenAI model column is left untouched`);
        }
      }
    } finally {
      restore();
    }
  }
  console.log("ok: 4. admin picker: no marker option; every option serves exactly its model");
  console.log("ALL OPENAI-LATEST-MODEL TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
