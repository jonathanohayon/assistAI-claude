// M3 TEST FIXTURE (mock data, never shipped): an engine choice in the view's shape
// (lib/voice/connector-voice-view.ts EngineChoiceView / byOption), with
// tamara-voice v0.4.3's display names. Opaque keys as the server makes them.
import type { ByOption, EngineChoice, EngineName } from "../../../components/vox/engine-choice";
import { slugEntry, type ConnectorVoiceView, type VoiceLanguageEntry } from "../../../lib/voice/connector-voice-view";

export const OPT_A = "oa1a1a1a1a1a1";
export const OPT_B = "ob1b1b1b1b1b1";
const GRP_A = "ga0a0a0a0a0a0";
const GRP_B = "gb0b0b0b0b0b0";

// Two options, one per engine group; « auto » means the first today.
export const MOCK_ENGINE_CHOICE: EngineChoice = {
  current: "auto",
  // A Grok account: « Comme le compte » means xAI (its Hebrew calls fall back to OpenAI).
  autoMeans: OPT_B,
  storedMismatch: null,
  options: [
    // tamara-voice v0.4.3's display names.
    { key: OPT_A, group: GRP_A, supplier: "OpenAI", name: "GPT Realtime", version: "2", known: true, raw: "gpt-realtime-2", languages: ["fr", "en", "he"] as ("fr" | "en" | "he")[] },
    { key: OPT_B, group: GRP_B, supplier: "xAI", name: "Grok Voice", version: "3.0", known: true, raw: "grok-voice-3.0", languages: ["fr", "en"] as ("fr" | "en")[] },
  ],
};

// Per option, the SERVER's byLanguage shape (our catalogue ids, opaque tags); the browser's
// (MOCK_BY_OPTION) is the same through the view's own slug projection (issue #666). Group A's voices carry a speed scale;
// group B's carry none and speak fr / en only. equivalentOf pairs the two lists rank for rank.
const A_VOICES = [
  { id: "voice-101", gender: "f" as const },
  { id: "voice-102", gender: "m" as const },
  { id: "voice-104", gender: "f" as const },
  { id: "voice-103", gender: "m" as const },
  { id: "voice-112", gender: "f" as const },
  { id: "voice-113", gender: "m" as const },
];
const B_VOICES = [
  { id: "voice-309", gender: "f" as const },
  { id: "voice-322", gender: "m" as const },
  { id: "voice-317", gender: "f" as const },
  { id: "voice-314", gender: "m" as const },
  { id: "voice-302", gender: "f" as const },
  { id: "voice-320", gender: "m" as const },
];
const pairs = A_VOICES.map((a, i) => [a.id, B_VOICES[i].id] as const);
const SERVED_A: EngineName = { supplier: "OpenAI", name: "GPT Realtime", version: "2", known: true, raw: "gpt-realtime-2" };
const SERVED_B: EngineName = { supplier: "xAI", name: "Grok Voice", version: "3.0", known: true, raw: "grok-voice-3.0" };
function mockEntry(tag: string, list: typeof A_VOICES, withSpeed: boolean, toA: boolean, served: EngineName): VoiceLanguageEntry {
  const equivalentOf: Record<string, string | null> = {};
  for (const [a, b] of pairs) {
    equivalentOf[a] = toA ? a : b;
    equivalentOf[b] = toA ? a : b;
  }
  return {
    engineTag: tag,
    voices: list.map((v) => ({ ...v, recommended: true })),
    controls: withSpeed ? [{ key: "speed", inTest: false, stop: 2, isDefault: true, fromPreset: false }] : [],
    equivalentOf,
    served,
  };
}
const A = () => mockEntry("tag-a1", A_VOICES, true, true, SERVED_A);
const B = () => mockEntry("tag-b1", B_VOICES, false, false, SERVED_B);
export const MOCK_SERVER_BY_OPTION: NonNullable<ConnectorVoiceView["byOption"]> = {
  // « Comme le compte » on a Grok account: fr / en on xAI, he on OpenAI (the ENGINE × LANGUAGE fallback): the hint changes with the language.
  auto: { byLanguage: { fr: B(), en: B(), he: A() } },
  [OPT_A]: { byLanguage: { fr: A(), en: A(), he: A() } },
  [OPT_B]: { byLanguage: { fr: B(), en: B() } },
};
/** The browser's byOption: voices by slug (A: liat, noam, shani, adam, dana, david; B: ella, nils, romy, ilan, zoe, arthur). */
export const MOCK_BY_OPTION: ByOption = Object.fromEntries(
  Object.entries(MOCK_SERVER_BY_OPTION).map(([k, o]) => [k, { byLanguage: Object.fromEntries(Object.entries(o.byLanguage).map(([l, e]) => [l, slugEntry(e!)])) }]),
);

/** The legacy case: an explicit option (opt-b1) with a stored « he » it can't speak; calls fall back to SERVED_A today. */
export const MOCK_LEGACY_CHOICE: EngineChoice = { ...MOCK_ENGINE_CHOICE, current: OPT_B, storedMismatch: { language: "he" as const, served: SERVED_A } };
