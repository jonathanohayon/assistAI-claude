// The voice PICKER is built on the engine the calls really run on, the
// engine override and the ENGINE × LANGUAGE fallback (#486) included. PURE
// part (the behavioural end-to-end equivalence, through the real payload and
// the real routes, is scripts/tests/voice-picker-fallback-db.test.ts):
//   1. the engine table: OpenAI / Gemini / Grok accounts × fr / en / he ×
//      receptionist / connector "auto" / connector pinned, with the default
//      language table: the engine inboundCallEngine gives = the rule (the
//      account's / pinned engine when it speaks the language, else OpenAI);
//   2. the receptionist's choice: on the account's engine → today's choice
//      exactly; on a fallback → the served voice on the served engine;
//   3. pick-then-call (receptionist, through the real write glue): pick
//      option k on a Grok / Gemini + Hebrew account → the stored voice keeps
//      the account's engine; the call (on OpenAI) speaks option k; the
//      choice's `current` reads option k;
//   4. fail-open: the decision throwing → null (today's choice), one alert
//      keyed per account, state-based (two reads, one alert); the alert throwing is swallowed;
//   5. source guards: the call path and the picker run the SAME steps;
//   6. the AGENT's language (a connector's stored v2 language.preferred) is
//      the call's: an agent preferring L gets exactly what an ACCOUNT on L
//      gets (every engine × L, auto / pinned, override); es / ar / ru, or no
//      preferred → the account's language, as before.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_ENGINE_LANGUAGES, engineSpeaks } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "../../lib/realtime-provider";
import { catalogueIdFor, catalogueVoice, engineVoices } from "../../lib/voice/catalogue";
import { tenantVoiceChoice, voiceEngineOf } from "../../lib/voice/choice";
import { resetVoiceChoiceOkMemo, type VoiceChoiceFailState } from "../../lib/voice/choice-engine-alert";
import { callVoiceForChoice, choiceEngineDeps, voiceChoiceAlertsSettled, receptionistChoiceVoice, voiceChoiceEngineFailedAlertKey, type ChoiceAccountRow } from "../../lib/voice/choice-load";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { inboundCallEngine, inboundCallVoice } from "../../lib/voice/inbound-call-voice";
import { inboundVoiceConfigUpdates } from "../../lib/voice/route-writes";
import { currentInboundVoice } from "../../lib/voice/store";
import { CALL_LANGUAGES, parseVoiceV2, voiceV1ToV2 } from "tamara-voice";

const ROOT = new URL("../../", import.meta.url).pathname;
const code = (f: string) => readFileSync(join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const ENGINES: RealtimeProvider[] = ["openai", "gemini", "xai"];
const LANGS = ["fr", "en", "he"] as const;
const NO_OVERRIDE: EngineForCall = { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" };
const allowAll = () => engineVoices("openai").map((v) => v.name);

function account(engine: RealtimeProvider, lang: string, voice = "marin"): ChoiceAccountRow {
  return {
    userId: "00000000-0000-4000-8000-00000000f001",
    voice,
    model: "gpt-realtime-2",
    speed: 1,
    realtimeProvider: engine === "openai" ? null : engine,
    voiceProfile: null,
    noiseReductionLevel: null,
    primaryLanguage: lang,
    voiceConfig: null,
  };
}
const speaks = (e: RealtimeProvider, lang: string) => engineSpeaks(e, REALTIME_PROVIDER_MODEL[e], lang, DEFAULT_ENGINE_LANGUAGES);
const pinnedFor = (e: RealtimeProvider): RealtimeProvider => (e === "xai" ? "gemini" : "xai");

async function main() {
  // ── 1. The engine table ────────────────────────────────────────────────
  const rows: string[] = [];
  for (const e of ENGINES) {
    for (const lang of LANGS) {
      const states: Array<[string, Voice | null, RealtimeProvider]> = [
        ["receptionist", null, e],
        ["connector auto", { ...DEFAULT_VOICE, voiceId: "sage" }, e],
        ["connector pinned", { ...DEFAULT_VOICE, engine: pinnedFor(e), voiceId: "ash" }, pinnedFor(e)],
      ];
      for (const [state, connectorVoice, runsOn] of states) {
        const want = speaks(runsOn, lang) ? runsOn : "openai";
        const got = inboundCallEngine({ config: account(e, lang), connectorVoice, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES });
        assert.equal(got, want, `${e} ${lang} ${state}`);
        rows.push(`${e}/${lang}/${state}→${got}`);
      }
    }
  }
  assert.equal(rows.length, 27);
  // An applied engine override is followed (then the language guard runs on it).
  const forced: EngineForCall = { apply: true, engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini, servedModel: "gpt-realtime-2", source: "product" };
  assert.equal(inboundCallEngine({ config: account("openai", "fr"), connectorVoice: null, decision: forced, languages: DEFAULT_ENGINE_LANGUAGES }), "gemini");
  assert.equal(inboundCallEngine({ config: account("openai", "he"), connectorVoice: null, decision: forced, languages: DEFAULT_ENGINE_LANGUAGES }), "openai");
  console.log(`ok: 1. engine table, 27 states + the override: ${rows.join(" ")}`);

  // ── 2. The receptionist's choice voice ─────────────────────────────────
  {
    const row = account("xai", "fr");
    const stored = currentInboundVoice(row.voiceConfig, row);
    const served = inboundCallVoice({ config: row, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
    assert.deepEqual(receptionistChoiceVoice(stored, "xai", served), { voice: stored, engine: "xai" }, "speaks: today's choice, the stored voice");
    assert.deepEqual(receptionistChoiceVoice(stored, "xai", null), { voice: stored, engine: "xai" }, "decision failed: today's choice");
    const he = account("xai", "he");
    const heServed = inboundCallVoice({ config: he, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
    const r = receptionistChoiceVoice(currentInboundVoice(he.voiceConfig, he), "xai", heServed);
    assert.equal(r.engine, "openai", "Grok + Hebrew: the choice is on OpenAI");
    assert.equal(r.voice, heServed);
    const choice = tenantVoiceChoice(r.voice, r.engine);
    for (const o of choice.options) assert.equal(catalogueVoice(o.id)?.engine, "openai", `option ${o.id} is an OpenAI voice`);
    assert.equal(choice.current, catalogueIdFor("openai", heServed.voiceId), "current = the voice the call speaks");
  }
  console.log("ok: 2. receptionist: speaks → today's choice; fallback → the served voice on the served engine");

  // ── 3. Pick-then-call (receptionist, the real write glue) ──────────────
  let roundTrips = 0;
  for (const e of ["xai", "gemini"] as RealtimeProvider[]) {
    for (const k of engineVoices("openai").filter((v) => v.available)) {
      const row = account(e, "he", "cedar");
      const w = inboundVoiceConfigUpdates({ voiceConfig: { voiceId: k.id } }, { ...row, model: "gpt-realtime-2" }, false, allowAll);
      assert.ok(w && "updates" in w, `${e}: pick ${k.id} accepted`);
      const stored = w.voice;
      assert.equal(stored.engine, e, `${e}: the stored voice keeps the account's engine (never the fallback's)`);
      const after = { ...row, ...(w.updates as Partial<ChoiceAccountRow>) } as ChoiceAccountRow;
      assert.equal(after.realtimeProvider, e, `${e}: the account's engine column unchanged`);
      const served = inboundCallVoice({ config: after, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
      assert.equal(voiceEngineOf(served), "openai", `${e} + he: the call runs on OpenAI`);
      assert.equal(served.voiceId, k.name, `${e} + he: pick ${k.id} → the call speaks ${k.name}`);
      const c = receptionistChoiceVoice(currentInboundVoice(after.voiceConfig, after), e, served);
      assert.equal(tenantVoiceChoice(c.voice, c.engine).current, k.id, `${e} + he: current reads ${k.id}`);
      roundTrips++;
    }
  }
  console.log(`ok: 3. pick-then-call on Grok / Gemini + Hebrew: ${roundTrips} picks, each spoken on OpenAI and read back as current`);

  // ── 4. Fail-open ───────────────────────────────────────────────────────
  {
    const saved = { ...choiceEngineDeps };
    const alerts: Array<{ key: string; dedupMs: number }> = [];
    try {
      choiceEngineDeps.decide = async () => {
        throw new TypeError("mock decision failure");
      };
      choiceEngineDeps.languages = async () => DEFAULT_ENGINE_LANGUAGES;
      choiceEngineDeps.alert = async (a) => {
        alerts.push({ key: a.key, dedupMs: a.dedupMs });
        return true;
      };
      const states = new Map<string, VoiceChoiceFailState>();
      choiceEngineDeps.state = {
        read: async (u) => states.get(u) ?? null,
        write: async (u, st) => void states.set(u, st),
        clear: async (u) => void states.delete(u),
      };
      resetVoiceChoiceOkMemo();
      const row = account("xai", "he");
      assert.equal(await callVoiceForChoice(row, null), null, "decision throws → null (today's choice)");
      await voiceChoiceAlertsSettled();
      assert.equal(await callVoiceForChoice(row, null), null, "still throwing → null");
      await voiceChoiceAlertsSettled();
      assert.deepEqual(alerts, [{ key: voiceChoiceEngineFailedAlertKey(row.userId), dedupMs: 60 * 60 * 1000 }], "two failing reads → ONE alert (state-based, per account)");
      choiceEngineDeps.alert = async () => {
        throw new Error("mock alert failure");
      };
      assert.equal(await callVoiceForChoice(row, null), null, "the alert throwing is swallowed");
      await voiceChoiceAlertsSettled();
      choiceEngineDeps.decide = async () => ({ decision: NO_OVERRIDE });
      choiceEngineDeps.languages = async () => {
        throw new Error("mock table failure");
      };
      assert.equal(await callVoiceForChoice(row, null), null, "the table read throwing → null too");
      choiceEngineDeps.languages = async () => DEFAULT_ENGINE_LANGUAGES;
      assert.equal(voiceEngineOf((await callVoiceForChoice(row, null))!), "openai", "working deps → the served engine");
    } finally {
      Object.assign(choiceEngineDeps, saved);
    }
  }
  console.log("ok: 4. fail-open: null + one per-account alert (state-based); alert failure swallowed");

  // ── 5. Source guards ───────────────────────────────────────────────────
  {
    const inbound = code("lib/agent/session-config/inbound.ts");
    // The call path's steps run in ONE resolver shared with the prompt preview (lib/agent/inbound-served-engine.ts):
    // inbound.ts hands it its row, voices and language source; the steps are read there.
    const shared = code("lib/agent/inbound-served-engine.ts");
    assert.match(inbound, /await inboundServedVoice\(\{\s+userId: tenant\.user\.id,\s+config: tenant\.config,\s+voiceRow,\s+connectorVoice,\s+agentVoiceV2,/);
    assert.match(shared, /const todayVoice = inboundTodayVoice\(i\.voiceRow, i\.connectorVoice\);/);
    // #765: voiceRow = a reception draft test's row, else tenant.config (today's row).
    assert.match(inbound, /const voiceRow = receptionDraftRow \?\? tenant\.config;/);
    // M3 decision 5 (VOX_ENGINE_CHOICE on only): the agent's explicit engine beats the override, through
    // ONE function shared with the picker's composition (lib/voice/agent-choice-precedence.ts).
    assert.match(shared, /const decidedVoice = inboundDecidedVoice\(todayVoice, agentChoiceDecision\(engineDecision, i\.connectorVoice, i\.userId\)\);/);
    assert.match(code("lib/voice/inbound-call-voice.ts"), /agentChoiceDecision\(input\.decision, input\.connectorVoice, input\.config\.userId\)/);
    assert.match(shared, /remap: inboundFallbackRemap\(i\.voiceRow, i\.connectorVoice, decidedVoice\),/);
    assert.match(shared, /language: inboundCallLanguage\(i\.config, i\.agentVoiceV2\),\s+openaiModel: inboundOpenaiModel\(i\.config\),/);
    // The agent's stored v2 (its language is the call's); a microphone test's edited v2 in its place (#598).
    assert.match(inbound, /const savedAgentVoiceV2 = route\.kind === "connector" && route\.serving\.voice \? \(route\.serving\.voiceV2 \?\? null\) : null;/);
    assert.match(inbound, /const agentVoiceV2 = testVoice \? testVoice\.v2 : savedAgentVoiceV2;/);
    assert.match(inbound, /const \{ callLanguage, callSpoken \} = inboundCallLanguages\(config, agentVoiceV2\);/);
    assert.match(shared, /const callLanguage = effectiveCallLanguage\(agentVoiceV2, config\.primaryLanguage\);/);
    for (const [f, c] of [["inbound.ts", inbound], ["inbound-served-engine.ts", shared]]) {
      assert.doesNotMatch(c, /voiceOnEngine\(|VoiceOnFallback\(|servedConnectorVoice\(|servedInboundVoice\(/, `${f}: no inline copy of a step`);
    }
    const guardLoad = code("lib/engine-language-guard-load.ts");
    assert.match(guardLoad, /languageGuardedVoice\(\{ \.\.\.input, languages \}\)/, "the call's guard runs the shared pure core");
    assert.doesNotMatch(guardLoad, /languageGuard\(/, "no second copy of the decision");
    const steps = code("lib/voice/inbound-call-voice.ts");
    assert.match(steps, /inboundDecidedVoice\(inboundTodayVoice\(input\.config, input\.connectorVoice\), decision\)/); // decision = agentChoiceDecision(input.decision, …) (M3)
    assert.match(steps, /remap: inboundFallbackRemap\(input\.config, input\.connectorVoice, decided\)/);
    assert.match(steps, /return languageGuardedVoice\(\{/);
    assert.match(steps, /language: inboundCallLanguage\(input\.config, input\.connectorVoice \? input\.connectorVoiceV2 : null\),/);
    const load = code("lib/voice/choice-load.ts");
    assert.match(load, /inboundCallVoice\(\{ config: row, connectorVoice, connectorVoiceV2, decision, languages \}\)/);
    assert.match(load, /decideInboundEngine\(userId, config, NO_ENGINE_ALERT, on && inboundReadsOn\(on\)\)/, "the picker decides like the calls, silently");
    assert.match(load, /const served = await callVoiceForChoice\(row, null\);/);
    const vc = code("lib/connectors/voice-choice.ts");
    assert.match(vc, /\(await callVoiceForChoice\(cfg, own, agentV2, undefined, tx\)\) \?\? connectorVoiceForCall\(own, effectiveRealtimeProvider\(cfg\.realtimeProvider\)\)/);
    assert.match(vc, /voiceChoiceOn\(served, voiceEngineOf\(served\), inboundCallLanguage\(cfg, agentV2\), isAdmin\)/);
    // Every voice-choice builder goes through choice-load (no direct tenantVoiceChoice elsewhere).
    for (const f of ["app/api/dashboard/config/route.ts", "app/api/admin/configs/[userId]/route.ts", "lib/admin/tenant-config-deps.ts", "app/[locale]/dashboard/config/config-page.tsx", "app/admin/users/[userId]/admin-config-page.tsx"]) {
      const c = code(f);
      assert.match(c, /voiceChoiceFor\(/, `${f}: through voiceChoiceFor`);
      assert.doesNotMatch(c, /voiceChoiceOn\(|tenantVoiceChoice\(/, `${f}: never on an engine of its own`);
    }
  }
  console.log("ok: 5. source guards (the handler, the guard and the picker run the same steps)");
  // ── 6. The agent's language is the call's ──────────────────────────────
  {
    const v2Of = (v: Voice, preferred?: string) => {
      const r = parseVoiceV2(preferred ? { ...voiceV1ToV2(v), language: { preferred } } : voiceV1ToV2(v));
      assert.ok(r.ok, r.ok ? "" : r.error);
      return r.value;
    };
    let n = 0;
    for (const e of ENGINES)
      for (const accountLang of [...LANGS, null])
        for (const preferred of [...CALL_LANGUAGES, undefined])
          for (const decision of [NO_OVERRIDE, forced]) {
            const states: Array<[string, Voice]> = [
              ["connector auto", { ...DEFAULT_VOICE, voiceId: "sage" }],
              ["connector pinned", { ...DEFAULT_VOICE, engine: pinnedFor(e), voiceId: "ash" }],
            ];
            for (const [state, connectorVoice] of states) {
              const effective = preferred && (LANGS as readonly string[]).includes(preferred) ? preferred : (accountLang ?? "fr");
              const label = `${e} account ${accountLang} × agent ${preferred} × ${state} × override ${decision.apply}`;
              const agent = inboundCallVoice({ config: account(e, accountLang as string), connectorVoice, connectorVoiceV2: v2Of(connectorVoice, preferred), decision, languages: DEFAULT_ENGINE_LANGUAGES });
              // The twin: an ACCOUNT on the effective language, the same voice, no agent language.
              const twin = inboundCallVoice({ config: account(e, effective), connectorVoice, connectorVoiceV2: v2Of(connectorVoice), decision, languages: DEFAULT_ENGINE_LANGUAGES });
              assert.equal(JSON.stringify(agent), JSON.stringify(twin), `${label}: = an account on ${effective}`);
              if (!preferred || !(LANGS as readonly string[]).includes(preferred)) {
                // No agent language: exactly the call without the v2 reading (today's).
                const today = inboundCallVoice({ config: account(e, accountLang as string), connectorVoice, decision, languages: DEFAULT_ENGINE_LANGUAGES });
                assert.equal(JSON.stringify(agent), JSON.stringify(today), `${label}: today's`);
              }
              n++;
            }
          }
    // The receptionist ignores a v2 passed without a connector voice.
    const he = v2Of(DEFAULT_VOICE, "he");
    assert.equal(
      JSON.stringify(inboundCallVoice({ config: account("xai", "fr"), connectorVoice: null, connectorVoiceV2: he, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES })),
      JSON.stringify(inboundCallVoice({ config: account("xai", "fr"), connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES })),
      "receptionist: the account's language",
    );
    assert.equal(n, 3 * 4 * 7 * 2 * 2);
    console.log(`ok: 6. ${n} agent-language states: the guard follows the agent's language exactly as an account on it`);
  }

  console.log("ALL VOICE-PICKER-FALLBACK TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
