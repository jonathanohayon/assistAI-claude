// The prompt PREVIEW's language rule = the rule of the engine the account's
// reception call is SERVED (VP: « a preview that can show different
// languages than the call uses is a lie waiting for a support ticket »).
// ONE resolver, lib/agent/inbound-served-engine.ts, run by the call path
// (lib/agent/session-config/inbound.ts) and the preview
// (lib/agent/session-instructions-load.ts, accountCallLanguageRule):
//   1. an ENGINE OVERRIDE moves the call (OpenAI account → Grok): the preview
//      names Grok's languages, as the call;
//   2. the language GUARD falls back (Grok without French → OpenAI): the
//      preview names OpenAI's languages, as the call;
//   3. GPT-Live stored: on OpenAI the preview names GPT-Live's list; moved by
//      an override, the served engine's (never GPT-Live's);
//   4. no override, the engine speaks the language: the stored engine's rule
//      (today's preview, unchanged);
//   5. fail-open: the decision / the table read throwing → today's engine,
//      the default table, as the call;
//   each case against two oracles: (a) the call path's own steps with the
//   call's alert sink, (b) the voice picker's pure composition
//   (lib/voice/inbound-call-voice.ts inboundCallVoice, held equal to the call
//   path by scripts/tests/voice-picker-fallback*.test.ts); the rendered
//   language block (the `instructions` text) compared byte for byte;
//   6. source guards: both readers call the shared resolver.
// The end-to-end equality through the real routes and a seeded DB:
// scripts/engine-language-guard-db.sh (c).
// Mock data only, no DB, no provider. Run with:  npx tsx scripts/tests/preview-served-engine.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { servedLanguageRule } from "../../lib/agent/call-language-rule";
import { accountCallLanguageRule, inboundCallLanguages, inboundServedEngine, inboundServedVoice } from "../../lib/agent/inbound-served-engine";
import { DEFAULT_ENGINE_LANGUAGES, type EngineLanguages } from "../../lib/engine-languages";
import { noEngineOverrides, type EngineOverrides } from "../../lib/engine-override";
import { decideEngineSafely, decideInboundEngine, inboundToday, type DecideDeps, type EngineAlert } from "../../lib/engine-override-load";
import { GPT_LIVE, gptLiveServeDecision } from "../../lib/gpt-live";
import type { PersonaLanguage } from "../../lib/persona/contract";
import { inboundLanguageDirective } from "../../lib/persona/languages";
import type { ResolvedTenant } from "../../lib/tenant";
import { voiceEngineOf } from "../../lib/voice/choice";
import { inboundCallVoice } from "../../lib/voice/inbound-call-voice";

// GPT-Live is SERVED only with the site switch on (lib/gpt-live-switch.ts); case 3 is about the
// served engine, so this file runs with it on (switch OFF: scripts/tests/gpt-live-switch.test.ts).
process.env.GPT_LIVE_SERVED = "on";

const ROOT = new URL("../../", import.meta.url).pathname;
const code = (f: string) => readFileSync(join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

type AccountConfig = ResolvedTenant["config"];
const USER = "00000000-0000-4000-8000-0000000000b1";

function account(realtimeProvider: string | null, primaryLanguage: string): AccountConfig {
  return {
    userId: USER,
    voice: "marin",
    model: "gpt-realtime-2",
    speed: 1,
    realtimeProvider,
    voiceProfile: null,
    noiseReductionLevel: null,
    primaryLanguage,
    personaConfig: null,
    voiceConfig: null,
  } as unknown as AccountConfig;
}

const overrides = (o: Partial<EngineOverrides>): DecideDeps["overrides"] => async () => ({ ...noEngineOverrides(), ...o });
const deps = (o: Partial<EngineOverrides>, table: EngineLanguages): DecideDeps => ({
  overrides: overrides(o),
  entitled: async () => ["reception"],
  languages: async () => table,
  clientSalesOverride: async () => null,
});
const XAI_NO_FR: EngineLanguages = { openai: { "*": ["fr", "en", "he"] }, gemini: { "*": ["fr", "en"] }, xai: { "*": ["en"] } };

const recorder = () => {
  const calls: unknown[] = [];
  const alert: EngineAlert = async (a) => {
    calls.push(a);
    return true;
  };
  return { calls, alert };
};

/** (a) The call path's steps for the account's own reception call, with the call's alert sink (inbound.ts's arguments). */
async function callRule(config: AccountConfig, d: DecideDeps) {
  const { alert } = recorder();
  const { callLanguage, callSpoken } = inboundCallLanguages(config, null);
  const { voice, languages } = await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice: null, agentVoiceV2: null, alert, deps: d });
  const { servedEngine, rule } = inboundServedEngine(voice, {
    config,
    callLanguage,
    callSpoken,
    route: "account",
    micTest: false,
    stored: { stored: null },
    table: languages,
  });
  return { primary: callLanguage.language, spoken: callSpoken, rule, served: servedEngine.realtimeProvider };
}

/** (b) The picker's pure composition (independent of inbound-served-engine.ts) + GPT-Live + the rule. */
async function pickerOracle(config: AccountConfig, d: DecideDeps, table: EngineLanguages) {
  const { decision } = await decideEngineSafely(() => decideInboundEngine(USER, config, async () => true, d), {
    path: "inbound",
    alert: async () => true,
    today: inboundToday(config),
  });
  const g = inboundCallVoice({ config, connectorVoice: null, decision, languages: table });
  const primary = config.primaryLanguage ?? "fr";
  const engine = voiceEngineOf(g.voice);
  const live = gptLiveServeDecision({ stored: config.realtimeProvider, route: "account", micTest: false, servedEngine: engine, language: primary });
  return servedLanguageRule({ primary, spoken: [], engine: live.live ? GPT_LIVE : engine, model: g.voice.advanced.model ?? null, table, lock: false });
}

/** The account's STORED engine's rule (the preview before this fix, for the « moved » assertions). */
const storedRule = (config: AccountConfig, table: EngineLanguages) =>
  servedLanguageRule({ primary: config.primaryLanguage ?? "fr", spoken: [], engine: config.realtimeProvider === GPT_LIVE ? GPT_LIVE : config.realtimeProvider ?? "openai", model: config.model, table, lock: false });

const block = (r: { primary: string; spoken: readonly string[]; rule: Parameters<typeof inboundLanguageDirective>[2] }) =>
  inboundLanguageDirective(r.primary, r.spoken as PersonaLanguage[], r.rule);

async function check(name: string, config: AccountConfig, d: DecideDeps, table: EngineLanguages, want: { served: string; supported: readonly string[]; moved: boolean }) {
  const preview = await accountCallLanguageRule(USER, config, d);
  const call = await callRule(config, d);
  assert.equal(call.served, want.served, `${name}: the call is served on ${want.served}`);
  assert.deepEqual(call.rule.supported, want.supported, `${name}: the call's list`);
  assert.deepEqual(preview, { primary: call.primary, spoken: call.spoken, rule: call.rule }, `${name}: preview rule == call rule`);
  assert.equal(block(preview), block(call), `${name}: preview language block == call language block (bytes)`);
  assert.deepEqual(preview.rule, await pickerOracle(config, d, table), `${name}: preview == the picker's composition`);
  const stored = storedRule(config, table);
  if (want.moved) assert.notDeepEqual(stored.supported, preview.rule.supported, `${name}: the stored engine names other languages (the case moves)`);
  else assert.deepEqual(stored.supported, preview.rule.supported, `${name}: unmoved: today's preview`);
  console.log(`ok: ${name}: served ${call.served}, preview == call [${preview.rule.supported.join(", ")}]${want.moved ? ` (stored engine: [${stored.supported.join(", ")}])` : ""}`);
}

async function main() {
  // 1. ENGINE OVERRIDE: an OpenAI account in Hebrew, the reception override → Grok... Grok has no
  //    Hebrew, so use French: the call runs on Grok, its list is Grok's (no hébreu).
  await check("override OpenAI → Grok (fr)", account(null, "fr"), deps({ reception: { engine: "xai", model: null } }, DEFAULT_ENGINE_LANGUAGES), DEFAULT_ENGINE_LANGUAGES, {
    served: "xai",
    supported: ["fr", "en"],
    moved: true,
  });
  //    an account's own engine setting beats the product override (ignored): the call stays, so does the preview.
  await check("override ignored on a Grok account (fr)", account("xai", "fr"), deps({ reception: { engine: "openai", model: null } }, DEFAULT_ENGINE_LANGUAGES), DEFAULT_ENGINE_LANGUAGES, {
    served: "xai",
    supported: ["fr", "en"],
    moved: false,
  });
  // 2. GUARD FALLBACK: Grok without French (engine-language-guard-db.sh (c)'s table) → OpenAI.
  await check("guard fallback Grok → OpenAI (fr, Grok speaks en only)", account("xai", "fr"), deps({}, XAI_NO_FR), XAI_NO_FR, {
    served: "openai",
    supported: ["fr", "en", "he"],
    moved: true,
  });
  //    the override onto an engine that can't speak the language → the guard's fallback wins.
  await check("override → Grok, guard → OpenAI (he)", account(null, "he"), deps({ reception: { engine: "xai", model: null } }, DEFAULT_ENGINE_LANGUAGES), DEFAULT_ENGINE_LANGUAGES, {
    served: "openai",
    supported: ["he", "fr", "en"],
    moved: false,
  });
  // 3. GPT-Live: served (no override) → its list; moved by an override → the served engine's.
  await check("GPT-Live stored, served (fr)", account(GPT_LIVE, "fr"), deps({}, DEFAULT_ENGINE_LANGUAGES), DEFAULT_ENGINE_LANGUAGES, {
    served: GPT_LIVE,
    supported: servedLanguageRule({ primary: "fr", spoken: [], engine: GPT_LIVE, model: null, lock: false }).supported,
    moved: false,
  });
  //    (GPT-Live's list and Grok's coincide on the default table: the served engine is what's checked.)
  await check("GPT-Live stored, override → Grok (fr)", account(GPT_LIVE, "fr"), deps({ reception: { engine: "xai", model: null } }, DEFAULT_ENGINE_LANGUAGES), DEFAULT_ENGINE_LANGUAGES, {
    served: "xai",
    supported: ["fr", "en"],
    moved: false,
  });
  //    with a table where Grok speaks French only, the lists differ: the preview names Grok's.
  const xaiFrOnly: EngineLanguages = { ...DEFAULT_ENGINE_LANGUAGES, xai: { "*": ["fr"] } };
  await check("GPT-Live stored, override → Grok (fr), Grok speaks fr only", account(GPT_LIVE, "fr"), deps({ reception: { engine: "xai", model: null } }, xaiFrOnly), xaiFrOnly, {
    served: "xai",
    supported: ["fr"],
    moved: true,
  });
  // 4. Unmoved: the stored engine speaks the language, no override → today's preview.
  for (const [e, lang] of [[null, "fr"], ["xai", "fr"], ["gemini", "en"], [null, "he"]] as const) {
    await check(`unmoved ${e ?? "openai"} (${lang})`, account(e, lang), deps({}, DEFAULT_ENGINE_LANGUAGES), DEFAULT_ENGINE_LANGUAGES, {
      served: e ?? "openai",
      supported: servedLanguageRule({ primary: lang, spoken: [], engine: e ?? "openai", model: null, table: DEFAULT_ENGINE_LANGUAGES, lock: false }).supported,
      moved: false,
    });
  }
  // 5. Fail-open, as the call: the decision throwing → today's engine; the table read throwing → the defaults.
  {
    class OverridesReadError extends Error {}
    class TableReadError extends Error {}
    const warn = console.warn;
    console.warn = () => {};
    try {
      const boom: DecideDeps = { ...deps({}, DEFAULT_ENGINE_LANGUAGES), overrides: async () => { throw new OverridesReadError("mock"); } };
      const p1 = await accountCallLanguageRule(USER, account("xai", "fr"), boom);
      const { served: s1, ...c1 } = await callRule(account("xai", "fr"), boom);
      assert.equal(s1, "xai", "decision throws: the call keeps today's engine");
      assert.deepEqual(p1, c1, "decision throws: preview == call");
      assert.deepEqual(p1.rule.supported, ["fr", "en"], "decision throws: today's engine (Grok)");
      const noTable: DecideDeps = { ...deps({}, DEFAULT_ENGINE_LANGUAGES), languages: async () => { throw new TableReadError("mock"); } };
      const p2 = await accountCallLanguageRule(USER, account("xai", "fr"), noTable);
      const { served: s2, ...c2 } = await callRule(account("xai", "fr"), noTable);
      assert.equal(s2, "xai", "table read throws: the call keeps today's engine");
      assert.deepEqual(p2, c2, "table read throws: preview == call");
      assert.deepEqual(p2.rule.supported, ["fr", "en"], "table read throws: the default table");
    } finally {
      console.warn = warn;
    }
    console.log("ok: 5. fail-open: preview == call (decision throws, table read throws)");
  }
  // The preview raises no admin alert (not a call); the call path's sink sees the fallback.
  {
    const sink = recorder();
    const config = account("xai", "fr");
    const warn = console.warn;
    console.warn = () => {};
    try {
      await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice: null, agentVoiceV2: null, alert: sink.alert, deps: deps({}, XAI_NO_FR) });
    } finally {
      console.warn = warn;
    }
    assert.equal(sink.calls.length, 1, "presence control: the fallback alerts through the call's sink");
    assert.match(code("lib/agent/inbound-served-engine.ts"), /export async function accountCallLanguageRule[\s\S]*?alert: NO_ENGINE_ALERT,/, "the preview's resolver passes the silent sink");
    console.log("ok: the call alerts a fallback; the preview passes the silent sink");
  }
  // 6. Source guards: both readers run the shared resolver; the preview no longer builds its own inbound rule.
  {
    const inbound = code("lib/agent/session-config/inbound.ts");
    assert.match(inbound, /await inboundServedVoice\(\{/, "call path: the shared served voice");
    assert.match(inbound, /const \{ servedEngine, rule: callLanguageRule \} = inboundServedEngine\(voiceConfig, \{/, "call path: the shared engine + rule");
    assert.match(inbound, /rule: callLanguageRule,/, "call path: the instructions take the shared rule");
    assert.match(inbound, /\.\.\.servedEngine,/, "call path: the payload's engine IS the rule's");
    assert.doesNotMatch(inbound, /servedLanguageRule\(/, "call path: no second rule build");
    const load = code("lib/agent/session-instructions-load.ts");
    const inboundLoad = load.slice(load.indexOf("export async function loadInboundInstructionsInput"), load.indexOf("export async function loadOutboundTestInstructionsInput"));
    assert.match(inboundLoad, /= await accountCallLanguageRule\(tenant\.user\.id, tenant\.config\);/, "preview: the shared resolver");
    assert.doesNotMatch(inboundLoad, /servedLanguageRule\(|realtimeProvider/, "preview: no rule on the stored engine");
    // Presence control of the sensor: main's preview line is caught.
    assert.match("engine: live ? GPT_LIVE : effectiveRealtimeProvider(tenant.config.realtimeProvider),", /realtimeProvider/);
    console.log("ok: 6. source guards: call path and preview run lib/agent/inbound-served-engine.ts");
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
