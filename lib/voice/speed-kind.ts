// How the engine a call is SERVED on takes the speed. One neutral word for the screen (never an engine's name):
//   "exact"  a numeric speed exists and our exact value reaches it (OpenAI: kept within OPENAI_SPEED_BAND);
//   "steps"  the five notches are real speeds, the exact value is ignored (Grok);
//   "asked"  no speed setting: the notches are a sentence given to the voice, the exact value is ignored (Gemini, GPT-Live).
// Read from tamara-voice's own table (the one the worker maps with): scripts/tests/voice-speed-kind.test.ts pins both.
import { SPEED_BY_ENGINE } from "tamara-voice/engine";

import type { RealtimeProvider } from "@/lib/realtime-provider";

export type SpeedKind = "exact" | "steps" | "asked";

export function speedKindOf(engine: RealtimeProvider, gptLive = false): SpeedKind {
  if (SPEED_BY_ENGINE[gptLive ? "openai_live" : engine] === null) return "asked";
  return engine === "openai" ? "exact" : "steps";
}
