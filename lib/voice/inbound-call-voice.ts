// The voice an INBOUND call is served (phone / web / call_me / connector
// numbers), and so the ENGINE it runs on. PURE (server-side: imports the voice
// catalogue, which names engine voices: never tenant code).
//
// ONE pipeline, two readers:
//   - the call path, lib/agent/session-config/inbound.ts, runs the steps
//     one by one around its I/O (decideEngineSafely, guardCallLanguageSafely,
//     each with its own fail-open and alert);
//   - the voice PICKER (lib/voice/choice-load.ts, lib/connectors/voice-choice.ts)
//     runs the composition inboundCallVoice, so the choice lists and plays
//     the voices of the engine the calls REALLY run on, the engine override
//     and the ENGINE × LANGUAGE fallback (#486) included.
// Both use these same functions (a source guard and a behavioural
// equivalence test hold them together: scripts/tests/voice-picker-fallback*.test.ts).
//
// Steps, in the call's order:
//   1. inboundTodayVoice: a connector's own voice when it has one (on the
//      account's engine, #483's read-time mapping), else the account's;
//   2. inboundDecidedVoice: the admin engine override when it applies (E2);
//   3. languageGuardedVoice (lib/engine-language-voice.ts): the resolved
//      engine does not speak the call's language (inboundCallLanguage: a
//      connector agent's stored language, else the account's) → the first engine of
//      the fixed order that does, the voice following it via
//      inboundFallbackRemap (receptionist: the equivalence table; connector:
//      #483's mapping onto the FALLBACK engine);
//   4. (inside step 3's languageGuardedVoice, path "inbound": servedOn) the
//      model by the SERVED engine: on OpenAI, the default model → the
//      supplier's latest offered one; Gemini / Grok or an explicit model →
//      untouched (lib/openai-latest-model.ts).

import type { EngineForCall } from "@/lib/engine-override";
import type { EngineLanguages } from "@/lib/engine-languages";
import { languageGuardedVoice, type GuardedVoice } from "@/lib/engine-language-voice";
import { servedConnectorVoice } from "@/lib/connectors/route";
import { openaiModelOrNull } from "@/lib/gpt-live";
import { agentChoiceDecision } from "@/lib/voice/agent-choice-precedence";
import { effectiveRealtimeProvider } from "@/lib/realtime-provider";
import type { InboundVoiceColumns } from "@/lib/voice/adapters";
import { voiceEngineOf } from "@/lib/voice/choice";
import type { Voice } from "@/lib/voice/contract";
import { connectorVoiceOnFallback, receptionistVoiceOnFallback, type LanguageFallbackTarget } from "@/lib/voice/language-fallback-voice";
import { effectiveCallLanguage } from "@/lib/voice/engine";
import { voiceOnEngine } from "@/lib/voice/override-voice";
import type { VoiceV2 } from "@/lib/voice/read";
import { receptionistServedVoice } from "@/lib/voice/reception-stored-voice";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import { LEGACY_DEFAULT_OPENAI_MODEL, servedOpenaiModel } from "@/lib/openai-latest-model";

/**
 * The account's columns an inbound call's voice is built from, and its stored
 * voice (agent_configs.voice_config, read only with RECEPTION_STORED_VOICE=on:
 * lib/voice/reception-stored-voice.ts).
 */
export type InboundCallConfig = InboundVoiceColumns & { primaryLanguage: string | null; userId?: string; voiceConfig?: unknown };

/**
 * Today's model value of the account (the column, else the column default):
 * what the voice is built with before the served engine is known (steps 1-3).
 * A call served on Gemini / Grok keeps it (today's bytes); step 4 resolves it
 * on OpenAI.
 */
export function inboundTodayModel(config: Pick<InboundCallConfig, "model">): string {
  // A GPT-Live id in the column (an admin's free text) is never an OpenAI model: the column default.
  return openaiModelOrNull(config.model) || LEGACY_DEFAULT_OPENAI_MODEL;
}

/**
 * The OpenAI model an inbound call is served ON OpenAI: the account's
 * explicit model, else (empty / the column default) the supplier's latest
 * offered model (lib/openai-latest-model.ts; fail-open to today's model).
 * The language fallback's first OpenAI candidate.
 */
export function inboundOpenaiModel(config: Pick<InboundCallConfig, "model">): string {
  return servedOpenaiModel(openaiModelOrNull(config.model));
}

/**
 * The call's language for the engine × language guard and the picker: the
 * connector agent's stored preferred language when it wins
 * (lib/voice/engine.ts effectiveCallLanguage, the call's ONE language), else
 * the account's ("fr" when unset), exactly as before. `agentVoice` = the
 * routed connector's stored voice read as v2 (null / absent = none).
 */
export function inboundCallLanguage(config: Pick<InboundCallConfig, "primaryLanguage">, agentVoice?: VoiceV2 | null): string {
  const call = effectiveCallLanguage(agentVoice, config.primaryLanguage);
  return call.fromAgent ? call.language : config.primaryLanguage || "fr";
}

/**
 * Step 1: today's voice. `connectorVoice` = the routed connector's STORED voice
 * (null = none / not a connector). The account's voice: its legacy columns,
 * or (M5, RECEPTION_STORED_VOICE=on only) its stored voice, fail-open to the
 * columns (lib/voice/reception-stored-voice.ts). Never passed to the engine
 * precedence: the receptionist's engine decision is unchanged.
 */
export function inboundTodayVoice(config: InboundCallConfig, connectorVoice: Voice | null): Voice {
  return connectorVoice
    ? servedConnectorVoice(connectorVoice, inboundTodayModel(config), effectiveRealtimeProvider(config.realtimeProvider))
    : receptionistServedVoice(config, inboundTodayModel(config));
}

/** Step 2: the engine override, when it applies (otherwise today's voice untouched). */
export function inboundDecidedVoice(today: Voice, decision: Pick<EngineForCall, "apply" | "engine" | "servedModel">): Voice {
  return decision.apply ? voiceOnEngine(today, decision) : today;
}

/** Step 3's voice on the fallback engine. */
export function inboundFallbackRemap(config: InboundCallConfig, connectorVoice: Voice | null, decided: Voice): (fb: LanguageFallbackTarget) => Voice {
  return (fb) => (connectorVoice ? connectorVoiceOnFallback(connectorVoice, fb, inboundTodayModel(config)) : receptionistVoiceOnFallback(decided, fb));
}

export type InboundCallVoiceInput = {
  config: InboundCallConfig;
  /** The routed connector's stored voice; null = the account's voice. */
  connectorVoice: Voice | null;
  /** The same stored voice read as v2 (its preferred language is the call's); absent = none. */
  connectorVoiceV2?: VoiceV2 | null;
  /** The engine override decision (decideInboundEngine). */
  decision: Pick<EngineForCall, "apply" | "engine" | "servedModel">;
  /** The engine × language table (getEngineLanguages). */
  languages: EngineLanguages;
};

/** The composition: the voice the call is served (steps 1-4), and the language guard's verdict. */
export function inboundCallVoice(input: InboundCallVoiceInput): GuardedVoice {
  // M3 decision 5 (VOX_ENGINE_CHOICE on): an agent's explicit engine beats the product override (the call path's own function).
  const decision = input.config.userId ? agentChoiceDecision(input.decision, input.connectorVoice, input.config.userId) : input.decision;
  const decided = inboundDecidedVoice(inboundTodayVoice(input.config, input.connectorVoice), decision);
  return languageGuardedVoice({
    path: "inbound",
    voice: decided,
    language: inboundCallLanguage(input.config, input.connectorVoice ? input.connectorVoiceV2 : null),
    openaiModel: inboundOpenaiModel(input.config),
    languages: input.languages,
    remap: inboundFallbackRemap(input.config, input.connectorVoice, decided),
  });
}

/** THE answer for the picker: the engine this account's / connector's calls run on. */
export function inboundCallEngine(input: InboundCallVoiceInput): RealtimeProvider {
  return voiceEngineOf(inboundCallVoice(input).voice);
}
