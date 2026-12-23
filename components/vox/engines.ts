// The realtime voice engines the landing NAMES: the ONE source of that line.
// It follows what vox really offers (lib/voice/engine-choice.ts
// offeredEnginePairs: the tamara-voice catalogue, plus GPT-Live only while the
// site switch GPT_LIVE_SERVED is on, minus PAUSED_ENGINES), each engine once, in that order. Names
// only: no logo, no ranking, no version number. The Record's keys follow the
// catalogue (a new engine fails tsc until it is named here).
// SERVER ONLY: the page resolves the sentence's list and passes a string down,
// so neither the switch nor the engine data reaches the client bundle.
import type { StoredRealtimeProvider } from "@/lib/realtime-provider";
import { offeredEnginePairs } from "@/lib/voice/engine-choice";

import type { VoxLocale } from "./locales";

const ENGINE_NAMES: Record<StoredRealtimeProvider, string> = {
  openai: "OpenAI Realtime",
  openai_live: "OpenAI GPT-Live",
  gemini: "Gemini Live",
  xai: "Grok Voice",
};

type Env = Record<string, string | undefined>;

/** The offered engines' names, each once. `env` is injectable for tests. */
export function voxEngineNames(env: Env = process.env): string[] {
  return [...new Set(offeredEnginePairs(env).map((p) => ENGINE_NAMES[p.engine]))];
}

/** "A et B" / "A, B et C" (fr), "A and B" (en): the locale's list format over voxEngineNames(). */
export function voxEngineList(locale: VoxLocale, env?: Env): string {
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(voxEngineNames(env));
}
