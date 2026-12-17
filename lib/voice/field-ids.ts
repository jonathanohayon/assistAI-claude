// The NEUTRAL field ids a refused voice save may name to an owner. CLIENT-SAFE: pure, no import,
// and NO supplier name anywhere in this file (scripts/tests/voice-field-ids-boundary.test.ts). The
// server sends them as « voice.<id> » (VOICE_FIELD_WIRE prefix kept, so « the part before : » parsing
// and the outbound screen's « voice.voiceId » check keep working); the screens' sentence map is keyed
// by VoiceFieldId. The internal-schema-path → neutral-id MAP (which names suppliers) lives SERVER-SIDE
// in lib/voice/field-ids-internal.ts; this file's fieldIdOf reads the NEUTRAL wire only.

/** The wire prefix of a voice field id. */
export const VOICE_FIELD_WIRE_PREFIX = "voice.";

/** The one id that is not a voice field (the live draft test: « profile: reception only »). */
export const PROFILE_WIRE_ID = "profile";


export const VOICE_FIELD_IDS = [
  "voiceId",
  "style",
  "style.speed",
  "style.warmth",
  "style.emotion",
  "pace",
  "patience",
  "bargeIn",
  "keyTerms",
  "pronunciations",
  "noiseReduction",
  "languageLock",
  "language",
  "language.preferred",
  "language.adapt",
  "engine",
  "advanced",
  "advanced.speed",
  "advanced.model",
  "advanced.languageHint",
  "advanced.minInterruptionMs",
  "advanced.idleHangupSec",
  "advanced.maxDurationMin",
  "advanced.fillers",
  "advanced.speakingStyle",
  "advanced.voiceOverride",
  "advanced.turnMode",
  "advanced.eagerness",
  "advanced.noiseSuppression",
  "advanced.reasoning",
] as const;
export type VoiceFieldId = (typeof VOICE_FIELD_IDS)[number];

/**
 * The NEUTRAL wire only: « voice.<id> » / « <id> » / « voice.<id>: text » → the listed id. Strips a
 * leading « voice. », keeps the part before « : », collapses array indexes (keyTerms.3 → keyTerms);
 * the longest LISTED prefix wins. Anything not on the list (an internal schema path included) → null.
 */
export function fieldIdOf(path: string): VoiceFieldId | null {
  if (typeof path !== "string") return null;
  const head = path.split(":")[0].trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/.test(head)) return null;
  const segs = head.split(".").filter((s) => !/^\d+$/.test(s));
  if (segs[0] === "voice") segs.shift();
  const listed = new Set<string>(VOICE_FIELD_IDS);
  for (let n = segs.length; n > 0; n--) {
    const id = segs.slice(0, n).join(".");
    if (listed.has(id)) return id as VoiceFieldId;
  }
  return null;
}
