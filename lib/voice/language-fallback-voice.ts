// The served voice when the ENGINE × LANGUAGE guard moves a call to its
// fallback engine (lib/engine-language-guard.ts). SERVER-SIDE, pure (the
// voice catalogue names engine voices: never tenant code).
// Called ONLY on `kind: "fallback"`; otherwise the handlers serve today's
// voice untouched.
//
// The voice FOLLOWS the fallback engine, never the worker's gender fallback:
//   - receptionist: the equivalence table, exactly as an engine override
//     (voiceOnEngine → voiceAfterEngineSwitch): on Gemini / Grok the
//     equivalent goes into advanced.voiceOverrides[engine], on OpenAI into
//     voiceId;
//   - connector: #483's read-time mapping (connectorVoiceForCall) onto the
//     FALLBACK engine (not the account's): the connector's stored voice, its
//     own override for that engine when an admin set one, else the
//     catalogue's equivalent of its OpenAI voice.
// The model: the fallback's OpenAI model when the fallback is OpenAI; on
// Gemini / Grok the voice's own value is kept (the worker runs its env model).

import { servedConnectorVoice } from "@/lib/connectors/route";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import type { Voice } from "@/lib/voice/contract";
import { voiceOnEngine } from "@/lib/voice/override-voice";

export type LanguageFallbackTarget = { engine: RealtimeProvider; model: string };

/** The receptionist's served voice on the fallback engine. */
export function receptionistVoiceOnFallback(voice: Voice, fb: LanguageFallbackTarget): Voice {
  const servedModel = fb.engine === "openai" ? fb.model : (voice.advanced.model ?? fb.model);
  return voiceOnEngine(voice, { engine: fb.engine, servedModel });
}

/**
 * A connector's served voice on the fallback engine, from its STORED voice
 * (route.serving.voice): an admin-pinned engine is not kept (it is the
 * engine that can't speak the language), "auto" is resolved onto the
 * fallback engine by #483's mapping.
 */
export function connectorVoiceOnFallback(stored: Voice, fb: LanguageFallbackTarget, defaultModel: string): Voice {
  const v = servedConnectorVoice({ ...stored, engine: "auto" }, defaultModel, fb.engine);
  return fb.engine === "openai" ? { ...v, advanced: { ...v.advanced, model: fb.model } } : v;
}
