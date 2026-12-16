// OpenAI's default model = the supplier's LATEST offered model
// (lib/openai-latest-model.ts, VP 2026-12-08), unit level (no DB):
//   0. DRIFT: the resolver reads tamara-voice/catalogue offeredModels("openai")[0]
//      (the ONE typed model id of this file, updated at each catalogue bump);
//   1. the rule: empty / the column default → the latest; any other stored id kept;
//   2. fail-open: an unusable catalogue → today's model + ONE alert, never a throw;
//   3. the call-path pieces follow a MOCK catalogue BY THE SERVED ENGINE: on
//      OpenAI (the account's default, a connector pinned to OpenAI on a Grok
//      account, the Hebrew fallback, an override stored as gpt-realtime-2) the
//      default model → the latest; served on Gemini / Grok → today's bytes;
//   4. the admin picker: no option names the column default marker; every
//      option, written through the real voice write, serves exactly its model.
// The DB suite (scripts/openai-latest-model-db.sh) runs the same through the
// real routes and buildInboundConfig.
// Run with:  npx tsx scripts/tests/openai-latest-model.test.ts

import assert from "node:assert/strict";

import { isDefaultOpenaiModel as tvIsDefault, offeredModels, resolveOpenaiModel as tvResolve } from "tamara-voice/catalogue";

import { ADMIN_ENGINE_OPTIONS, REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";
import { clientSettingSet } from "../../lib/engine-resolve";
import { voiceForViewer } from "../../lib/voice/store";
import {
  defaultOpenaiModel,
  isDefaultOpenaiModel,
  LEGACY_DEFAULT_OPENAI_MODEL as CLIENT_DEFAULT_MODEL,
  latestOpenaiModel,
  mockLatestResolver,
  OPENAI_LATEST_MODEL_ALERT_KEY,
  openaiServedVoice,
  servedModelOn,
  servedOpenaiModel,
  servedOpenaiModelOr,
  setOpenaiCatalogueForTests,
} from "../../lib/openai-latest-model";
import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { engineForCall, engineOptionCoverage, noEngineOverrides } from "../../lib/engine-override";
import { inboundToday } from "../../lib/engine-override-load";
import { fallbackOpenaiDefault, languageGuardedVoice } from "../../lib/engine-language-voice";
import { fallbackCandidates } from "../../lib/engine-language-guard";
import { inboundCallVoice, inboundOpenaiModel } from "../../lib/voice/inbound-call-voice";
import { servedInboundVoice } from "../../lib/voice/serve";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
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
  // ── 0. DRIFT + DELEGATION: tamara-voice is the source ─────────────────
  assert.equal(latestOpenaiModel(), offeredModels("openai")[0], "the resolver = offeredModels(\"openai\")[0]");
  // The web's verdict IS tamara-voice's, for a table of ids (no rule of its own).
  for (const id of [null, undefined, "", " ", "  \t", "gpt-realtime-2", " gpt-realtime-2 ", "gpt-realtime-2.1", "gpt-realtime-mini", "gpt-realtime-1.5", "gpt-unknown-id-xyz"]) {
    const label = JSON.stringify(id);
    assert.equal(isDefaultOpenaiModel(id), tvIsDefault(id), `${label}: isDefaultOpenaiModel = tamara-voice's`);
    assert.equal(servedOpenaiModel(id), tvResolve(id), `${label}: servedOpenaiModel = tamara-voice's resolveOpenaiModel`);
    assert.equal(clientSettingSet({ realtimeProvider: null, model: id }, isDefaultOpenaiModel), !tvIsDefault(id), `${label}: the client-setting rule = tamara-voice's`);
  }
  assert.equal(CLIENT_DEFAULT_MODEL, "gpt-realtime-2", "the legacy default, imported from tamara-voice");
  // DRIFT (update at each tamara-voice bump): v0.4.4 offers gpt-realtime-2.1.
  assert.equal(latestOpenaiModel(), "gpt-realtime-2.1", "DRIFT: tamara-voice v0.4.4's latest OpenAI model");
  console.log("ok: 0. the resolver reads the catalogue");

  // ── 1. The rule (a mock catalogue: no typed model) ────────────────────
  {
    const s = sink();
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: s.alert });
    try {
      assert.equal(latestOpenaiModel(), MOCK);
      for (const stored of ["", "   ", null, undefined, CLIENT_DEFAULT_MODEL]) {
        assert.equal(servedOpenaiModel(stored), MOCK, `stored ${JSON.stringify(stored)} = the default → the latest`);
      }
      for (const stored of ["gpt-realtime-2.1", "gpt-realtime-mini", "gpt-realtime-1.5", "gpt-realtime-2-mock", ` ${CLIENT_DEFAULT_MODEL} `]) {
        assert.equal(servedOpenaiModel(stored), stored, `explicit ${JSON.stringify(stored)} kept exactly as stored`);
      }
      assert.equal(s.calls.length, 0, "a usable catalogue never alerts");
    } finally {
      restore();
    }
  }
  console.log("ok: 1. default → the latest, explicit ids kept");

  // ── 2. Fail-open ──────────────────────────────────────────────────────
  // tamara-voice's resolveOpenaiModel THROWS (no OpenAI model offered), through the seam.
  for (const [label, resolve] of [
    ["throws for the default only (tamara-voice's empty-offer throw)", (id: string | null | undefined) => {
      if (tvIsDefault(id)) throw new Error("resolveOpenaiModel: no OpenAI model is offered (OFFERED_MODELS.openai is empty)");
      return id as string;
    }],
    ["throws for everything", () => { throw new Error("mock catalogue failure"); }],
  ] as Array<[string, (id: string | null | undefined) => string]>) {
    const s = sink();
    const restore = setOpenaiCatalogueForTests({ resolve, alert: s.alert });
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
      assert.doesNotMatch(s.calls[0].body, /mock catalogue failure|OFFERED_MODELS/, "the error class only, never its message");
    } finally {
      restore();
    }
  }
  {
    // A throwing alert sink never fails the caller.
    const restore = setOpenaiCatalogueForTests({ resolve: () => { throw new Error("none"); }, alert: () => { throw new Error("sink down"); } });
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
      assert.throws(() => setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK) }), /refused in production/);
    } finally {
      env.NODE_ENV = prev;
    }
  }
  {
    // servedOpenaiModelOr (the landing demo): the caller's own today's value on a throw, the same one alert.
    const ok = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: async () => undefined });
    try {
      assert.equal(servedOpenaiModelOr(null, "mock-today"), MOCK, "a default → the latest");
      assert.equal(servedOpenaiModelOr(CLIENT_DEFAULT_MODEL, "mock-today"), MOCK);
      assert.equal(servedOpenaiModelOr("gpt-realtime-mini", "mock-today"), "gpt-realtime-mini", "an explicit id kept");
    } finally {
      ok();
    }
    const s = sink();
    const restore = setOpenaiCatalogueForTests({ resolve: () => { throw new Error("mock catalogue failure"); }, alert: s.alert });
    try {
      for (let i = 0; i < 3; i++) assert.equal(servedOpenaiModelOr("", "mock-today"), "mock-today", "today's value of the caller");
      assert.equal(servedOpenaiModel(""), CLIENT_DEFAULT_MODEL, "servedOpenaiModel keeps the column default as today's value");
      assert.equal(s.calls.length, 1, "ONE alert");
      assert.equal(s.calls[0].key, OPENAI_LATEST_MODEL_ALERT_KEY);
    } finally {
      restore();
    }
    // The landing demo (app/api/session): the STORED value goes through the
    // resolver, never the env fallback. With the REAL catalogue: no demo
    // account (null) / blank → the latest (read from the catalogue); the
    // un-versioned "gpt-realtime" is NOT a default marker, but it is a listed
    // retiring id (2026-12-16, rule (d)): the latest too; the fallback only
    // comes back on a throw.
    const realLatest = offeredModels("openai")[0];
    for (const stored of [null, undefined, "", "   "]) {
      assert.equal(servedOpenaiModelOr(stored, "gpt-realtime"), realLatest, `${JSON.stringify(stored)} → the latest, not the fallback`);
    }
    assert.equal(tvIsDefault("gpt-realtime"), false, "gpt-realtime is not a default marker");
    assert.equal(servedOpenaiModelOr("gpt-realtime", "mock-today"), realLatest, "a stored gpt-realtime (retiring) → the latest");
    assert.equal(tvResolve("gpt-realtime"), "gpt-realtime");
    // The console line names the value ACTUALLY served (the caller's today), not a fixed id.
    const logged: string[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
    const s2 = sink();
    const restore2 = setOpenaiCatalogueForTests({ resolve: () => { throw new Error("mock catalogue failure"); }, alert: s2.alert });
    try {
      assert.equal(servedOpenaiModelOr("", "gpt-realtime"), "gpt-realtime");
    } finally {
      restore2();
      console.warn = warn;
    }
    assert.equal(logged.length, 1, "one console line");
    assert.match(logged[0], /serving gpt-realtime$/, `the served id is logged: ${logged[0]}`);
    assert.equal(s2.calls.length, 1);
    assert.equal(
      s2.calls[0].body,
      `The voice catalogue offers no usable OpenAI model (Error). Calls on the OpenAI default keep running on ${CLIENT_DEFAULT_MODEL} until this is fixed.`,
      "the alert text is unchanged",
    );
  }
  console.log("ok: 2. fail-open: today's model + one alert, never a throw");

  // ── 3. The call-path pieces follow the catalogue ──────────────────────
  {
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: async () => undefined });
    try {
      const dflt = account(null, "fr", CLIENT_DEFAULT_MODEL);
      const explicit = account(null, "fr", "gpt-realtime-mini");
      assert.equal(inboundOpenaiModel(dflt), MOCK);
      assert.equal(inboundOpenaiModel(explicit), "gpt-realtime-mini");
      // The decision's "today" keeps today's value; the served engine resolves it (step 4).
      assert.deepEqual(inboundToday(dflt), { engine: "openai", model: CLIENT_DEFAULT_MODEL }, "the engine decision's today = today's value");
      assert.deepEqual(inboundToday(explicit), { engine: "openai", model: "gpt-realtime-mini" });
      // The served voice and the legacy `model` field.
      const v = inboundCallVoice({ config: dflt, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
      assert.equal(v.advanced.model, MOCK);
      assert.equal(toEngineSettings(v, { defaultModel: inboundOpenaiModel(dflt) }).model, MOCK);
      const ve = inboundCallVoice({ config: explicit, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
      assert.equal(ve.advanced.model, "gpt-realtime-mini", "an explicit model is served as is");
      // Step 4 by the SERVED engine: OpenAI + the default → the latest; explicit / other engines → the same object.
      const onOpenai = (model: string | null, engine: Voice["engine"] = "auto") => ({ ...DEFAULT_VOICE, engine, advanced: { ...DEFAULT_VOICE.advanced, model } });
      assert.equal(openaiServedVoice(onOpenai(CLIENT_DEFAULT_MODEL)).advanced.model, MOCK);
      assert.equal(openaiServedVoice(onOpenai(null, "openai")).advanced.model, MOCK);
      for (const v of [onOpenai("gpt-realtime-mini"), onOpenai(CLIENT_DEFAULT_MODEL, "xai"), onOpenai(CLIENT_DEFAULT_MODEL, "gemini")]) {
        assert.equal(openaiServedVoice(v), v, `${v.engine}/${v.advanced.model}: untouched (the same object)`);
      }
      assert.equal(servedModelOn("openai", CLIENT_DEFAULT_MODEL), MOCK);
      assert.equal(servedModelOn("xai", CLIENT_DEFAULT_MODEL), CLIENT_DEFAULT_MODEL);
      assert.equal(servedModelOn("openai", "gpt-realtime-2.1"), "gpt-realtime-2.1");
      // Grok + Hebrew → the fallback runs OpenAI on the latest (the default account).
      const grokHe = inboundCallVoice({ config: account("xai", "he", CLIENT_DEFAULT_MODEL), connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES });
      assert.equal(grokHe.guard.kind, "fallback");
      assert.equal(voiceEngineOf(grokHe.voice), "openai");
      assert.equal(grokHe.voice.advanced.model, MOCK, "Grok + he → OpenAI on the latest");
      // Grok + fr: speaks; served on Grok → TODAY's voice, its legacy model leaf included (VP).
      const grokFrCfg = account("xai", "fr", CLIENT_DEFAULT_MODEL);
      const grokFr = inboundCallVoice({ config: grokFrCfg, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES });
      assert.equal(grokFr.guard.kind, "speaks");
      assert.equal(voiceEngineOf(grokFr.voice), "xai");
      assert.deepEqual(grokFr.voice, servedInboundVoice(grokFrCfg, CLIENT_DEFAULT_MODEL), "Grok + fr: today's voice, byte for byte");
      assert.equal(grokFr.voice.advanced.model, CLIENT_DEFAULT_MODEL);
      // A connector PINNED to OpenAI on a Grok account is served on OpenAI → the latest.
      const pinned = inboundCallVoice({ config: grokFrCfg, connectorVoice: { ...DEFAULT_VOICE, engine: "openai" }, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
      assert.equal(voiceEngineOf(pinned), "openai");
      assert.equal(pinned.advanced.model, MOCK, "a connector pinned to OpenAI on a Grok account → the latest");
      // A connector on the account's engine (auto) on a Grok account: today's bytes.
      const auto = inboundCallVoice({ config: grokFrCfg, connectorVoice: { ...DEFAULT_VOICE, engine: "auto" }, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
      assert.equal(voiceEngineOf(auto), "xai");
      assert.equal(auto.advanced.model, CLIENT_DEFAULT_MODEL);
      // Q4: a product override stored as {openai, 'gpt-realtime-2'} means the default → the latest; any other id kept.
      for (const [overrideModel, want] of [[CLIENT_DEFAULT_MODEL, MOCK], [null, MOCK], ["gpt-realtime-2.1", "gpt-realtime-2.1"], ["gpt-realtime-mini", "gpt-realtime-mini"]] as const) {
        for (const acct of [account(null, "fr", CLIENT_DEFAULT_MODEL), account(null, "fr", "")]) {
          const overrides = { ...noEngineOverrides(), reception: { engine: "openai" as const, model: overrideModel } };
          const decision = engineForCall({ path: "inbound", product: "reception", client: acct, overrides, language: "fr", languages: DEFAULT_ENGINE_LANGUAGES, today: inboundToday(acct) });
          const v = inboundCallVoice({ config: acct, connectorVoice: null, decision, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
          assert.equal(voiceEngineOf(v), "openai");
          assert.equal(v.advanced.model, want, `override {openai, ${overrideModel}} on model ${JSON.stringify(acct.model)} → ${want}`);
        }
        // An override to OpenAI on a Grok account that is NOT client-set can't happen (Grok = client set): the client wins, today's bytes.
        const grok = account("xai", "fr", CLIENT_DEFAULT_MODEL);
        const d = engineForCall({ path: "inbound", product: "reception", client: grok, overrides: { ...noEngineOverrides(), reception: { engine: "openai", model: overrideModel } }, language: "fr", languages: DEFAULT_ENGINE_LANGUAGES, today: inboundToday(grok) });
        assert.equal(inboundCallVoice({ config: grok, connectorVoice: null, decision: d, languages: DEFAULT_ENGINE_LANGUAGES }).voice.advanced.model, CLIENT_DEFAULT_MODEL);
      }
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

  // ── 3b. SALES keeps today's fallback (VP: sales is not in this change) ──
  {
    // main 4f59e38: fallbackCandidates(openaiModel) with REALTIME_PROVIDER_MODEL.openai = "gpt-realtime-2"
    // (lib/realtime-provider.ts:14, lib/engine-language-guard.ts:66-71), reproduced as a fixture.
    const MAIN_DEFAULT = "gpt-realtime-2";
    const mainCandidates = (openaiModel: string) => [
      ...[...new Set([openaiModel.trim() || MAIN_DEFAULT, MAIN_DEFAULT])].map((model) => ({ engine: "openai", model })),
      { engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini },
      { engine: "xai", model: REALTIME_PROVIDER_MODEL.xai },
    ];
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: async () => undefined });
    try {
      for (const path of ["campaign", "outbound_test"] as const) {
        assert.equal(fallbackOpenaiDefault(path), "gpt-realtime-2", `${path}: today's default candidate, never the resolver`);
        for (const env of ["gpt-realtime", "gpt-realtime-2", "gpt-realtime-2.1", "gpt-realtime-mini", "", "  ", "gpt-mock-env"]) {
          assert.deepEqual(fallbackCandidates(env, fallbackOpenaiDefault(path)), mainCandidates(env), `${path} env ${JSON.stringify(env)}: main's candidates`);
        }
        // Behavioural: the env model lacks French, only gpt-realtime-2 has it → that model (main's) is the
        // guard's verdict. (2026-12-16: a NON-listed env id here; a listed one is mapped before the guard.)
        const table = { ...DEFAULT_ENGINE_LANGUAGES, openai: { "*": ["en", "he"], "gpt-realtime-2": ["fr", "en", "he"], [MOCK]: ["fr", "en", "he"] } };
        const g = languageGuardedVoice({
          path,
          voice: { ...DEFAULT_VOICE, engine: "auto", advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-mock-env" } },
          language: "fr",
          openaiModel: "gpt-mock-env",
          languages: table,
          remap: (fb) => ({ ...DEFAULT_VOICE, engine: fb.engine, advanced: { ...DEFAULT_VOICE.advanced, model: fb.model } }),
        });
        assert.deepEqual(g.guard.kind === "fallback" ? [g.guard.engine, g.guard.model] : g.guard.kind, ["openai", "gpt-realtime-2"], `${path}: today's fallback model`);
        // 2026-12-16 rule (d): the fallback's gpt-realtime-2 is a listed retiring id → the SERVED voice runs the latest.
        assert.equal(g.voice.advanced.model, MOCK, `${path}: the served voice's retiring model mapped by the served-engine step`);
      }
      assert.equal(fallbackOpenaiDefault("inbound"), MOCK, "inbound: the latest offered");
    } finally {
      restore();
    }
  }
  console.log("ok: 3b. sales: the fallback candidates are main's for every env model; inbound: the latest");

  // ── 4. The admin picker ───────────────────────────────────────────────
  {
    // No option (the voice picker's, the product override's) names the marker.
    for (const o of ADMIN_ENGINE_OPTIONS) assert.notEqual(o.model as string | null | undefined, CLIENT_DEFAULT_MODEL, `${o.id}: never the marker`);
    for (const p of ["reception", "reception_multi", "sales"] as const) {
      const opts = engineOptionCoverage(p, { ...DEFAULT_ENGINE_LANGUAGES, openai: { ...DEFAULT_ENGINE_LANGUAGES.openai, [CLIENT_DEFAULT_MODEL]: ["fr"] } });
      assert.ok(!opts.some((o) => o.engine === "openai" && o.model === CLIENT_DEFAULT_MODEL), `${p}: the override picker never offers the marker (even from the table)`);
      assert.ok(opts.some((o) => o.engine === "openai" && o.model === null), `${p}: OpenAI's default is offered (model null)`);
    }
    // An admin is handed OpenAI's default as null (never the legacy id), read as the default option.
    const legacyVoice: Voice = { ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, model: CLIENT_DEFAULT_MODEL } };
    const adminView = voiceForViewer(legacyVoice, true) as Voice;
    assert.equal(adminView.advanced.model, null, "the admin view: the legacy default → null");
    assert.equal(engineOptionOf(adminView), "openai-default");
    const pinnedView = voiceForViewer({ ...legacyVoice, advanced: { ...legacyVoice.advanced, model: "gpt-realtime-2.1" } }, true) as Voice;
    assert.equal(pinnedView.advanced.model, "gpt-realtime-2.1");
    assert.equal(engineOptionOf(pinnedView), "openai-2.1");
    const nullVoice: Voice = { ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, model: null } };
    assert.equal(voiceForViewer(nullVoice, true), nullVoice, "already null: the same object");

    // Every option, saved through the real voice write from two starting
    // states (the default, a pinned 2.1), serves exactly its model.
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: async () => undefined });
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
