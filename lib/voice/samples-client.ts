// The voice samples list, browser side, for the vox wizard's "Écouter" (V6).
// Headless and client-safe (no React, no supplier name): GET
// /api/voice/samples → { samples: [{ voiceId, style, language, url }] },
// ONLY the samples that exist ("warm" only for a customer). A voice without a
// listed sample shows no Listen button; an audio that 404s on play hides it.
// Same contract as today's components/bricks/voice/voice-samples-store.ts,
// which the vox tree may not import (scripts/tests/lib/vox-import-guard.ts):
// the brick could re-export this module later (one store), a move that would
// touch today's UI and is left out of V6.

type Listener = () => void;
export type SamplesFetch = (url: string, init?: RequestInit) => Promise<Response>;
export type SamplesState = { byKey: ReadonlyMap<string, string>; loaded: boolean };

export const sampleListKey = (voiceId: string, style: string, language: string) => `${voiceId}/${style}/${language}`;

export function createSamplesList(fetchImpl: SamplesFetch = (u, i) => fetch(u, i)) {
  let state: SamplesState = { byKey: new Map(), loaded: false };
  let loading: Promise<void> | null = null;
  const missing = new Set<string>();
  const listeners = new Set<Listener>();
  const emit = () => listeners.forEach((l) => l());
  return {
    get: (): SamplesState => state,
    subscribe(l: Listener) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    /** Loads the list once; a failure = no Listen button, the screen works the same. */
    load(): Promise<void> {
      if (state.loaded || loading) return loading ?? Promise.resolve();
      loading = (async () => {
        const byKey = new Map<string, string>();
        try {
          const res = await fetchImpl("/api/voice/samples", { cache: "no-store" });
          const body = res.ok ? ((await res.json()) as { samples?: { voiceId?: unknown; style?: unknown; language?: unknown; url?: unknown }[] }) : {};
          for (const s of body.samples ?? []) {
            if (typeof s.voiceId === "string" && typeof s.style === "string" && typeof s.language === "string" && typeof s.url === "string") {
              byKey.set(sampleListKey(s.voiceId, s.style, s.language), s.url);
            }
          }
        } catch {
          // no list → no Listen button
        }
        state = { byKey, loaded: true };
        loading = null;
        emit();
      })();
      return loading;
    },
    /** The URL to play, or null (none listed, or it 404'd). */
    sampleFor(voiceId: string, style: string, language: string): string | null {
      const url = state.byKey.get(sampleListKey(voiceId, style, language)) ?? null;
      return url && !missing.has(url) ? url : null;
    },
    markMissing(url: string) {
      missing.add(url);
      state = { ...state };
      emit();
    },
  };
}

export type SamplesList = ReturnType<typeof createSamplesList>;
