// OpenAI model ids being retired by their supplier, with each shutdown date
// (developers.openai.com/api/docs/deprecations). ONE list, import-free, read
// by:
//   - the guard scripts/tests/openai-retiring-models-guard.test.ts: none of
//     these ids may be typed as a string literal in runtime code (lib/, app/,
//     components/) outside its pinned exceptions;
//   - the admin count lib/admin/voice-counts.ts countRetiringModelAccounts:
//     accounts whose stored agent_configs.model is one of these ids.
// A newly announced retirement is ONE row here; a date moved by the supplier
// is ONE edit here.
//
// The dates are not read by any runtime code today (every listed id is
// already forbidden as a default). They let a frozen-clock run compare an
// id's shutdown with its "now" (retiredOn below) and turn stricter once a
// date has passed.

export type RetiringOpenaiModel = {
  /** The model id exactly as OpenAI names it. */
  readonly id: string;
  /** The supplier's shutdown date, YYYY-MM-DD (UTC). */
  readonly shutdown: string;
};

export const RETIRING_OPENAI_MODELS: readonly RetiringOpenaiModel[] = Object.freeze([
  { id: "gpt-realtime", shutdown: "2027-01-20" },
  { id: "gpt-realtime-2", shutdown: "2027-06-01" },
  { id: "whisper-1", shutdown: "2027-02-26" },
  { id: "gpt-4o-transcribe", shutdown: "2027-02-26" },
  { id: "gpt-4o-mini-transcribe", shutdown: "2027-02-26" },
  { id: "gpt-4o-mini-transcribe-2025-12-15", shutdown: "2027-02-26" },
  { id: "gpt-4o-transcribe-diarize", shutdown: "2027-02-26" },
  // Text-to-speech (/v1/audio/speech): shutdown Jan 6, 2027 (notice Oct 1,
  // 2026). The web has no TTS literal; the worker's fallback TTS does.
  { id: "tts-1", shutdown: "2027-01-06" },
  { id: "tts-1-hd", shutdown: "2027-01-06" },
  { id: "gpt-4o-mini-tts", shutdown: "2027-01-06" },
  { id: "gpt-4o-mini-tts-2025-03-20", shutdown: "2027-01-06" },
  { id: "gpt-4o-mini-tts-2025-12-15", shutdown: "2027-01-06" },
]);

/** The listed ids (a new array). */
export function retiringOpenaiModelIds(): string[] {
  return RETIRING_OPENAI_MODELS.map((m) => m.id);
}

/** True when `id` is exactly a listed id (no trimming, no case folding). */
export function isRetiringOpenaiModel(id: unknown): boolean {
  return typeof id === "string" && RETIRING_OPENAI_MODELS.some((m) => m.id === id);
}

/** The listed ids whose shutdown date is on or before `now` (for a frozen-clock run). */
export function retiredOn(now: Date): string[] {
  return RETIRING_OPENAI_MODELS.filter((m) => Date.parse(`${m.shutdown}T00:00:00Z`) <= now.getTime()).map((m) => m.id);
}
