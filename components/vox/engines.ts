// The realtime voice engines the landing NAMES (J1, F4's "models" line):
// the engine catalogue's providers (lib/realtime-provider.ts
// REALTIME_PROVIDERS), in the catalogue's order, by their product name.
// Names only: no logo, no ranking, no figure. The Record keys follow the
// catalogue (a new provider fails tsc until it is named here).
import { REALTIME_PROVIDERS, type RealtimeProvider } from "@/lib/realtime-provider";

import type { VoxLocale } from "./locales";

const ENGINE_NAMES: Record<RealtimeProvider, string> = {
  openai: "OpenAI Realtime",
  gemini: "Gemini Live",
  xai: "Grok Voice",
};

export function voxEngineNames(): string[] {
  return REALTIME_PROVIDERS.map((p) => ENGINE_NAMES[p]);
}

/** "OpenAI Realtime, Gemini Live et Grok Voice" (the locale's list format). */
export function voxEngineList(locale: VoxLocale): string {
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(voxEngineNames());
}
