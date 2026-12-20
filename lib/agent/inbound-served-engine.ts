// The SERVED engine of an inbound call and the prompt's language rule built
// from it — ONE resolver, two readers. SERVER-ONLY (the override and the
// engine × language table reads).
//   - the call path, lib/agent/session-config/inbound.ts (every inbound call:
//     phone / web / call_me / connector numbers);
//   - the prompt PREVIEW, lib/agent/session-instructions-load.ts through
//     accountCallLanguageRule (the account's own reception call), so the preview names the languages the
//     call REALLY serves: after the admin engine override, the language
//     guard's fallback and GPT-Live (a preview on the stored engine could
//     name other languages than the call).
//
// Steps, in the call's order (each one the call path's own function):
//   1. inboundServedVoice: today's voice → the engine override (decideEngineSafely,
//      fail-open) → an agent's explicit engine (agentChoiceDecision) → the
//      ENGINE × LANGUAGE guard (guardCallLanguageSafely, fail-open);
//   2. inboundServedEngine: the engine settings of that voice
//      (toEngineSettings), the call's language hint, GPT-Live, and the
//      language rule of the SERVED engine (servedLanguageRule).

import { servedLanguageRule } from "@/lib/agent/call-language-rule";
import { guardCallLanguageSafely, type CallLanguageGuardInput } from "@/lib/engine-language-guard-load";
import type { EngineLanguages } from "@/lib/engine-languages";
import { decideEngineSafely, decideInboundEngine, inboundToday, NO_ENGINE_ALERT, type DecideDeps, type EngineAlert } from "@/lib/engine-override-load";
import { gptLiveServeDecision, onGptLive, type GptLiveServeDecision } from "@/lib/gpt-live";
import { gptLiveServed } from "@/lib/gpt-live-switch";
import { callSpokenLanguages, effectiveSpokenLanguages } from "@/lib/persona/languages";
import { agentChoiceDecision } from "@/lib/voice/agent-choice-precedence";
import type { Voice } from "@/lib/voice/contract";
import { effectiveCallLanguage, toEngineSettings, withCallLanguageHint, type EngineContext } from "@/lib/voice/engine";
import {
  inboundCallLanguage,
  inboundDecidedVoice,
  inboundFallbackRemap,
  inboundOpenaiModel,
  inboundTodayModel,
  inboundTodayVoice,
  type InboundCallConfig,
} from "@/lib/voice/inbound-call-voice";
import type { VoiceV2 } from "@/lib/voice/read";
import type { ResolvedTenant } from "@/lib/tenant";

type AccountConfig = ResolvedTenant["config"];

/**
 * The ONE language of the call (a connector agent's stored preferred language
 * when it wins, else the account's, else "fr") and its spoken list.
 * `agentVoiceV2` null = the account's own call.
 */
export function inboundCallLanguages(config: Pick<AccountConfig, "primaryLanguage" | "personaConfig">, agentVoiceV2: VoiceV2 | null) {
  const callLanguage = effectiveCallLanguage(agentVoiceV2, config.primaryLanguage);
  const callSpoken = callSpokenLanguages(effectiveSpokenLanguages(config.personaConfig), config.primaryLanguage ?? "fr", callLanguage.language);
  return { callLanguage, callSpoken };
}

export type InboundServedVoiceInput = {
  userId: string;
  /** The account's row: the engine decision, the call's language, the OpenAI model. */
  config: AccountConfig;
  /** The row the voice is built from (a reception draft voice test, else `config`). */
  voiceRow: InboundCallConfig;
  /** The routed connector's voice (a microphone test's in its place); null = the account's. */
  connectorVoice: Voice | null;
  /** The same read as v2 (its preferred language is the call's); null = none. */
  agentVoiceV2: VoiceV2 | null;
  alert: EngineAlert;
  deps?: DecideDeps;
  /** The connector whose admin pin chose the engine (the alert names it), from the decided voice. */
  pinnedConnector?: (decided: Voice) => CallLanguageGuardInput["pinnedConnector"] | undefined;
};

/** Step 1: the voice the call is served, and the engine × language table the guard read (absent: guard failed). */
export async function inboundServedVoice(i: InboundServedVoiceInput): Promise<{ voice: Voice; languages?: EngineLanguages }> {
  const todayVoice = inboundTodayVoice(i.voiceRow, i.connectorVoice);
  // Fail-open: a throw inside the decision → apply false (today's bytes) + one alert.
  const { decision: engineDecision } = await decideEngineSafely(() => decideInboundEngine(i.userId, i.config, i.alert, i.deps), {
    path: "inbound",
    alert: i.alert,
    today: inboundToday(i.config),
  });
  // M3 decision 5 (VOX_ENGINE_CHOICE on only): the agent's EXPLICIT engine beats the
  // product override; switch unset, or no explicit choice → the decision as is. Fail-open inside.
  const decidedVoice = inboundDecidedVoice(todayVoice, agentChoiceDecision(engineDecision, i.connectorVoice, i.userId));
  const pinned = i.pinnedConnector?.(decidedVoice);
  const { voice, languages } = await guardCallLanguageSafely({
    path: "inbound",
    userId: i.userId,
    voice: decidedVoice,
    language: inboundCallLanguage(i.config, i.agentVoiceV2),
    openaiModel: inboundOpenaiModel(i.config),
    alert: i.alert,
    deps: i.deps,
    ...(pinned ? { pinnedConnector: pinned } : {}),
    remap: inboundFallbackRemap(i.voiceRow, i.connectorVoice, decidedVoice),
  });
  return { voice, languages };
}

export type InboundServedEngineInput = {
  config: Pick<AccountConfig, "model" | "realtimeProvider">;
  callLanguage: { language: string; fromAgent: boolean };
  callSpoken: readonly string[];
  /** "connector" = a connector's number; anything else is the account's own call. */
  route: "account" | "connector";
  micTest: boolean;
  /** A connector's stored v2 voice and its row (toEngineSettings); absent = the account's voice. */
  stored?: Pick<EngineContext, "stored" | "storedRow">;
  /** The engine × language table the guard read (absent → the defaults). */
  table?: EngineLanguages;
};

/** Step 2: the engine settings the call serves (GPT-Live included) and the prompt's language rule of that engine. */
export function inboundServedEngine(voice: Voice, i: InboundServedEngineInput) {
  // A connector's stored voice read as v2 (lib/voice/read.ts): its style and
  // language are applied by toEngineSettings, under the prompt's own language
  // rules (primaryLanguage, the spoken languages). A v1 voice, the account's
  // voice (built from the columns) → today's bytes. Fail-soft inside.
  const engine = toEngineSettings(voice, {
    defaultModel: inboundTodayModel(i.config),
    stored: i.stored?.stored ?? null,
    ...(i.stored?.storedRow ? { storedRow: i.stored.storedRow } : {}),
    callLanguage: { primary: i.callLanguage.language, spoken: i.callSpoken },
  });
  // #671 GPT-Live (the account's own reception, or a vox connector whose own
  // voice engine is "openai_live"): the payload above is an OpenAI one; only
  // `realtimeProvider` becomes "openai_live", when lib/gpt-live.ts says so
  // (stored, no mic test, OpenAI served, fr / en). Otherwise `engine` as is.
  // The site switch GPT_LIVE_SERVED (lib/gpt-live-switch.ts) first: off (the
  // default) → never "openai_live", the OpenAI payload as built.
  const liveDecision: GptLiveServeDecision = gptLiveServed()
    ? gptLiveServeDecision({
        stored: i.config.realtimeProvider,
        // A vox connector's own GPT-Live choice (the served voice's engine; the account's voice never carries it).
        connectorEngine: i.route === "connector" ? voice.engine : null,
        route: i.route,
        micTest: i.micTest,
        servedEngine: engine.realtimeProvider,
        language: i.callLanguage.language,
      })
    : { live: false, reason: "switch_off" };
  // The language of the agent wins over an admin languageHint (withCallLanguageHint).
  const servedEngine = onGptLive(withCallLanguageHint(engine, i.callLanguage), liveDecision);
  // Voice v2: the rule names the SERVED engine's languages (GPT-Live included) and the admin's lock.
  const rule = servedLanguageRule({
    primary: i.callLanguage.language,
    spoken: i.callSpoken,
    engine: servedEngine.realtimeProvider,
    model: servedEngine.model,
    table: i.table,
    lock: servedEngine.voiceProfile.languageLock,
  });
  return { servedEngine, rule };
}

/**
 * The prompt PREVIEW's language of the account's own reception call (no
 * connector, no microphone test, the stored row): the call's language, its
 * spoken list and the rule of the engine that call is SERVED, through the two
 * steps above. The preview is not a call: no admin alert (an ignored override
 * or a fallback is alerted by the calls themselves). `deps`: tests only.
 */
export async function accountCallLanguageRule(userId: string, config: AccountConfig, deps?: DecideDeps) {
  const { callLanguage, callSpoken } = inboundCallLanguages(config, null);
  const { voice, languages } = await inboundServedVoice({
    userId,
    config,
    voiceRow: config,
    connectorVoice: null,
    agentVoiceV2: null,
    alert: NO_ENGINE_ALERT,
    deps,
  });
  const { rule } = inboundServedEngine(voice, { config, callLanguage, callSpoken, route: "account", micTest: false, table: languages });
  return { primary: callLanguage.language, spoken: callSpoken, rule };
}
