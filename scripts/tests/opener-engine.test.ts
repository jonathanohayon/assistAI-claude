// The pre-rendered opener (OpenAI audio) is playable ONLY on an OpenAI-served
// call, decided by the call path's own pipeline (lib/opener-engine.ts →
// inboundCallEngine). PURE part: the reads are stubbed through openerDeps
// (the real route + warm + payload equivalence run against a throwaway
// Postgres in scripts/tests/opener-engine-db.test.ts).
//   1. the probe first: an OpenAI account → "openai", playable;
//   2. a Grok account / a Gemini account → not playable;
//   3. a Grok account in Hebrew (Grok speaks no Hebrew) → the call falls back
//      to OpenAI → playable;
//   4. a product override to Grok on an OpenAI account (the REAL
//      decideInboundEngine, its catalogue / entitlement reads stubbed) → not
//      playable; the same override in Hebrew → ignored → playable;
//   5. a dialed number routed to a connector pinned to Grok → not playable;
//      the same account with no number (the warm) → playable;
//  5b. OpenAI-served is not enough: the SERVED voice must be the opener's
//      (the agent_configs.voice column): a connector's own OpenAI voice → no;
//   6. fail-closed: the decision, the languages read or the route throwing →
//      null, not playable; a decision failure raises callVoiceForChoice's
//      existing per-account alert, the route read none;
//   7. the alert's wording per reader: the picker's (the default) is today's
//      byte for byte; the opener's names the opener; both share ONE key and
//      one state-based announcement (no alert per read).
// Mock data only; no network, no render.

import assert from "node:assert/strict";

import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import { decideInboundEngine, NO_ENGINE_ALERT } from "../../lib/engine-override-load";
import { noEngineOverrides, type EngineForCall } from "../../lib/engine-override";
import { openerDeps, openerPlayable, openerServedEngine, playsRecordedGreeting, type OpenerAccountConfig } from "../../lib/opener-engine";
import { callVoiceForChoice, choiceEngineDeps, voiceChoiceAlertsSettled, voiceChoiceEngineFailedAlertKey } from "../../lib/voice/choice-load";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import { resetVoiceChoiceOkMemo, type VoiceChoiceFailState, type VoiceChoiceStateStore } from "../../lib/voice/choice-engine-alert";

/** A fresh in-memory alert state store (the DB store is never reached here). */
function memStore(): VoiceChoiceStateStore {
  const m = new Map<string, VoiceChoiceFailState>();
  return {
    read: async (u) => m.get(u) ?? null,
    write: async (u, st) => void m.set(u, st),
    clear: async (u) => void m.delete(u),
  };
}

globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const NO_OVERRIDE: EngineForCall = { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" };
const saved = { ...openerDeps };
const savedChoice = { ...choiceEngineDeps };
let decideCalls = 0;
const alerts: string[] = [];
function reset() {
  Object.assign(openerDeps, saved);
  Object.assign(choiceEngineDeps, savedChoice);
  decideCalls = 0;
  alerts.length = 0;
  choiceEngineDeps.decide = async () => {
    decideCalls++;
    return { decision: NO_OVERRIDE };
  };
  choiceEngineDeps.languages = async () => structuredClone(DEFAULT_ENGINE_LANGUAGES);
  choiceEngineDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  choiceEngineDeps.state = memStore();
  resetVoiceChoiceOkMemo();
  openerDeps.route = async () => ({ kind: "legacy" });
  openerDeps.render = async () => {
    throw new Error("test: no render in the pure part");
  };
}

function account(engine: RealtimeProvider, lang: string): OpenerAccountConfig {
  return {
    userId: "00000000-0000-4000-8000-00000000e001",
    voice: "marin",
    model: "gpt-realtime-2",
    speed: 1,
    realtimeProvider: engine === "openai" ? null : engine,
    voiceProfile: null,
    noiseReductionLevel: null,
    primaryLanguage: lang,
    toolsConfig: null,
    voiceConfig: null,
  };
}
const call = (config: OpenerAccountConfig, phone: string | null = "+15550001001") => ({ config, accountIsAdmin: false, phone });

async function main() {
  // ── 1. The probe: an OpenAI account is OpenAI-served ───────────────────
  reset();
  assert.equal(await openerServedEngine(call(account("openai", "fr"))), "openai");
  assert.equal(await openerPlayable(call(account("openai", "fr"))), true);
  assert.equal(decideCalls, 2, "the decision is read on every request");
  console.log("ok: 1. probe: an OpenAI account → openai, playable");

  // ── 2. Grok / Gemini accounts ──────────────────────────────────────────
  reset();
  assert.equal(await openerServedEngine(call(account("xai", "fr"))), "xai");
  assert.equal(await openerPlayable(call(account("xai", "fr"))), false);
  assert.equal(await openerServedEngine(call(account("gemini", "en"))), "gemini");
  assert.equal(await openerPlayable(call(account("gemini", "en"))), false);
  console.log("ok: 2. Grok (fr) → xai, Gemini (en) → gemini: not playable");

  // ── 3. Grok in Hebrew → the language guard serves OpenAI ───────────────
  reset();
  assert.equal(await openerServedEngine(call(account("xai", "he"))), "openai");
  assert.equal(await openerPlayable(call(account("xai", "he"))), true);
  console.log("ok: 3. Grok + Hebrew → OpenAI-served (the language fallback): playable");

  // ── 4. A product override to Grok (the real decision) ─────────────────
  reset();
  const overrides = { ...noEngineOverrides(), reception_multi: { engine: "xai" as const, model: null } };
  choiceEngineDeps.decide = (userId, config) =>
    decideInboundEngine(userId, config, NO_ENGINE_ALERT, {
      overrides: async () => overrides,
      entitled: async () => ["reception_multi"],
      languages: async () => structuredClone(DEFAULT_ENGINE_LANGUAGES),
    });
  assert.equal(await openerServedEngine(call(account("openai", "fr"))), "xai");
  assert.equal(await openerPlayable(call(account("openai", "fr"))), false);
  assert.equal(await openerPlayable(call(account("openai", "he"))), true, "Hebrew: the override is ignored, OpenAI serves");
  overrides.reception_multi = null as never;
  assert.equal(await openerPlayable(call(account("openai", "fr"))), true, "the override removed: playable again");
  console.log("ok: 4. product override to Grok on an OpenAI account → not playable (fr); ignored in Hebrew → playable");

  // ── 4b. The settings' answer: does this account's own call play the recording? ──
  reset();
  const plays = (engine: string | null, lang: string) =>
    playsRecordedGreeting({ ...account("openai", lang), realtimeProvider: engine, primaryLanguage: lang, personaConfig: null });
  const switchWas = process.env.GPT_LIVE_SERVED;
  for (const [sw, engine, lang, expected] of [
    ["on", null, "fr", true],
    ["on", "xai", "fr", false],
    ["on", "gemini", "en", false],
    ["on", "xai", "he", true], // the language fallback serves OpenAI
    ["on", "openai_live", "fr", false], // the worker greets live
    ["on", "openai_live", "en", false],
    ["on", "openai_live", "he", true], // GPT-Live speaks no Hebrew: OpenAI
    ["off", "openai_live", "fr", true], // never served while the switch is off
  ] as const) {
    process.env.GPT_LIVE_SERVED = sw;
    assert.equal(await plays(engine, lang), expected, `${sw} ${engine} ${lang}`);
  }
  if (switchWas === undefined) delete process.env.GPT_LIVE_SERVED;
  else process.env.GPT_LIVE_SERVED = switchWas;
  choiceEngineDeps.decide = async () => {
    throw new Error("mock: decision down");
  };
  assert.equal(await plays(null, "fr"), false, "not decided = no");
  await voiceChoiceAlertsSettled();
  console.log("ok: 4b. the settings' answer: the call path's decision, no on GPT-Live, no in doubt");

  // ── 5. A connector pinned to Grok on the dialed number ────────────────
  reset();
  const routeArgs: unknown[] = [];
  openerDeps.route = async (args) => {
    routeArgs.push(args);
    return { kind: "connector", connectorId: "00000000-0000-4000-8000-00000000c001", serving: { clientAgent: null as never, voice: { ...DEFAULT_VOICE, engine: "xai", voiceId: "ash" } } };
  };
  assert.equal(await openerServedEngine(call(account("openai", "fr"))), "xai");
  assert.equal(await openerPlayable(call(account("openai", "fr"))), false);
  assert.equal(routeArgs.length, 2);
  assert.deepEqual(routeArgs[0], { accountId: account("openai", "fr").userId, phone: "+15550001001", switchOn: false, toolsConfig: null });
  // The warm (no dialed number) decides for the receptionist: no route read.
  assert.equal(await openerPlayable(call(account("openai", "fr"), null)), true);
  assert.equal(routeArgs.length, 2, "no number → no route read");
  console.log("ok: 5. dialed number → a connector pinned to Grok: not playable; the receptionist (no number) → playable");

  // ── 5b. The served voice must be the opener's voice (VP rule) ─────────
  reset();
  const ownVoice = (voiceId: string) => async () => ({
    kind: "connector" as const,
    connectorId: "00000000-0000-4000-8000-00000000c002",
    serving: { clientAgent: null as never, voice: { ...DEFAULT_VOICE, voiceId } },
  });
  openerDeps.route = ownVoice("sage");
  assert.equal(await openerServedEngine(call(account("openai", "fr"))), "openai", "the connector's own voice is served on OpenAI");
  assert.equal(await openerPlayable(call(account("openai", "fr"))), false, "a connector's OWN OpenAI voice ≠ the opener's (marin): no opener");
  openerDeps.route = ownVoice("marin");
  assert.equal(await openerPlayable(call(account("openai", "fr"))), true, "the connector's voice IS the opener's: playable");
  openerDeps.route = async () => ({ kind: "legacy" });
  assert.equal(await openerPlayable(call({ ...account("openai", "fr"), voice: "cedar" })), true, "the column is the served receptionist voice: playable");
  console.log("ok: 5b. served voice: a connector's own OpenAI voice (sage ≠ marin) → not playable; the same voice → playable");

  // ── 6. Fail-closed ─────────────────────────────────────────────────────
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (...a: unknown[]) => void warned.push(a.join(" "));
  try {
    for (const which of ["decide", "languages", "route"] as const) {
      reset();
      const secret = "+15559990000 secret-detail";
      if (which === "decide") choiceEngineDeps.decide = async () => { throw new Error(secret); };
      if (which === "languages") choiceEngineDeps.languages = async () => { throw new Error(secret); };
      if (which === "route") openerDeps.route = async () => { throw new Error(secret); };
      assert.equal(await openerServedEngine(call(account("openai", "fr"))), null, which);
      await voiceChoiceAlertsSettled();
      assert.equal(await openerPlayable(call(account("openai", "fr"))), false, which);
      await voiceChoiceAlertsSettled();
      const key = voiceChoiceEngineFailedAlertKey(account("openai", "fr").userId);
      // Two failing reads, ONE alert: the second finds the announced state (state-based, not per read).
      assert.deepEqual(alerts, which === "route" ? [] : [key], `${which}: alerts`);
    }
  } finally {
    console.warn = warn;
  }
  assert.ok(warned.length >= 6);
  for (const w of warned) assert.ok(!w.includes("secret-detail"), "the error message never reaches the log");
  assert.equal(warned.filter((w) => /^\[opener\] served engine decision failed \(Error\); no opener$/.test(w)).length, 2, "the route failure logs the class only");
  console.log("ok: 6. fail-closed: decision / languages / route throwing → null, not playable; decision failures raise the shared per-account alert once (state-based); logs carry the class only");

  // ── 7. The alert wording per reader, one shared key ───────────────────
  {
    reset();
    const sent: Array<Record<string, unknown>> = [];
    const logs: string[] = [];
    choiceEngineDeps.decide = async () => { throw new TypeError("mock"); };
    choiceEngineDeps.alert = async (a) => {
      sent.push({ ...a });
      return true;
    };
    const warn = console.warn;
    console.warn = (...a: unknown[]) => void logs.push(a.join(" "));
    const row = account("openai", "fr");
    try {
      await callVoiceForChoice(row, null);
      await voiceChoiceAlertsSettled();
      // A fresh state: the opener's « failed » is announced too (else the state holds it back).
      choiceEngineDeps.state = memStore();
      await callVoiceForChoice(row, null, null, "opener");
      await voiceChoiceAlertsSettled();
    } finally {
      console.warn = warn;
    }
    const key = voiceChoiceEngineFailedAlertKey(row.userId);
    // The picker's wording as on main (3718869), byte for byte.
    assert.deepEqual(sent[0], {
      key,
      subject: "Voice picker engine decision failed",
      body: `The engine decision of the voice picker threw (TypeError) for account ${row.userId}. Its picker shows the account's engine until this is fixed.`,
      dedupMs: 60 * 60 * 1000,
      severity: "warning",
    });
    assert.equal(logs[0], "[voice-choice] engine decision failed (TypeError); the choice shows the account's engine");
    assert.deepEqual(sent[1], {
      key,
      subject: "Opener engine decision failed",
      body: `The engine decision of the opener threw (TypeError) for account ${row.userId}. Its calls get no pre-rendered opener (the model greets) until this is fixed.`,
      dedupMs: 60 * 60 * 1000,
      severity: "warning",
    });
    assert.equal(logs[1], "[opener] engine decision failed (TypeError); no pre-rendered opener");
    // Through the helper: the opener's wording.
    sent.length = 0;
    choiceEngineDeps.state = memStore();
    console.warn = () => {};
    try {
      await openerPlayable(call(row));
      await voiceChoiceAlertsSettled();
    } finally {
      console.warn = warn;
    }
    assert.equal(sent.length, 1);
    assert.equal(sent[0].subject, "Opener engine decision failed");
    assert.equal(sent[0].key, key);
  }
  console.log("ok: 7. alert wording: picker = today's bytes (default), opener = its own; one shared key (state-based, 1 h ledger window)");

  Object.assign(openerDeps, saved);
  Object.assign(choiceEngineDeps, savedChoice);
  console.log("opener-engine: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
