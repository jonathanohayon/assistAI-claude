// The realtime voice engines the landing NAMES (J1, F4's engine line): the
// ONE source of that list. Only what Tamara RUNS ON today: the catalogue's
// providers (lib/realtime-provider.ts REALTIME_PROVIDERS, in its order) whose
// providerStatus() is "default" or "available"; an experimental engine
// (today Gemini Live) is never named. Names only: no logo, no ranking, no
// version number. The Record keys follow the catalogue (a new provider fails
// tsc until it is named here).
import { ADMIN_ENGINE_OPTIONS, providerStatus, REALTIME_PROVIDERS, type RealtimeProvider } from "@/lib/realtime-provider";

import type { VoxLocale } from "./locales";

const ENGINE_NAMES: Record<RealtimeProvider, string> = {
  openai: "OpenAI Realtime",
  gemini: "Gemini Live",
  xai: "Grok Voice",
};

type Options = Parameters<typeof providerStatus>[1];

/** The served engines' names, in catalogue order. `options` is injectable for tests. */
export function voxEngineNames(options: Options = ADMIN_ENGINE_OPTIONS): string[] {
  return REALTIME_PROVIDERS.filter((p) => {
    const s = providerStatus(p, options);
    return s === "default" || s === "available";
  }).map((p) => ENGINE_NAMES[p]);
}

/** "A et B" / "A, B et C" (fr), "A and B" (en): the locale's list format over voxEngineNames(). */
export function voxEngineList(locale: VoxLocale, options?: Options): string {
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(voxEngineNames(options));
}
