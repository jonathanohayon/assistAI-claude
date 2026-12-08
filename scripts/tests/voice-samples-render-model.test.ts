// OpenAI voice samples render on the offered LATEST model, read from the
// catalogue (never the typed REALTIME_PROVIDER_MODEL.openai), and are keyed
// by the model that rendered them. Pure: no DB, no provider, mock data.
//   1. the render model IS latestOpenaiModel(), and follows a mock catalogue;
//      the language-table question (the plan) uses the same model;
//   2. the stale rule: current model = fresh; another model or NULL = stale;
//      Gemini / Grok samples never stale; the admin status counts them;
//   3. the stale label exists in fr / en / he (the admin block's copy);
//   4. the admin list's `stale: true` marks a sample stale in the browser
//      store, which STILL PLAYS it (no silence);
//   5. response.done usage parsing: numbers only, the text / audio breakdown.
// The DB part (render → stored model, one usage event, throwing logger,
// reads never render) is scripts/tests/voice-sample-plans-db.test.ts.
// Run with:  TZ=UTC npx tsx scripts/tests/voice-samples-render-model.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { __resetSamples, getSamples, loadSamples, sampleFor } from "../../components/bricks/voice/voice-samples-store";
import { defaultEngineLanguages, type EngineLanguages } from "../../lib/engine-languages";
import { usageOfResponseDone } from "../../lib/greeting-render";
import { LEGACY_DEFAULT_OPENAI_MODEL, latestOpenaiModel, mockLatestResolver, setOpenaiCatalogueForTests } from "../../lib/openai-latest-model";
import { REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";
import { enginePlan, sampleEngineStatus, sampleIsStale } from "../../lib/voice/sample-engines";
import { sampleRenderModel } from "../../lib/voice/sample-model";

const edit = (patch: Partial<EngineLanguages>): EngineLanguages => ({ ...defaultEngineLanguages(), ...patch });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function main() {
  // 1. The render model is read, not typed; it follows the catalogue.
  {
    assert.equal(sampleRenderModel(), latestOpenaiModel(), "the render model is the offered latest");
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver("gpt-realtime-mock-9"), alert: async () => undefined });
    try {
      assert.equal(sampleRenderModel(), "gpt-realtime-mock-9", "a newer offered model changes the render model");
      assert.notEqual(sampleRenderModel(), REALTIME_PROVIDER_MODEL.openai, "not the typed id");
      // The language table is asked about the same model: an entry for it
      // replaces "*", an entry for the typed legacy id does not.
      const frOnlyOnMock = edit({ openai: { "*": ["fr", "en", "he"], "gpt-realtime-mock-9": ["fr"] } });
      assert.equal(enginePlan("openai", frOnlyOnMock).length, 24, "6 voices × 4 styles × fr");
      const frOnlyOnLegacy = edit({ openai: { "*": ["fr", "en", "he"], [LEGACY_DEFAULT_OPENAI_MODEL]: ["fr"] } });
      assert.equal(enginePlan("openai", frOnlyOnLegacy).length, 72, "the legacy id's entry does not shape the plan");
    } finally {
      restore();
    }
    assert.equal(sampleRenderModel(), latestOpenaiModel(), "restored");

    // Fail-open (the module's pattern): no OpenAI model offered → today's legacy id, never a throw.
    const alerts: string[] = [];
    const restore2 = setOpenaiCatalogueForTests({
      resolve: () => {
        throw new Error("no model offered");
      },
      alert: async (a) => {
        alerts.push(a.key);
      },
    });
    try {
      assert.equal(sampleRenderModel(), LEGACY_DEFAULT_OPENAI_MODEL);
      assert.equal(alerts.length, 1, "one admin alert");
    } finally {
      restore2();
    }
  }

  // 2. The stale rule.
  {
    const current = "gpt-realtime-mock-9";
    assert.equal(sampleIsStale({ voiceId: "marin", renderModel: current }, current), false, "current model: fresh");
    assert.equal(sampleIsStale({ voiceId: "marin", renderModel: "gpt-realtime-mock-8" }, current), true, "older model: stale");
    assert.equal(sampleIsStale({ voiceId: "marin", renderModel: null }, current), true, "unknown model (NULL): stale");
    assert.equal(sampleIsStale({ voiceId: "marin" }, current), true, "no model recorded: stale");
    assert.equal(sampleIsStale({ voiceId: "voice-226", renderModel: null }, current), false, "Gemini: never stale");
    assert.equal(sampleIsStale({ voiceId: "voice-309", renderModel: null }, current), false, "Grok: never stale");

    const stored = [
      { voiceId: "marin", style: "warm", language: "fr", renderModel: current },
      { voiceId: "marin", style: "warm", language: "en", renderModel: "gpt-realtime-mock-8" },
      { voiceId: "cedar", style: "warm", language: "fr", renderModel: null },
      { voiceId: "voice-226", style: "warm", language: "fr", renderModel: null },
    ] as const;
    const s = sampleEngineStatus(stored, defaultEngineLanguages(), {}, current);
    assert.deepEqual([s.openai.ready, s.openai.stale], [3, 2], "stored 3, of which 2 on another model");
    assert.deepEqual([s.gemini.ready, s.gemini.stale, s.xai.stale], [1, 0, 0]);
  }

  // 3. The label, in every language.
  {
    const want = { fr: "rendus sur un autre modèle", en: "rendered on another model", he: "במודל אחר" };
    for (const [l, text] of Object.entries(want)) {
      const m = JSON.parse(readFileSync(new URL(`../../messages/${l}.json`, import.meta.url), "utf8")).AdminVoiceProfile.samplesStale as string;
      assert.ok(m.includes(text) && m.includes("{count}"), `${l}: ${m}`);
    }
  }

  // 4. Browser store: a stale row still plays, and is known stale.
  {
    __resetSamples();
    const f = (async () =>
      json({
        samples: [
          { voiceId: "marin", style: "warm", language: "fr", url: "/api/voice/samples/marin/warm/fr?v=1.1", stale: true },
          { voiceId: "cedar", style: "warm", language: "fr", url: "/api/voice/samples/cedar/warm/fr?v=1.2" },
        ],
      })) as unknown as typeof fetch;
    await loadSamples(f);
    assert.equal(sampleFor("marin", "warm", "fr"), "/api/voice/samples/marin/warm/fr?v=1.1", "a stale sample still plays");
    assert.deepEqual([...getSamples().stale], ["marin/warm/fr"]);
    __resetSamples();
    assert.equal(getSamples().stale.size, 0);
  }

  // 5. response.done usage: numbers only, breakdown kept, junk dropped.
  {
    const ev = {
      type: "response.done",
      response: {
        instructions: "never copied",
        usage: {
          total_tokens: 310,
          input_tokens: 120,
          output_tokens: 190,
          input_token_details: { text_tokens: 120, audio_tokens: 0, cached_tokens: 64, junk: "x" },
          output_token_details: { text_tokens: 30, audio_tokens: 160 },
        },
      },
    };
    assert.deepEqual(usageOfResponseDone(ev), {
      totalTokens: 310,
      inputTokens: 120,
      outputTokens: 190,
      input: { textTokens: 120, audioTokens: 0, cachedTokens: 64 },
      output: { textTokens: 30, audioTokens: 160 },
    });
    assert.ok(!JSON.stringify(usageOfResponseDone(ev)).includes("never copied"));
    assert.deepEqual(usageOfResponseDone({ type: "response.done", response: { usage: { total_tokens: 5 } } }), { totalTokens: 5 });
    assert.equal(usageOfResponseDone({ type: "response.done", response: {} }), undefined);
    assert.equal(usageOfResponseDone({ type: "response.done", response: { usage: { total_tokens: "5", input_tokens: -1 } } }), undefined);
    assert.equal(usageOfResponseDone(null), undefined);
  }

  console.log("ALL VOICE-SAMPLES-RENDER-MODEL TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
