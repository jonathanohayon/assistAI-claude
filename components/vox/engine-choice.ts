// M3, the vox engine row (MOCK, UNMOUNTED: no page renders it yet). Jonathan:
// on VOX ONLY the developer sees the real supplier + model with its version,
// in this ONE row; reception / leads keep every name hidden.
//
// The shape the server will send (tamaraVlad's proposal; swapping the mock for
// the real reader is a one-file change):
//   engineChoice: {
//     current:   "auto" | OptionKey      the agent's choice (« auto » = as the account)
//     autoMeans: OptionKey               what « Comme le compte » resolves to today
//     options:   EngineOption[]          one per MODEL, grouped by engine (`group`)
//   }
//   byOption: { [OptionKey | "auto"]: { byLanguage } }   today's byLanguage shape per option;
//                                                       byOption.auto.byLanguage = the view's byLanguage
// OptionKey / GroupKey are OPAQUE short tags (never the supplier id). The ONLY
// supplier words are options[].label and options[].version: the bundle
// allow-list can admit names for components/vox/EngineSelect.tsx and those two
// keys only. Gemini is hidden by being ABSENT from options.
//
// MOCK_ENGINE_CHOICE / MOCK_BY_OPTION below are mock data for the design review
// (the labels / versions are placeholders, not a statement of what the server
// will name); nothing imports them outside the review host and the tests.
import type { VoiceLanguageEntry } from "@/lib/voice/connector-voice-view";

/** Opaque: one engine + model. */
export type OptionKey = string;
/** Opaque: one engine. */
export type GroupKey = string;

export type EngineOption = {
  key: OptionKey;
  group: GroupKey;
  /** The supplier's display name (or, known:false, the raw model id as is). */
  label: string;
  /** The model + its version. */
  version: string;
  /** false: an id the catalogue doesn't know: shown as `label` alone. */
  known: boolean;
  /** The call languages this option speaks. */
  languages: string[];
};

export type EngineChoice = {
  current: "auto" | OptionKey;
  autoMeans: OptionKey;
  options: EngineOption[];
};

export type ByOption = Record<"auto" | OptionKey, { byLanguage: Partial<Record<string, VoiceLanguageEntry>> }>;

/** What an option reads as: « label version », or the label alone when unknown. */
export function optionText(o: EngineOption): string {
  return o.known ? `${o.label} ${o.version}` : o.label;
}

/** The options grouped by engine, in their order: a group of one = one row; several = listed together. */
export function engineGroups(choice: EngineChoice): { group: GroupKey; options: EngineOption[] }[] {
  const out: { group: GroupKey; options: EngineOption[] }[] = [];
  for (const o of choice.options) {
    const g = out.find((x) => x.group === o.group);
    if (g) g.options.push(o);
    else out.push({ group: o.group, options: [o] });
  }
  return out;
}

/** What « Comme le compte » means today (its option), or null. */
export function autoMeansOption(choice: EngineChoice): EngineOption | null {
  return choice.options.find((o) => o.key === choice.autoMeans) ?? null;
}

/** The languages a choice speaks ("auto": the option it means today). */
export function optionLanguages(choice: EngineChoice, key: "auto" | OptionKey): string[] {
  const o = key === "auto" ? autoMeansOption(choice) : choice.options.find((x) => x.key === key);
  return o?.languages ?? [];
}

// ── MOCK data (design review only) ─────────────────────────────────────────
// Two options, one per engine group; « auto » means the first today.
export const MOCK_ENGINE_CHOICE: EngineChoice = {
  current: "auto",
  autoMeans: "opt-a1",
  options: [
    { key: "opt-a1", group: "grp-a", label: "OpenAI", version: "gpt-realtime-2 (2026-11)", known: true, languages: ["fr", "en", "he"] },
    { key: "opt-b1", group: "grp-b", label: "xAI", version: "grok-voice-2 (2026-10)", known: true, languages: ["fr", "en"] },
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
function mockEntry(tag: string, list: typeof A_VOICES, withSpeed: boolean, toA: boolean): VoiceLanguageEntry {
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
  };
}
const A_BY_LANGUAGE = { fr: mockEntry("tag-a1", A_VOICES, true, true), en: mockEntry("tag-a1", A_VOICES, true, true), he: mockEntry("tag-a1", A_VOICES, true, true) };
export const MOCK_BY_OPTION: ByOption = {
  auto: { byLanguage: A_BY_LANGUAGE },
  "opt-a1": { byLanguage: A_BY_LANGUAGE },
  "opt-b1": { byLanguage: { fr: mockEntry("tag-b1", B_VOICES, false, false), en: mockEntry("tag-b1", B_VOICES, false, false) } },
};
