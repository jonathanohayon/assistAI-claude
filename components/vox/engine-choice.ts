// M3, the vox engine row (MOCK, UNMOUNTED: no page renders it yet). Jonathan:
// on VOX ONLY the developer sees the real supplier + model with its version,
// in this ONE row; reception / leads keep every name hidden.
//
// The shape the server will send (tamaraVlad's proposal; swapping the mock for
// the real reader is a one-file change):
//   engineChoice: {
//     current:   "auto" | OptionKey      the agent's choice (« auto » = as the account)
//     autoMeans: OptionKey               what « Comme le compte » resolves to today
//     options:   EngineOption[]          one per MODEL, grouped by engine (`group`):
//                                        { key, group, supplier, name, version, known, raw, languages }
//   }
//   byOption: { [OptionKey | "auto"]: { byLanguage } }   today's byLanguage shape per option, each entry
//                                                       + `served` (the engine a call in that language is
//                                                       served on: { supplier, name, version, known, raw });
//                                                       byOption.auto.byLanguage = the view's byLanguage
// OptionKey / GroupKey are OPAQUE short tags (never the supplier id). The ONLY
// supplier / model words are the EngineName fields (supplier, name, version,
// raw) of options[] and of byOption[k].byLanguage[lang].served: the bundle
// allow-list can admit names for components/vox/EngineSelect.tsx and those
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

/** An engine + model's display name: « {supplier} · {name} {version} », or `raw` as is when unknown. */
export type EngineName = {
  supplier: string;
  /** The model's public name. */
  name: string;
  version: string;
  /** false: an id the catalogue doesn't know: shown as `raw` alone. */
  known: boolean;
  /** The raw model id. */
  raw: string;
};

export type EngineOption = EngineName & {
  key: OptionKey;
  group: GroupKey;
  /** The call languages this option speaks (an explicit option: NO language fallback). */
  languages: string[];
};

/** One language entry of an option: today's byLanguage entry + the engine a call in that language is served on. */
export type OptionLanguageEntry = VoiceLanguageEntry & { served: EngineName };

export type EngineChoice = {
  current: "auto" | OptionKey;
  autoMeans: OptionKey;
  options: EngineOption[];
  /**
   * The LEGACY case only (else null): an explicit option whose STORED call
   * language that engine can't speak. The screen loads with the language
   * empty and one line naming the stored language and the model the calls
   * use today (their safety fallback keeps working); nothing savable until
   * the pair is consistent. Nothing is rewritten on load.
   */
  storedMismatch: null | { language: string; served: EngineName };
};

export type ByOption = Record<"auto" | OptionKey, { byLanguage: Partial<Record<string, OptionLanguageEntry>> }>;

/** What an engine name reads as: « {supplier} · {name} {version} », or `raw` as is when unknown. */
export function optionText(o: EngineName): string {
  return o.known ? `${o.supplier} · ${o.name} ${o.version}` : o.raw;
}

/** The hint's model: the engine a call in the DRAFT language is served on « as the account »; null = none. */
export function servedNow(byOption: ByOption, language: string | null): EngineName | null {
  return language ? (byOption.auto?.byLanguage[language]?.served ?? null) : null;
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
  storedMismatch: null,
  options: [
    // Placeholders until tamara-voice v0.4.3 names them.
    { key: "opt-a1", group: "grp-a", supplier: "OpenAI", name: "GPT Realtime", version: "2", known: true, raw: "mock-raw-a1", languages: ["fr", "en", "he"] },
    { key: "opt-b1", group: "grp-b", supplier: "xAI", name: "Grok Voice", version: "3.0", known: true, raw: "mock-raw-b1", languages: ["fr", "en"] },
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
const SERVED_A: EngineName = { supplier: "OpenAI", name: "GPT Realtime", version: "2", known: true, raw: "mock-raw-a1" };
const SERVED_A_MINI: EngineName = { supplier: "OpenAI", name: "GPT Realtime Mini", version: "1", known: true, raw: "mock-raw-a2" };
const SERVED_B: EngineName = { supplier: "xAI", name: "Grok Voice", version: "3.0", known: true, raw: "mock-raw-b1" };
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
// « As the account »: fr / en served on one model, he on another (the hint changes with the language).
const A_BY_LANGUAGE = {
  fr: mockEntry("tag-a1", A_VOICES, true, true, SERVED_A),
  en: mockEntry("tag-a1", A_VOICES, true, true, SERVED_A),
  he: mockEntry("tag-a1", A_VOICES, true, true, SERVED_A_MINI),
};
export const MOCK_BY_OPTION: ByOption = {
  auto: { byLanguage: A_BY_LANGUAGE },
  "opt-a1": { byLanguage: { fr: A_BY_LANGUAGE.fr, en: A_BY_LANGUAGE.en, he: mockEntry("tag-a1", A_VOICES, true, true, SERVED_A) } },
  "opt-b1": { byLanguage: { fr: mockEntry("tag-b1", B_VOICES, false, false, SERVED_B), en: mockEntry("tag-b1", B_VOICES, false, false, SERVED_B) } },
};

/** The legacy case: an explicit option (opt-b1) with a stored « he » it can't speak; calls fall back to SERVED_A today. */
export const MOCK_LEGACY_CHOICE: EngineChoice = { ...MOCK_ENGINE_CHOICE, current: "opt-b1", storedMismatch: { language: "he", served: SERVED_A } };
