// The NEUTRAL field ids a refused voice save may name to an owner (client-safe:
// pure, no import). The server sends them as « voice.<id> » (VOICE_FIELD_WIRE
// prefix kept, so « the part before : » parsing and the outbound screen's
// « voice.voiceId » check keep working); the screens' sentence map is keyed by
// VoiceFieldId. A schema path that names a supplier (or any unlisted path) never
// reaches the wire: fieldIdOf maps the internal path to its neutral id, or null.

/** The wire prefix of a voice field id. */
export const VOICE_FIELD_WIRE_PREFIX = "voice.";

/** The one id that is not a voice field (the live draft test: « profile: reception only »). */
export const PROFILE_WIRE_ID = "profile";

/** Internal schema path (no « voice. » prefix) → neutral id. */
const ID_BY_PATH = {
  voiceId: "voiceId",
  style: "style",
  "style.speed": "style.speed",
  "style.warmth": "style.warmth",
  "style.emotion": "style.emotion",
  pace: "pace",
  patience: "patience",
  bargeIn: "bargeIn",
  keyTerms: "keyTerms",
  pronunciations: "pronunciations",
  noiseReduction: "noiseReduction",
  languageLock: "languageLock",
  language: "language",
  "language.preferred": "language.preferred",
  "language.adapt": "language.adapt",
  engine: "engine",
  model: "advanced.model",
  advanced: "advanced",
  "advanced.speed": "advanced.speed",
  "advanced.model": "advanced.model",
  "advanced.languageHint": "advanced.languageHint",
  "advanced.minInterruptionMs": "advanced.minInterruptionMs",
  "advanced.idleHangupSec": "advanced.idleHangupSec",
  "advanced.maxDurationMin": "advanced.maxDurationMin",
  "advanced.fillers": "advanced.fillers",
  "advanced.speakingStyle": "advanced.speakingStyle",
  // The supplier-named internal paths, neutralised:
  "advanced.voiceOverrides": "advanced.voiceOverride",
  "advanced.openaiTurnMode": "advanced.turnMode",
  "advanced.openaiEagerness": "advanced.eagerness",
  "advanced.openaiNoiseReduction": "advanced.noiseSuppression",
  "advanced.openaiReasoning": "advanced.reasoning",
  "advanced.grokReasoning": "advanced.reasoning",
} as const;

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

/** Every internal path the map knows (tests: each one maps into the list). */
export const INTERNAL_VOICE_PATHS = Object.keys(ID_BY_PATH);

/**
 * « voice.advanced.openaiTurnMode: Invalid option … » → "advanced.turnMode".
 * Strips a leading « voice. », keeps the part before « : », collapses array
 * indexes (keyTerms.3 → keyTerms); the longest listed prefix wins
 * (voiceOverrides.<engine>). Accepts the wire form « voice.<id> » too.
 * Unlisted → null.
 */
export function fieldIdOf(path: string): VoiceFieldId | null {
  if (typeof path !== "string") return null;
  const head = path.split(":")[0].trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/.test(head)) return null;
  const segs = head.split(".").filter((s) => !/^\d+$/.test(s));
  if (segs[0] === "voice") segs.shift();
  for (let n = segs.length; n > 0; n--) {
    const id = (ID_BY_PATH as Record<string, string>)[segs.slice(0, n).join(".")];
    if (id) return id as VoiceFieldId;
  }
  return null;
}
