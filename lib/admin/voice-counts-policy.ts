// The receptionist voice (and persona) counts, pure part (import-free): the response shape
// of GET /api/admin/voice-counts and the admin line's formatter, so the admin
// console can render the line without pulling the database into a client
// bundle. The server side is lib/admin/voice-counts.ts.

/** The ONLY keys the counts response carries, in display order. */
export const VOICE_COUNT_KEYS = ["nonWarmStyle", "noStoredVoice", "voiceIdDrift", "personaDrift"] as const;

export type VoiceCountKey = (typeof VOICE_COUNT_KEYS)[number];

/**
 * Accounts (agent_configs owners) counted, never listed:
 *   nonWarmStyle  — the stored voice reads with a style other than "warm";
 *   noStoredVoice — voice_config IS NULL;
 *   voiceIdDrift  — the stored voice's voiceId ≠ the `voice` column as the
 *                   call reads it ('' → the default voice id);
 *   personaDrift  — the stored persona (persona_config) reads, and the legacy
 *                   columns it mirrors differ from what it would write.
 */
export type VoiceCounts = Record<VoiceCountKey, number>;

/** The template's placeholders: {a} {b} {c} {d}, in VOICE_COUNT_KEYS order. */
const SLOTS: Record<string, VoiceCountKey> = { a: "nonWarmStyle", b: "noStoredVoice", c: "voiceIdDrift", d: "personaDrift" };

/** The admin line: each {a} / {b} / {c} / {d} replaced by its count. */
export function formatVoiceCountsLine(template: string, counts: VoiceCounts): string {
  return template.replace(/\{([abcd])\}/g, (_, slot: string) => String(counts[SLOTS[slot]!]));
}

/**
 * The FIFTH value (orphan phone rows, VP 09/12): the phone_numbers rows the
 * carrier no longer lists, from the daily reconciliation's LAST run
 * (lib/connectors/stale-numbers.ts staleCountView). null = that run did not
 * check (skipped, or no run yet): the line then says so, never a stale zero.
 */
export const STALE_NUMBERS_KEY = "staleNumbers";

/**
 * The SIXTH value: accounts whose stored OpenAI model is literally an id on
 * the supplier's retiring list, the default marker excluded
 * (lib/admin/voice-counts.ts countRetiringModelAccounts). A count, never an id.
 */
export const RETIRING_MODEL_KEY = "retiringModel";

/**
 * The SEVENTH value: how many times the worker fell back to its neutral config
 * (event `config_fallback_used`, inbound and outbound) in the last
 * CONFIG_FALLBACKS_WINDOW_DAYS days (lib/admin/voice-counts.ts
 * countConfigFallbacks). On that path the worker serves its OWN default model.
 */
export const CONFIG_FALLBACKS_KEY = "configFallbacks30d";
export const CONFIG_FALLBACKS_WINDOW_DAYS = 30;

/**
 * The EIGHTH value: rows of the stored engine language table that drop a
 * default language (lib/engine-languages.ts rowsDroppingDefaultLanguages),
 * e.g. an OpenAI model row without "he": { state: "ok", n }, expected n = 0.
 * A stored table that fails the strict parse is its OWN state
 * ({ state: "invalid" }: the defaults are in force), never a silent 0.
 */
export const LANGUAGE_ROWS_KEY = "languageRows";

export type LanguageRowsValue = { state: "ok"; n: number } | { state: "invalid" };

/** Exactly { state: "ok", n: a non-negative integer } or { state: "invalid" }. */
export function isLanguageRowsValue(v: unknown): v is LanguageRowsValue {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort().join();
  if (o.state === "invalid") return keys === "state";
  return o.state === "ok" && keys === "n,state" && typeof o.n === "number" && Number.isInteger(o.n) && o.n >= 0;
}

export type LanguageRowsCopy = { languageRows: string; languageRowsInvalid: string };

/** The ONLY keys the response body carries: the four voice counts + the fifth to the eighth. */
export const VOICE_COUNTS_RESPONSE_KEYS = [...VOICE_COUNT_KEYS, STALE_NUMBERS_KEY, RETIRING_MODEL_KEY, CONFIG_FALLBACKS_KEY, LANGUAGE_ROWS_KEY] as const;

export type VoiceCountsResponse = VoiceCounts & {
  staleNumbers: number | null;
  retiringModel: number;
  configFallbacks30d: number;
  languageRows: LanguageRowsValue;
};

export type StaleNumbersCopy = { numbers: string; numbersNotChecked: string };

/** The fifth line: {n} replaced by the count, or the « not checked » sentence when the last run skipped. */
export function formatStaleNumbersLine(copy: StaleNumbersCopy, n: number | null): string {
  return n === null ? copy.numbersNotChecked : copy.numbers.replace(/\{n\}/g, String(n));
}

/**
 * A response body is exactly the eight keys: four non-negative integers +
 * staleNumbers (an integer or null) + retiringModel and configFallbacks30d
 * (non-negative integers) + languageRows (isLanguageRowsValue).
 */
export function isVoiceCountsResponse(v: unknown): v is VoiceCountsResponse {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const keys = Object.keys(v).sort();
  if (keys.join() !== [...VOICE_COUNTS_RESPONSE_KEYS].sort().join()) return false;
  const { staleNumbers, retiringModel, configFallbacks30d, languageRows, ...four } = v as Record<string, unknown>;
  if (!(staleNumbers === null || (typeof staleNumbers === "number" && Number.isInteger(staleNumbers) && staleNumbers >= 0))) return false;
  if (!isLanguageRowsValue(languageRows)) return false;
  for (const n of [retiringModel, configFallbacks30d]) {
    if (!(typeof n === "number" && Number.isInteger(n) && n >= 0)) return false;
  }
  return isVoiceCounts(four);
}

/** The four voice counts: exactly those keys, each a non-negative integer. */
export function isVoiceCounts(v: unknown): v is VoiceCounts {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const keys = Object.keys(v).sort();
  if (keys.join() !== [...VOICE_COUNT_KEYS].sort().join()) return false;
  return VOICE_COUNT_KEYS.every((k) => {
    const n = (v as Record<string, unknown>)[k];
    return typeof n === "number" && Number.isInteger(n) && n >= 0;
  });
}
