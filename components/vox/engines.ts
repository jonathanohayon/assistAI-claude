// The realtime voice engines the landing NAMES (J1, F4's engine line): the
// ONE source of that list. Only the engines a vox account can actually be
// served by today: the catalogue's providers (lib/realtime-provider.ts
// REALTIME_PROVIDERS, in its order) whose REALTIME_PROVIDER_STATUS is
// "served"; an experimental / admin-only engine (today Gemini Live) is never
// named. Names only: no logo, no ranking, no version number. The Record keys
// follow the catalogue (a new provider fails tsc until it is named here).
import { REALTIME_PROVIDER_STATUS, REALTIME_PROVIDERS, type RealtimeProvider, type RealtimeProviderStatus } from "@/lib/realtime-provider";

import type { VoxLocale } from "./locales";

const ENGINE_NAMES: Record<RealtimeProvider, string> = {
  openai: "OpenAI Realtime",
  gemini: "Gemini Live",
  xai: "Grok Voice",
};

/** The served engines' names, in catalogue order. `status` is injectable for tests. */
export function voxEngineNames(status: Record<RealtimeProvider, RealtimeProviderStatus> = REALTIME_PROVIDER_STATUS): string[] {
  return REALTIME_PROVIDERS.filter((p) => status[p] === "served").map((p) => ENGINE_NAMES[p]);
}

/** "A et B" / "A, B et C" (fr), "A and B" (en): the locale's list format over voxEngineNames(). */
export function voxEngineList(locale: VoxLocale, status?: Record<RealtimeProvider, RealtimeProviderStatus>): string {
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(voxEngineNames(status));
}
