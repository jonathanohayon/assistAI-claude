// The call config of the call-center demo's voice try: our fixed agent, in the
// shape of an outbound test (lib/agent/session-config/outbound-test.ts).
// SERVER-ONLY. No account is read: there is none.
import { servedLanguageRule } from "@/lib/agent/call-language-rule";
import { outboundEngineFields } from "@/lib/agent/session-config/outbound-engine-fields";
import { callIdFromRequest } from "@/lib/call-id";
import {
  CC_TRY_COMPANY,
  CC_TRY_GREETING,
  CC_TRY_INSTRUCTIONS,
  CC_TRY_MAX_MINUTES,
  CC_TRY_TIME_ZONE,
  ccVoiceTryEnabled,
  parseCcTryAgentId,
  type CcTryLocale,
} from "@/lib/cc-voice-try/policy";
import { ccTryRefused, ccTryServable } from "@/lib/cc-voice-try/started";
import { guardCallLanguageSafely } from "@/lib/engine-language-guard-load";
import { LIVE_ENGINE_ALERT, type EngineFx } from "@/lib/engine-override-load";
import { withOutboundLanguages } from "@/lib/persona/languages";
import { voiceEngineOf } from "@/lib/voice/choice";
import { toEngineSettings } from "@/lib/voice/engine";
import { receptionistVoiceOnFallback } from "@/lib/voice/language-fallback-voice";
import { outboundModel, servedOutboundVoice } from "@/lib/voice/serve";
import { outboundVoiceFromWire } from "@/lib/voice/voice-slugs";

/** The served fields. Throws on a voice we do not have, or when the language guard could not run. */
export async function ccTryConfig({ locale, voice }: { locale: CcTryLocale; voice: string }, engineFx: EngineFx = {}) {
  const stored = outboundVoiceFromWire(voice);
  if (!stored) throw new Error("cc-voice-try: unknown voice");
  const served = servedOutboundVoice({ voice: stored, personality: null, noiseReductionLevel: null });
  const asked = { ...served, advanced: { ...served.advanced, maxDurationMin: CC_TRY_MAX_MINUTES } };
  // ENGINE × LANGUAGE guard, as every call path. No engine override: that is an account's.
  const { voice: voiceConfig, languages: engineLanguageTable, guard } = await guardCallLanguageSafely({
    path: "outbound_test",
    userId: "cc-try",
    voice: asked,
    language: locale,
    openaiModel: outboundModel(),
    alert: engineFx.alert ?? LIVE_ENGINE_ALERT,
    deps: engineFx.deps,
    remap: (fb) => receptionistVoiceOnFallback(asked, fb),
  });
  if (guard.kind === "failed") throw new Error("cc-voice-try: language guard failed");
  const engine = toEngineSettings(voiceConfig, { defaultModel: outboundModel() });
  const rule = servedLanguageRule({
    primary: locale,
    spoken: [],
    engine: voiceEngineOf(voiceConfig),
    model: engine.model,
    table: engineLanguageTable,
    lock: engine.voiceProfile.languageLock,
  });
  return {
    voiceConfig,
    instructions: withOutboundLanguages(CC_TRY_INSTRUCTIONS[locale], locale, [], rule),
    greetingInstructions: CC_TRY_GREETING[locale],
    agentName: CC_TRY_COMPANY,
    ...outboundEngineFields(engine),
    // The talk's length; the engine's other options stay an outbound test's (the defaults).
    voiceProfile: { maxDurationMin: CC_TRY_MAX_MINUTES },
    primaryLanguage: locale,
    timeZone: CC_TRY_TIME_ZONE,
    greetingFallbackTemplate: "",
    // Every tool off, each said explicitly.
    features: { calendar: false, crm: false, whatsapp_confirm: false, whatsapp_recap: false },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Served to the room that holds the running slot, early enough (ccTryServable),
 * the switch on and an id from our lists; anything else, an error included, is
 * refused. The slot is read last, just before the answer.
 */
export async function ccTryConfigResponse(
  req: { headers: { get(name: string): string | null } },
  agentId: string,
  servable: (callId: string) => Promise<boolean> = ccTryServable,
  env: Record<string, string | undefined> = process.env,
  engineFx: EngineFx = {},
): Promise<Response> {
  try {
    const agent = parseCcTryAgentId(agentId);
    const callId = callIdFromRequest(req);
    if (!ccVoiceTryEnabled(env) || !agent || !callId) return ccTryRefused();
    const config = await ccTryConfig(agent, engineFx);
    return (await servable(callId)) ? Response.json(config) : ccTryRefused();
  } catch {
    return ccTryRefused();
  }
}
