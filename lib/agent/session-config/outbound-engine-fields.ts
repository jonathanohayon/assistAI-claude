// The legacy engine fields of an OUTBOUND session config (the campaign and
// the outbound-test handlers): ONE place, so both serve the same keys in the
// same order. Pure. SERVER-ONLY.
//
// Voice v2 (5a, VP Q3): `temperature` (the « créativité » slider, read by no
// worker since OpenAI Realtime GA rejects it) and `reactivite` (never read by
// the worker) are no longer served. The stored personality keeps both values
// (outbound_agents.personality is untouched).

import type { EngineSettings } from "@/lib/voice/engine";

export function outboundEngineFields(engine: EngineSettings) {
  return {
    model: engine.model,
    voice: engine.voice,
    speed: engine.speed,
    maxResponseTokens: 320,
    noiseReductionLevel: engine.noiseReductionLevel,
  };
}
