// Test fake for lib/use-realtime-catalog.ts: a fixed mock catalogue (no network, no sessionStorage), the SAME for
// the hook (VoiceAdminFields) and the plain load (reception's admin kit). Mock model ids only.
import type { Catalog } from "../../../lib/use-realtime-catalog";

export const FAKE_CATALOG: Catalog = {
  models: [
    { id: "mock-model-a", provider: "openai", live: true },
    { id: "mock-model-b", provider: "openai", live: true },
  ] as Catalog["models"],
  voicesByProvider: {},
  source: "fallback",
};
export function useRealtimeCatalog(): Catalog {
  return FAKE_CATALOG;
}
export function loadRealtimeCatalog(onCatalog: (c: Catalog) => void): () => void {
  onCatalog(FAKE_CATALOG);
  return () => {};
}
