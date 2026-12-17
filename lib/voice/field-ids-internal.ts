// SERVER-SIDE ONLY: the internal voice schema path → the NEUTRAL id a refused save may name. This map
// NAMES SUPPLIERS (the advanced engine settings' internal keys), so it must never reach a browser
// bundle: only the allow-listed server modules may import this file
// (scripts/tests/voice-field-ids-boundary.test.ts walks every importer; CI's tenant bundle check is the
// backstop). Not `import "server-only"`: that package is not a dependency, and plain-Node unit tests
// import this file through lib/api/refusal.ts.
import { VOICE_FIELD_IDS, type VoiceFieldId } from "@/lib/voice/field-ids";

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

/** Every internal path the map knows (tests: each one maps into the list). */
export const INTERNAL_VOICE_PATHS = Object.keys(ID_BY_PATH);

const LISTED = new Set<string>(VOICE_FIELD_IDS);

/**
 * An internal schema path (or a « voice.<path>: text » validator message) → its neutral id. Strips a
 * leading « voice. », keeps the part before « : », collapses array indexes; the longest MAPPED prefix
 * wins (voiceOverrides.<engine>). Unmapped → null. The result is always on VOICE_FIELD_IDS.
 */
export function internalFieldIdOf(path: string): VoiceFieldId | null {
  if (typeof path !== "string") return null;
  const head = path.split(":")[0].trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/.test(head)) return null;
  const segs = head.split(".").filter((s) => !/^\d+$/.test(s));
  if (segs[0] === "voice") segs.shift();
  for (let n = segs.length; n > 0; n--) {
    const id = (ID_BY_PATH as Record<string, string>)[segs.slice(0, n).join(".")];
    if (id && LISTED.has(id)) return id as VoiceFieldId;
  }
  return null;
}
