// M3 TEST FIXTURE (mock data, never shipped): an engine choice in the view's shape
// (lib/voice/connector-voice-view.ts EngineChoiceView / byOption), with
// tamara-voice v0.4.3's display names. Opaque keys as the server makes them.
import type { ByOption, EngineChoice, EngineName, OptionLanguageEntry } from "../../../components/vox/engine-choice";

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

// Per option, today's byLanguage shape (our catalogue ids, opaque tags). Group A's voices carry a speed scale;
// group B's carry none and speak fr / en only. equivalentOf pairs the two lists rank for rank.
const A_VOICES = [
  { id: "voice-101", number: 1, gender: "f" as const },
  { id: "voice-102", number: 2, gender: "m" as const },
  { id: "voice-104", number: 4, gender: "f" as const },
  { id: "voice-103", number: 3, gender: "m" as const },
  { id: "voice-112", number: 12, gender: "f" as const },
  { id: "voice-113", number: 13, gender: "m" as const },
];
const B_VOICES = [
  { id: "voice-309", number: 9, gender: "f" as const },
  { id: "voice-322", number: 22, gender: "m" as const },
  { id: "voice-317", number: 17, gender: "f" as const },
  { id: "voice-314", number: 14, gender: "m" as const },
  { id: "voice-302", number: 2, gender: "f" as const },
  { id: "voice-320", number: 20, gender: "m" as const },
];
const pairs = A_VOICES.map((a, i) => [a.id, B_VOICES[i].id] as const);
const SERVED_A: EngineName = { supplier: "OpenAI", name: "GPT Realtime", version: "2", known: true, raw: "gpt-realtime-2" };
const SERVED_B: EngineName = { supplier: "xAI", name: "Grok Voice", version: "3.0", known: true, raw: "grok-voice-3.0" };
function mockEntry(tag: string, list: typeof A_VOICES, withSpeed: boolean, toA: boolean, served: EngineName): OptionLanguageEntry {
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
export const MOCK_BY_OPTION: ByOption = {
  // « Comme le compte » on a Grok account: fr / en on xAI, he on OpenAI (the ENGINE × LANGUAGE fallback): the hint changes with the language.
  auto: { byLanguage: { fr: B(), en: B(), he: A() } },
  [OPT_A]: { byLanguage: { fr: A(), en: A(), he: A() } },
  [OPT_B]: { byLanguage: { fr: B(), en: B() } },
};

/** The legacy case: an explicit option (opt-b1) with a stored « he » it can't speak; calls fall back to SERVED_A today. */
export const MOCK_LEGACY_CHOICE: EngineChoice = { ...MOCK_ENGINE_CHOICE, current: OPT_B, storedMismatch: { language: "he" as const, served: SERVED_A } };
