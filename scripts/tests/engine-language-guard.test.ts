// ENGINE × LANGUAGE guard (VP rule), the pure parts and the call-time wrapper:
//   1. languageGuard: the engine speaks the language → "speaks" (nothing
//      changes); else the FIRST engine of the fixed order (OpenAI: the call's
//      model, then gpt-realtime-2; Gemini; Grok) that is honoured for the
//      product and speaks it; none → "none" (today's engine kept). Unknown /
//      missing = not spoken. Sales honours OpenAI only.
//   2. the voice FOLLOWS the fallback engine, never the worker's gender
//      fallback: every engine pair × the 6 recommended voices, receptionist
//      AND connector (#483's read-time mapping onto the FALLBACK engine),
//      through toEngineSettings (the payload fields) to the worker oracle;
//      Gemini / Grok targets take the override branch, OpenAI the voice column;
//   3. guardCallLanguageSafely: speaks → the SAME voice, no alert; fallback /
//      none → ONE alert keyed per account (24 h dedup); throw-injection (the
//      table read, the remap, the alert sink) → today's voice + one
//      guard-failed alert, nothing propagates;
//   4. source guard: every call path that picks an engine (inbound, campaign,
//      outbound test) runs its served voice through guardCallLanguageSafely,
//      after the override decision and before toEngineSettings, never the
//      unwrapped guard;
//   5. save time (pure + injected reads): the 3 codes and the 4 gate cases
//      (allowed / refused / unchanged re-send passes / omitted keeps stored).
// Mock data only. Run with:  npx tsx scripts/tests/engine-language-guard.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { servedConnectorVoice } from "../../lib/connectors/route";
import { pinEngineVoice } from "../../lib/connectors/voice-engine";
import { LANGUAGE_FALLBACK_ORDER, fallbackCandidates, languageGuard } from "../../lib/engine-language-guard";
import { latestOpenaiModel } from "../../lib/openai-latest-model";
import {
  engineLanguageFallbackAlertKey,
  engineLanguageGuardFailedAlertKey,
  guardCallLanguageSafely,
  languageAlertBody,
  type CallLanguageGuardInput,
} from "../../lib/engine-language-guard-load";
import {
  connectorEngineLanguageRefusal,
  engineLanguageSaveRefusal,
  languageHintOf,
  stateAfter,
  voiceLanguageMismatch,
  type LanguageSaveDeps,
  type LanguageSaveState,
} from "../../lib/engine-language-save";
import { DEFAULT_ENGINE_LANGUAGES, type EngineLanguages } from "../../lib/engine-languages";
import { noEngineOverrides } from "../../lib/engine-override";
import type { DecideDeps, EngineAlert } from "../../lib/engine-override-load";
import { honouredOptions } from "../../lib/engine-resolve";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "../../lib/realtime-provider";
import { equivalentVoice, recommendedVoices } from "../../lib/voice/catalogue";
import { resolveVoiceChoice } from "../../lib/voice/choice";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { toEngineSettings } from "../../lib/voice/engine";
import { connectorVoiceOnFallback, receptionistVoiceOnFallback } from "../../lib/voice/language-fallback-voice";

import { workerSpeaks } from "./fixtures/connector-voice-engine/worker-oracle";

const ROOT = new URL("../../", import.meta.url).pathname;
const code = (f: string) => readFileSync(join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const ENGINES: RealtimeProvider[] = ["openai", "gemini", "xai"];
const DAY_MS = 24 * 60 * 60 * 1000;
const USER = "00000000-0000-4000-8000-0000000000aa";
const IN = honouredOptions("reception");
const SALES = honouredOptions("sales");
/** A table where only `speakers` speak `lang`. */
const only = (lang: string, ...speakers: RealtimeProvider[]): EngineLanguages => ({
  openai: { "*": speakers.includes("openai") ? [lang] : [] },
  gemini: { "*": speakers.includes("gemini") ? [lang] : [] },
  xai: { "*": speakers.includes("xai") ? [lang] : [] },
});

type Call = Parameters<EngineAlert>[0];
const recorder = (fail = false) => {
  const calls: Call[] = [];
  const alert: EngineAlert = async (a) => {
    calls.push(a);
    if (fail) throw new Error("mock sink down");
    return true;
  };
  return { calls, alert };
};

async function main() {
  // ── 1. The pure decision ──────────────────────────────────────────────
  assert.deepEqual([...LANGUAGE_FALLBACK_ORDER], ["openai", "gemini", "xai"], "the fixed order");
  assert.deepEqual(fallbackCandidates("gpt-realtime-2.1", "gpt-realtime-2"), [
    { engine: "openai", model: "gpt-realtime-2.1" },
    { engine: "openai", model: "gpt-realtime-2" },
    { engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini },
    { engine: "xai", model: REALTIME_PROVIDER_MODEL.xai },
  ]);
  assert.deepEqual(fallbackCandidates("gpt-realtime-2", "gpt-realtime-2").length, 3, "the default OpenAI model is not tried twice");
  const g = (engine: RealtimeProvider, language: string, languages: EngineLanguages, honoured = IN, model = "gpt-realtime-2") =>
    languageGuard({ engine, model, openaiModel: model, openaiDefaultModel: "gpt-realtime-2", language, languages, honoured });
  for (const e of ENGINES) for (const l of ["fr", "en"]) assert.deepEqual(g(e, l, DEFAULT_ENGINE_LANGUAGES), { kind: "speaks" }, `${e} speaks ${l} by default`);
  assert.deepEqual(g("openai", "he", DEFAULT_ENGINE_LANGUAGES), { kind: "speaks" });
  // Default table: Grok / Gemini speak no Hebrew → OpenAI (first of the order).
  for (const e of ["gemini", "xai"] as const) {
    assert.deepEqual(g(e, "he", DEFAULT_ENGINE_LANGUAGES), {
      kind: "fallback",
      engine: "openai",
      model: "gpt-realtime-2",
      ignored: { reason: "language", wanted: { engine: e, model: REALTIME_PROVIDER_MODEL[e] } },
    }, `${e} + he → openai`);
  }
  // The order: the first that speaks, never the engine the call is already on.
  assert.equal((g("openai", "fr", only("fr", "gemini", "xai")) as { engine: string }).engine, "gemini");
  assert.equal((g("openai", "fr", only("fr", "xai")) as { engine: string }).engine, "xai");
  assert.equal((g("xai", "fr", only("fr", "openai", "gemini")) as { engine: string }).engine, "openai");
  // A per-model entry: the account's OpenAI model lacks it, the default has it.
  {
    const t: EngineLanguages = { ...DEFAULT_ENGINE_LANGUAGES, openai: { "*": ["fr"], "gpt-realtime-2.1": [] } };
    assert.deepEqual(g("openai", "fr", t, IN, "gpt-realtime-2.1"), {
      kind: "fallback",
      engine: "openai",
      model: "gpt-realtime-2",
      ignored: { reason: "language", wanted: { engine: "openai", model: "gpt-realtime-2.1" } },
    });
  }
  // None speaks it / unknown / malformed language → none (never a failed call).
  assert.equal(g("xai", "fr", only("fr")).kind, "none");
  assert.equal(g("openai", "es", DEFAULT_ENGINE_LANGUAGES).kind, "none", "unknown language = not spoken");
  assert.equal(g("openai", "", DEFAULT_ENGINE_LANGUAGES).kind, "none");
  // Sales: OpenAI only (the worker honours nothing else on outbound calls).
  assert.equal(g("openai", "fr", only("fr", "gemini", "xai"), SALES).kind, "none", "sales never falls back to Gemini / Grok");
  assert.deepEqual(g("openai", "fr", { ...only("fr", "gemini"), openai: { "*": [], "gpt-realtime-2": ["fr"] } }, SALES, "gpt-realtime"), {
    kind: "fallback",
    engine: "openai",
    model: "gpt-realtime-2",
    ignored: { reason: "language", wanted: { engine: "openai", model: "gpt-realtime" } },
  });
  console.log("ok: 1. the fixed order (openai → gemini → xai), honoured per product, unknown = not spoken, none = today's engine");

  // ── 2. The voice follows the fallback engine (36 receptionist + 36 connector) ──
  const lines: string[] = [];
  for (const from of ENGINES) {
    for (const to of ENGINES) {
      if (from === to) continue;
      const table = only("fr", to);
      for (const rec of recommendedVoices(from)) {
        const want = equivalentVoice(rec.id, to)!.name;
        // Receptionist: the voice the account uses on `from` (the choice resolved there).
        const reception = resolveVoiceChoice(DEFAULT_VOICE, { ...DEFAULT_VOICE, engine: from === "openai" ? "auto" : from }, { voiceId: rec.id }, from);
        const served = { ...reception, advanced: { ...reception.advanced, model: "gpt-realtime-2" } };
        // Connector: its stored voice ("auto", pinned to its engine's voice by the write rules).
        const stored = pinEngineVoice(resolveVoiceChoice(DEFAULT_VOICE, DEFAULT_VOICE, { voiceId: rec.id }, from), from);
        const connectorToday = servedConnectorVoice(stored, "gpt-realtime-2", from);
        for (const [kind, today, remap] of [
          ["reception", served, (fb: { engine: RealtimeProvider; model: string }) => receptionistVoiceOnFallback(served, fb)],
          ["connector", connectorToday, (fb: { engine: RealtimeProvider; model: string }) => connectorVoiceOnFallback(stored, fb, "gpt-realtime-2")],
        ] as const) {
          assert.equal(workerSpeaks(payload(today)).engine, from, `${kind} ${rec.name}: today on ${from}`);
          const { calls, alert } = recorder();
          const r = await guardCallLanguageSafely({
            path: "inbound",
            userId: USER,
            voice: today,
            language: "fr",
            openaiModel: "gpt-realtime-2",
            alert,
            deps: { languages: async () => table },
            remap,
          });
          assert.equal(r.guard.kind, "fallback", `${kind} ${from}→${to} ${rec.name}`);
          const spoken = workerSpeaks(payload(r.voice));
          assert.equal(spoken.engine, to, `${kind} ${from}→${to} ${rec.name}: the call runs on the fallback engine`);
          assert.equal(spoken.voice, want, `${kind} ${from}→${to} ${rec.name}: the catalogue equivalent`);
          assert.equal(spoken.branch, to === "openai" ? "voice-column" : "override", `${kind} ${from}→${to} ${rec.name}: never the gender fallback`);
          assert.equal(calls.length, 1, "one alert");
          if (kind === "reception") lines.push(`${from}→${to} ${rec.name} → ${spoken.voice} (${spoken.branch})`);
        }
      }
      // 6 distinct voices on the fallback engine, per pair.
      const heard = recommendedVoices(from).map((rec) => equivalentVoice(rec.id, to)!.name);
      assert.equal(new Set(heard).size, 6, `${from}→${to}: 6 distinct voices`);
    }
  }
  assert.equal(lines.length, 36);
  console.log(`ok: 2. 6 engine pairs × 6 recommended voices, receptionist + connector, through the payload to the worker oracle:\n  ${lines.join("\n  ")}`);

  // ── 3. The wrapper ────────────────────────────────────────────────────
  // An EXPLICIT model: the guard hands back the same object. (The column default marker on
  // an inbound OpenAI voice is served as the latest offered model: checked right below.)
  const marin: Voice = { ...DEFAULT_VOICE, voiceId: "marin", advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime-mini" } };
  const base = (over: Partial<CallLanguageGuardInput> = {}): CallLanguageGuardInput => ({
    path: "inbound",
    userId: USER,
    voice: marin,
    language: "fr",
    openaiModel: "gpt-realtime-2",
    alert: async () => true,
    deps: { languages: async () => DEFAULT_ENGINE_LANGUAGES },
    remap: (fb) => receptionistVoiceOnFallback(marin, fb),
    ...over,
  });
  for (const path of ["inbound", "campaign", "outbound_test"] as const) {
    const { calls, alert } = recorder();
    const r = await guardCallLanguageSafely(base({ path, alert }));
    assert.equal(r.voice, marin, `${path}: speaks → the SAME voice object (today's bytes)`);
    // The column default marker on OpenAI: inbound serves the latest offered model; sales too since
    // 2026-12-16 (the marker is ALSO a listed retiring id: rule (d), lib/openai-latest-model.ts).
    const marker: Voice = { ...marin, advanced: { ...marin.advanced, model: "gpt-realtime-2" } };
    const m = await guardCallLanguageSafely(base({ path, voice: marker, alert: async () => true }));
    assert.equal(m.voice.advanced.model, latestOpenaiModel(), `${path}: the marker (a retiring id) → the latest offered`);
    assert.deepEqual(r.guard, { kind: "speaks" });
    assert.equal(calls.length, 0, `${path}: speaks → no alert`);
  }
  {
    const { calls, alert } = recorder();
    const r = await guardCallLanguageSafely(base({ alert, deps: { languages: async () => only("fr", "gemini") } }));
    assert.equal(r.guard.kind, "fallback");
    assert.equal(r.voice.engine, "gemini");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].key, engineLanguageFallbackAlertKey(USER));
    assert.equal(calls[0].key, `engine_language_fallback:${USER}`, "one key per account (every path)");
    assert.equal(calls[0].dedupMs, DAY_MS, "deduplicated over 24 h");
  }
  {
    const { calls, alert } = recorder();
    const r = await guardCallLanguageSafely(base({ path: "campaign", alert, deps: { languages: async () => only("fr", "gemini") } }));
    assert.deepEqual([r.guard.kind, r.voice], ["none", marin], "sales: no honoured engine speaks it → today's voice");
    assert.deepEqual(calls.map((c) => c.key), [engineLanguageFallbackAlertKey(USER)]);
  }
  // The fallback alert throwing: the guard's result stands.
  {
    const { alert } = recorder(true);
    const r = await guardCallLanguageSafely(base({ alert, deps: { languages: async () => only("fr", "xai") } }));
    assert.deepEqual([r.guard.kind, r.voice.engine], ["fallback", "xai"]);
  }
  // Throw-injection: today's voice + ONE guard-failed alert, nothing propagates.
  class LanguagesReadError extends Error {}
  class RemapError extends Error {}
  const failures: Array<[string, Partial<CallLanguageGuardInput>]> = [
    ["the table read", { deps: { languages: async () => { throw new LanguagesReadError("mock"); } } }],
    ["the remap", { deps: { languages: async () => only("fr", "gemini") }, remap: () => { throw new RemapError("mock"); } }],
  ];
  for (const [point, over] of failures) {
    for (const path of ["inbound", "campaign", "outbound_test"] as const) {
      if (point === "the remap" && path !== "inbound") continue; // sales never remaps to Gemini
      for (const sinkDown of [false, true]) {
        const { calls, alert } = recorder(sinkDown);
        const r = await guardCallLanguageSafely(base({ ...over, path, alert }));
        assert.equal(r.voice, marin, `${point} on ${path}: today's voice`);
        assert.deepEqual(r.guard, { kind: "failed" });
        assert.equal(calls.length, 1, `${point} on ${path}${sinkDown ? " + sink down" : ""}: one alert attempted`);
        const family = path === "inbound" ? "reception" : "sales";
        assert.equal(calls[0].key, engineLanguageGuardFailedAlertKey(family));
        assert.equal(calls[0].key, `engine_language_guard_failed:${family}`);
        assert.equal(calls[0].dedupMs, DAY_MS);
        assert.doesNotMatch(calls[0].body + calls[0].subject, new RegExp(`${USER}|mock`), "no account id, no error message: the class only");
      }
    }
  }
  console.log("ok: 3. speaks → same voice, no alert; fallback / none → one alert per account per day; every throw → today's voice + one guard-failed alert");

  // ── 4. Source guard: every call path goes through the wrapper ─────────
  // Inbound: the steps run in lib/agent/inbound-served-engine.ts (shared with the prompt preview);
  // inbound.ts serves what it returns.
  const PATHS = ["lib/agent/inbound-served-engine.ts", "lib/agent/session-config/campaign.ts", "lib/agent/session-config/outbound-test.ts"];
  for (const f of PATHS) {
    const c = code(f);
    const served = f === PATHS[0] ? "voice" : "voiceConfig";
    assert.equal((c.match(/guardCallLanguageSafely\(/g) ?? []).length, 1, `${f}: one guard call`);
    assert.doesNotMatch(c, /guardCallLanguage\(/, `${f}: never the unwrapped guard`);
    assert.doesNotMatch(c, /languageGuard\(/, `${f}: never the pure decision directly`);
    const iDecide = c.indexOf("decideEngineSafely(");
    const iGuard = c.indexOf("guardCallLanguageSafely(");
    const iEngine = c.indexOf(`toEngineSettings(${served}`);
    assert.ok(iDecide > 0 && iDecide < iGuard && iGuard < iEngine, `${f}: override decision → language guard → toEngineSettings`);
    // Voice v2: the guard's engine × language table rides along (the prompt's language block names the served engine's languages).
    if (f === PATHS[0]) assert.match(c, /const \{ voice, languages \} = await guardCallLanguageSafely\(/, `${f}: the served voice IS the guard's`);
    else assert.match(c, /const \{ voice: voiceConfig(?:, languages: engineLanguageTable)? \} = await guardCallLanguageSafely\(/, `${f}: the served voiceConfig IS the guard's`);
    assert.equal((c.match(/toEngineSettings\(/g) ?? []).length, 1, `${f}: one engine-settings build`);
  }
  const CC_TRY = "lib/cc-voice-try/config.ts";
  {
    // The demo's voice try (a fixed agent, no account → no engine override to decide): the same guard, before the engine settings.
    const c = code(CC_TRY);
    assert.equal((c.match(/guardCallLanguageSafely\(/g) ?? []).length, 1, `${CC_TRY}: one guard call`);
    assert.doesNotMatch(c, /guardCallLanguage\(|languageGuard\(/, `${CC_TRY}: never the unwrapped guard`);
    assert.match(c, /const \{ voice: voiceConfig, languages: engineLanguageTable, guard \} = await guardCallLanguageSafely\(/, `${CC_TRY}: the served voiceConfig IS the guard's`);
    assert.ok(c.indexOf("guardCallLanguageSafely(") < c.indexOf("toEngineSettings(voiceConfig"), `${CC_TRY}: language guard → toEngineSettings`);
    assert.equal((c.match(/toEngineSettings\(/g) ?? []).length, 1, `${CC_TRY}: one engine-settings build`);
  }
  {
    // The inbound handler: the shared resolver's voice is the served voiceConfig, its engine settings the payload's.
    const c = code("lib/agent/session-config/inbound.ts");
    assert.doesNotMatch(c, /guardCallLanguage(Safely)?\(|languageGuard\(|toEngineSettings\(|decideEngineSafely\(/, "inbound.ts: no second guard / decision / engine build");
    assert.match(c, /const \{ voice: voiceConfig, languages: engineLanguageTable \} = await inboundServedVoice\(/, "inbound.ts: the served voiceConfig IS the guard's");
    const iVoice = c.indexOf("await inboundServedVoice(");
    const iEngine = c.indexOf("inboundServedEngine(voiceConfig");
    assert.ok(iVoice > 0 && iVoice < iEngine, "inbound.ts: served voice → engine settings");
    assert.equal((c.match(/inboundServed(Voice|Engine)\(/g) ?? []).length, 2, "inbound.ts: one call each");
  }
  // Every session-config origin is served by one of those three handlers.
  const sc = code("app/api/agent/session-config/route.ts") + code("lib/agent/session-config/origin.ts");
  for (const h of ["buildInboundConfig|handleInboundConfig", "handleCampaignConfig", "handleOutboundTestConfig"]) assert.match(sc, new RegExp(h), `session-config dispatches to ${h}`);
  for (const [route, h] of [
    ["app/api/agent/config/route.ts", "handleInboundConfig"],
    ["app/api/agent/campaign-config/route.ts", "handleCampaignConfig"],
    ["app/api/agent/outbound-test-config/route.ts", "handleOutboundTestConfig"],
  ]) assert.match(code(route), new RegExp(h), `${route} → ${h}`);
  // No other call-path file builds engine settings for the worker.
  const { execSync } = await import("node:child_process");
  const builders = execSync(`grep -rl "toEngineSettings(" lib app --include=*.ts`, { cwd: ROOT }).toString().trim().split("\n").sort();
  // Besides the three handlers and the demo's voice try: legacy-fields.ts = A1's proof script only (no
  // route imports it), engine.ts = the definition, store.ts = the legacy
  // column write, adapters.ts = a comment.
  assert.deepEqual(builders, ["lib/agent/legacy-fields.ts", ...PATHS, CC_TRY, "lib/voice/adapters.ts", "lib/voice/engine.ts", "lib/voice/store.ts"].sort(), "the only engine-settings builders");
  assert.doesNotMatch(execSync(`grep -rl "legacy-fields" app lib --include=*.ts || true`, { cwd: ROOT }).toString(), /route\.ts|session-config/, "brickFields is not on a call path");
  console.log("ok: 4. source guard: inbound (phone / web / call_me / connector), campaign, outbound test → guardCallLanguageSafely");

  // ── 5. Save time ──────────────────────────────────────────────────────
  const S = (o: Partial<LanguageSaveState> = {}): LanguageSaveState => ({ realtimeProvider: null, model: "gpt-realtime-2", primaryLanguage: "fr", voiceProfile: null, ...o });
  assert.equal(languageHintOf(null), "auto");
  assert.equal(languageHintOf({ languageHint: "he" }), "he");
  assert.deepEqual(stateAfter(S(), { primaryLanguage: "he", other: 1 }), S({ primaryLanguage: "he" }));
  assert.deepEqual(stateAfter(S({ realtimeProvider: "xai" }), { realtimeProvider: null }), S(), "a column cleared in updates wins");
  // voice_language_mismatch: the 4 cases.
  assert.equal(voiceLanguageMismatch(S(), S({ voiceProfile: { languageHint: "fr" } })), null, "allowed: the primary language");
  assert.equal(voiceLanguageMismatch(S(), S({ voiceProfile: { languageHint: "auto" } })), null, "allowed: auto");
  assert.deepEqual(voiceLanguageMismatch(S(), S({ voiceProfile: { languageHint: "he" } })), {
    status: 400,
    body: { error: "voice_language_mismatch", language: "he", primaryLanguage: "fr" },
  }, "refused");
  assert.equal(voiceLanguageMismatch(S({ voiceProfile: { languageHint: "he" } }), S({ voiceProfile: { languageHint: "he" } })), null, "unchanged re-send passes");
  assert.equal(voiceLanguageMismatch(S({ voiceProfile: { languageHint: "he" } }), stateAfter(S({ voiceProfile: { languageHint: "he" } }), {})), null, "omitted keeps the stored value");
  // Engine/language codes, with injected reads (no override → no DB read).
  const noXaiHe: LanguageSaveDeps = { overrides: async () => noEngineOverrides(), languages: async () => DEFAULT_ENGINE_LANGUAGES, pinnedConnectors: async () => [] };
  const xai = S({ realtimeProvider: "xai" });
  for (const isAdmin of [false, true]) {
    assert.equal(await engineLanguageSaveRefusal(USER, xai, { ...xai, primaryLanguage: "en" }, isAdmin, noXaiHe), null, "allowed: Grok speaks en");
    assert.deepEqual(await engineLanguageSaveRefusal(USER, xai, { ...xai, primaryLanguage: "he" }, isAdmin, noXaiHe), {
      status: 409,
      body: { error: "language_unsupported_by_engine", language: "he", ...(isAdmin ? { engine: "xai" } : {}) },
    }, `refused (${isAdmin ? "admin: the engine named" : "tenant: no engine name"})`);
    const heXai = { ...xai, primaryLanguage: "he" };
    assert.equal(await engineLanguageSaveRefusal(USER, heXai, heXai, isAdmin, noXaiHe), null, "unchanged re-send passes (a state stored before the rule)");
    assert.equal(await engineLanguageSaveRefusal(USER, heXai, stateAfter(heXai, {}), isAdmin, noXaiHe), null, "omitted keeps the stored value");
  }
  const he = S({ primaryLanguage: "he" });
  assert.equal(await engineLanguageSaveRefusal(USER, he, { ...he, realtimeProvider: null, model: "gpt-realtime-2.1" }, true, noXaiHe), null, "allowed: OpenAI speaks he");
  assert.deepEqual(await engineLanguageSaveRefusal(USER, he, { ...he, realtimeProvider: "xai" }, true, noXaiHe), {
    status: 409,
    body: { error: "engine_language_unsupported", language: "he", engine: "xai", model: REALTIME_PROVIDER_MODEL.xai },
  }, "an admin engine choice that can't speak he");
  // The EFFECTIVE engine: a product override that speaks the language is what the calls run on.
  {
    const deps: LanguageSaveDeps = {
      overrides: async () => ({ ...noEngineOverrides(), reception: { engine: "xai", model: null } }),
      entitled: async () => ["reception"],
      languages: async () => DEFAULT_ENGINE_LANGUAGES,
      pinnedConnectors: async () => [],
    };
    assert.equal(await engineLanguageSaveRefusal(USER, S(), S({ primaryLanguage: "he" }), false, deps), null, "the override is ignored for he at call time → OpenAI speaks it");
    const noOpenaiHe: LanguageSaveDeps = { ...deps, languages: async () => ({ ...DEFAULT_ENGINE_LANGUAGES, openai: { "*": ["fr", "en"] }, xai: { "*": ["fr", "en", "he"] } }) };
    assert.equal(await engineLanguageSaveRefusal(USER, S(), S({ primaryLanguage: "he" }), false, noOpenaiHe), null, "the product override (Grok) speaks he → allowed");
  }
  // The reverse: a primaryLanguage change a live connector's PINNED engine can't speak.
  {
    const C1 = "00000000-0000-4000-8000-0000000c0001";
    const C2 = "00000000-0000-4000-8000-0000000c0002";
    const pins: LanguageSaveDeps = {
      ...noXaiHe,
      pinnedConnectors: async () => [
        { id: C1, engine: "xai", model: null },
        { id: C2, engine: "openai", model: "gpt-realtime-2.1" },
      ],
    };
    const fr = S();
    assert.equal(await engineLanguageSaveRefusal(USER, fr, { ...fr, primaryLanguage: "en" }, true, pins), null, "allowed: every pinned engine speaks en");
    assert.deepEqual(await engineLanguageSaveRefusal(USER, fr, { ...fr, primaryLanguage: "he" }, true, pins), {
      status: 409,
      body: { error: "language_unsupported_by_engine", language: "he", connectorIds: [C1] },
    }, "refused: the admin sees which connector (pinned xai) can't speak he");
    assert.deepEqual(await engineLanguageSaveRefusal(USER, fr, { ...fr, primaryLanguage: "he" }, false, pins), {
      status: 409,
      body: { error: "language_unsupported_by_engine", language: "he" },
    }, "refused: a tenant sees no connector id");
    const he = S({ primaryLanguage: "he" });
    assert.equal(await engineLanguageSaveRefusal(USER, he, he, true, pins), null, "unchanged re-send passes");
    assert.equal(await engineLanguageSaveRefusal(USER, he, stateAfter(he, { agentName: "x" }), true, pins), null, "omitted keeps the stored value");
  }
  // Connector POST / PATCH: an admin-pinned engine that can't speak the account's language.
  {
    const L: Pick<DecideDeps, "languages"> = { languages: async () => DEFAULT_ENGINE_LANGUAGES };
    const he = { primaryLanguage: "he", model: "gpt-realtime-2" };
    const pinned = (engine: Voice["engine"]): Voice => ({ ...DEFAULT_VOICE, engine });
    assert.equal(await connectorEngineLanguageRefusal(null, pinned("openai"), he, L), null, "allowed: a pinned OpenAI speaks he");
    assert.equal(await connectorEngineLanguageRefusal(null, pinned("auto"), he, L), null, "auto is never refused");
    assert.deepEqual(await connectorEngineLanguageRefusal(pinned("auto"), pinned("xai"), he, L), {
      status: 409,
      body: { error: "engine_language_unsupported", language: "he", engine: "xai", model: REALTIME_PROVIDER_MODEL.xai },
    }, "refused: pinned xai on a he account");
    assert.deepEqual((await connectorEngineLanguageRefusal(null, pinned("gemini"), he, L))?.body.error, "engine_language_unsupported", "refused on a create too");
    assert.equal(await connectorEngineLanguageRefusal(pinned("xai"), pinned("xai"), he, L), null, "unchanged re-send passes (stored before the rule)");
    assert.equal(await connectorEngineLanguageRefusal(pinned("xai"), null, he, L), null, "nothing pinned to store (NULL voice): passes");
    assert.equal(await connectorEngineLanguageRefusal(null, pinned("xai"), { primaryLanguage: "fr", model: null }, L), null, "allowed: xai speaks fr");
  }
  // The alert names WHERE the engine came from.
  {
    const g = { kind: "fallback" as const, engine: "openai" as const, model: "gpt-realtime-2", ignored: { reason: "language" as const, wanted: { engine: "xai" as const, model: "grok-voice-3.0" } } };
    const base = { path: "inbound" as const, userId: USER, language: "he" };
    assert.equal(
      languageAlertBody(base, g),
      `The engine xai grok-voice-3.0 of account ${USER} does not speak its language (he). Its inbound calls run on openai gpt-realtime-2 instead until this is fixed.`,
      "receptionist: the account-engine text, as before",
    );
    assert.equal(
      languageAlertBody(base, g, { name: "Agent de démonstration" }),
      `The connector Agent de démonstration of account ${USER} is pinned to xai grok-voice-3.0, which does not speak its language (he); its calls run on openai gpt-realtime-2 instead.`,
      "connector: named, with its pinned engine",
    );
  }
  console.log("ok: 5. save time: voice_language_mismatch (400), language_unsupported_by_engine / engine_language_unsupported (409); allowed / refused / re-send / omitted; connector pins (both directions); the alert texts");
  console.log("ALL ENGINE-LANGUAGE GUARD TESTS PASSED");
}

function payload(v: Voice) {
  const e = toEngineSettings(v, { defaultModel: "gpt-realtime-2" });
  return { realtimeProvider: e.realtimeProvider, voice: e.voice, voiceProfile: { voiceOverrides: e.voiceProfile.voiceOverrides } };
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
