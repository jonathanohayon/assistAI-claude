// A connector's own voice on the ACCOUNT's engine. PURE.
//
// A tenant can't set a voice's engine (admin-only), so a connector voice saved
// by a tenant has engine "auto". For a connector, "auto" means "the engine of
// the account" (agent_configs.realtime_provider), the engine the receptionist
// runs on. An admin may still pin a connector to its own engine
// (voice.engine set): that engine is then kept.
//
// Before this, "auto" was served as OpenAI on every account, and the voice
// choice was stored without the per-engine override the receptionist gets
// (lib/voice/choice.ts resolveVoiceChoice), so on a Gemini / Grok account the
// 6 recommended picks did not reach the caller as 6 distinct voices.

import type { RealtimeProvider } from "../realtime-provider";
import { catalogueIdFor } from "../voice/catalogue";
import { effectiveEngineVoiceName, voiceAfterEngineSwitch, voiceEngineOf } from "../voice/choice";
import { voiceSettingsEngine, type Voice } from "../voice/contract";
import { withoutGptLiveModel } from "../gpt-live";

/** The engine a connector's voice runs on: its own when an admin set one, else the account's. */
export function connectorEngine(voice: Voice, accountEngine: RealtimeProvider): RealtimeProvider {
  return voice.engine === "auto" ? accountEngine : voiceSettingsEngine(voice.engine);
}

/**
 * The connector's voice as served: "auto" becomes the account's engine. On an
 * OpenAI account "auto" is kept as it is (auto = OpenAI already): the payload
 * of every OpenAI account is byte-identical.
 */
export function connectorVoiceOnAccountEngine(voice: Voice, accountEngine: RealtimeProvider): Voice {
  return voice.engine === "auto" && accountEngine !== "openai" ? { ...voice, engine: accountEngine } : voice;
}

/**
 * READ-TIME mapping (no stored voice is rewritten): the connector's voice for
 * a call, on the engine the call runs on. When that engine is Gemini / Grok
 * and the stored voice carries no override for it (e.g. a voice stored before
 * the write path wrote one), the override is filled with the catalogue's
 * equivalent of the stored OpenAI voice (voiceAfterEngineSwitch from OpenAI =
 * equivalentVoice), so the payload always names the voice explicitly and the
 * worker never takes its gender fallback. A voice outside the catalogue (an
 * admin's custom name) is served as stored.
 */
export function connectorVoiceForCall(voice: Voice, accountEngine: RealtimeProvider): Voice {
  // A GPT-Live model id (the GPT-Live option: engine "openai_live") is never
  // sent to OpenAI: read without it, the OpenAI model is filled as for a
  // voice with no model (lib/gpt-live.ts; GPT-Live itself runs the
  // worker's own GPT-Live model).
  const onEngine = connectorVoiceOnAccountEngine(withoutGptLiveModel(voice), accountEngine);
  const engine = voiceEngineOf(onEngine);
  if (engine === "openai" || onEngine.advanced.voiceOverrides[engine]?.trim()) return onEngine;
  return voiceAfterEngineSwitch(onEngine, "openai", engine);
}

/**
 * After a voice CHOICE on Gemini / Grok: the engine's override written
 * explicitly, so the worker takes its override branch and never its gender
 * fallback. resolveVoiceChoice writes no override when the pick is the voice
 * the calls already use (a re-send); this pins that same voice. Only for an
 * OpenAI catalogue voice id (then effectiveEngineVoiceName mirrors the
 * worker's mapping exactly); OpenAI engine: nothing (the voice column IS the
 * choice).
 */
export function pinEngineVoice(voice: Voice, engine: RealtimeProvider): Voice {
  if (engine === "openai" || voice.advanced.voiceOverrides[engine]?.trim()) return voice;
  if (!catalogueIdFor("openai", voice.voiceId)) return voice;
  const name = effectiveEngineVoiceName(voice, engine);
  return { ...voice, advanced: { ...voice.advanced, voiceOverrides: { ...voice.advanced.voiceOverrides, [engine]: name } } };
}
