// « Voix et style » « Écouter »: each listed voice's recorded sample on the
// connector's RESOLVED engine, per call language the block offers. SERVER
// ONLY: the page passes the browser { optionId: { language: url } } and
// nothing else (no engine, no admin status: GET /api/voice/samples' admin
// block names suppliers, so the browser never calls that list route; it only
// plays the audio URL, GET /api/voice/samples/[voiceId]/[style]/[language]).
//
// The same filter as GET /api/voice/samples (app/api/voice/samples/route.ts):
// a stored sample whose (engine, language) pair the engine language table
// allows (servableSamples), visible to this viewer (sampleVisible). The
// style is "warm", the default: « Écouter » plays the voice ON ITS OWN, the
// style is not part of it (and the only style a tenant may hear today).
// OpenAI recordings are keyed by the voice name, Gemini / Grok ones by our
// id (lib/voice/choice-load.ts voiceChoiceOn), so an option never carries
// another engine's sample.
import type { EngineLanguages } from "@/lib/engine-languages";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import { catalogueVoice } from "@/lib/voice/catalogue";
import { choiceEngineDeps } from "@/lib/voice/choice-load";
import { sampleServable } from "@/lib/voice/sample-engines";
import { sampleVisible, versionedSampleUrl, type SampleKey } from "@/lib/voice/samples";
import { availableSampleKeys } from "@/lib/voice/samples-store";

/** Per listed voice (our catalogue id), per call language: the sample's URL. Absent = no sample (no « Écouter »). */
export type VoiceSampleUrls = Record<string, Partial<Record<string, string>>>;

export type ConnectorVoiceSamplesDeps = {
  keys: () => Promise<ReadonlyArray<SampleKey & { createdAt: Date }>>;
  table: () => Promise<EngineLanguages>;
};

export const connectorVoiceSamplesDeps: ConnectorVoiceSamplesDeps = {
  keys: () => availableSampleKeys(),
  table: () => choiceEngineDeps.languages(),
};

/** The sample style « Écouter » plays (the voice on its own). */
export const LISTEN_STYLE = "warm" as const;

export async function connectorVoiceSamples(
  engine: RealtimeProvider | null,
  optionIds: readonly string[],
  languages: readonly string[],
  isAdmin: boolean,
  deps: ConnectorVoiceSamplesDeps = connectorVoiceSamplesDeps,
): Promise<VoiceSampleUrls> {
  if (!engine || optionIds.length === 0 || languages.length === 0) return {};
  if (!sampleVisible({ style: LISTEN_STYLE }, isAdmin)) return {};
  const [keys, table] = await Promise.all([deps.keys(), deps.table()]);
  const out: VoiceSampleUrls = {};
  for (const id of optionIds) {
    const v = catalogueVoice(id);
    if (!v || v.engine !== engine) continue;
    const key = engine === "openai" ? v.name : v.id;
    const urls: Partial<Record<string, string>> = {};
    for (const language of languages) {
      const k = keys.find((x) => x.voiceId === key && x.style === LISTEN_STYLE && x.language === language);
      if (k && sampleServable(k, table)) urls[language] = versionedSampleUrl(k, k.createdAt);
    }
    if (Object.keys(urls).length) out[id] = urls;
  }
  return out;
}
