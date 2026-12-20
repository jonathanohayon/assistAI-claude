// The save-side gate of OpenAI GPT-Live as a VOICE engine (tamara-voice
// v0.7.0 « openai_live » in VOICE_ENGINES). SERVER-ONLY (reads the site
// switch). The ONE check every v1 voiceConfig write runs: lib/voice/store.ts
// planVoiceWrite (the reception PUTs through lib/voice/reception-v2-write.ts,
// the reception draft test, outbound agents, connector create / PATCH incl.
// the vox one-request save's `agent.voiceConfig`). The v2 « Voix et style »
// edit (vox /voice, vox /save `voice`, the admin connector voice route) never
// takes an engine from a body except an M3 engine option, and no option is
// GPT-Live (OFFERED_MODELS / REALTIME_PROVIDERS): refused there in both states.
//
// Rule: a write that CHANGES the engine TO "openai_live" is refused while
// GPT_LIVE_SERVED is off (lib/gpt-live-switch.ts), accepted while on. An
// already-stored "openai_live" re-saved with other edits is NOT a new choice:
// accepted in both states (it is served "openai" while off:
// lib/agent/inbound-served-engine.ts). Reads never check (a stored value
// always parses).

import { gptLiveServed } from "@/lib/gpt-live-switch";
import { GPT_LIVE_STORED } from "@/lib/realtime-provider";

/** The neutral id a refusal names (never a supplier word). */
export const UNGATED_ENGINE_FIELD = "voice.engine";

/** Is `after` a NEW GPT-Live choice the switch does not allow? (before = the stored engine, as the write read it) */
export function refuseUngatedEngine(
  before: string | null | undefined,
  after: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return after === GPT_LIVE_STORED && before !== GPT_LIVE_STORED && !gptLiveServed(env);
}
