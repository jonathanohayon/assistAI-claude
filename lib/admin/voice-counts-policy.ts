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

/** A response body is exactly the four counts, each a non-negative integer. */
export function isVoiceCounts(v: unknown): v is VoiceCounts {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const keys = Object.keys(v).sort();
  if (keys.join() !== [...VOICE_COUNT_KEYS].sort().join()) return false;
  return VOICE_COUNT_KEYS.every((k) => {
    const n = (v as Record<string, unknown>)[k];
    return typeof n === "number" && Number.isInteger(n) && n >= 0;
  });
}
