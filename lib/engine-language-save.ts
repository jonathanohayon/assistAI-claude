// ENGINE × LANGUAGE guard at SAVE time (VP rule, binding): a save that would
// put the account on an engine that can't speak its language is REFUSED with
// a clear code, never silently reset. SERVER-ONLY (the engine decision and
// the table read). Shared by PUT /api/dashboard/config (tenant + an admin on
// their own account), PUT /api/admin/configs/[userId] and
// POST /api/onboarding/profile.
//
// The codes:
//   400 voice_language_mismatch        the voice profile's language
//       { language, primaryLanguage }  (voiceProfile.languageHint, the one
//                                      the lock keeps the call in) CHANGED to
//                                      a value that is neither "auto" nor the
//                                      account's primary language;
//   409 language_unsupported_by_engine the primaryLanguage CHANGED to a
//       { language, engine? }          language the account's EFFECTIVE engine
//                                      (decideInboundEngine: the account's
//                                      choice, the product override) can't
//                                      speak. `engine` only for an admin
//                                      viewer: a tenant never sees an engine name;
//   409 engine_language_unsupported    an admin engine choice (realtimeProvider
//       { language, engine, model }    or model CHANGED) whose effective engine
//                                      can't speak the account's language.
// Only a CHANGE is checked: an unchanged re-send passes (even on a state
// stored before this rule; the call-time fallback covers it), an omitted
// field keeps its stored value. languageLock carries no language of its own
// (it locks the call to the primary language), so the hint is the voice
// profile's only language.

import { speaksOn } from "@/lib/engine-language-guard";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { decideInboundEngine, NO_ENGINE_ALERT, type DecideDeps } from "@/lib/engine-override-load";
import { effectiveRealtimeProvider } from "@/lib/realtime-provider";

/** The account columns the check compares, before and after the save. */
export type LanguageSaveState = {
  realtimeProvider: string | null | undefined;
  model: string | null | undefined;
  primaryLanguage: string | null | undefined;
  /** agent_configs.voice_profile (raw jsonb; null = the defaults). */
  voiceProfile: unknown;
};

export type LanguageSaveRefusal = {
  status: 400 | 409;
  body:
    | { error: "voice_language_mismatch"; language: string; primaryLanguage: string }
    | { error: "language_unsupported_by_engine"; language: string; engine?: string }
    | { error: "engine_language_unsupported"; language: string; engine: string; model: string };
};

/** The voice profile's language hint ("auto" when unset / unreadable). */
export function languageHintOf(voiceProfile: unknown): string {
  const h = voiceProfile && typeof voiceProfile === "object" ? (voiceProfile as { languageHint?: unknown }).languageHint : undefined;
  return typeof h === "string" && h ? h : "auto";
}

const langOf = (l: string | null | undefined) => l || "fr";

/** The pure hint rule: a CHANGED hint must be "auto" or the primary language. */
export function voiceLanguageMismatch(before: LanguageSaveState, after: LanguageSaveState): LanguageSaveRefusal | null {
  const hint = languageHintOf(after.voiceProfile);
  if (hint === languageHintOf(before.voiceProfile)) return null;
  const primary = langOf(after.primaryLanguage);
  if (hint === "auto" || hint === primary) return null;
  return { status: 400, body: { error: "voice_language_mismatch", language: hint, primaryLanguage: primary } };
}

/** The merged state after a save: a column in `updates` wins, else the stored one. */
export function stateAfter(before: LanguageSaveState, updates: Record<string, unknown>): LanguageSaveState {
  const pick = <K extends keyof LanguageSaveState>(k: K): LanguageSaveState[K] =>
    (Object.prototype.hasOwnProperty.call(updates, k) ? updates[k] : before[k]) as LanguageSaveState[K];
  return {
    realtimeProvider: pick("realtimeProvider"),
    model: pick("model"),
    primaryLanguage: pick("primaryLanguage"),
    voiceProfile: pick("voiceProfile"),
  };
}

/**
 * The refusal for this save, or null (the save goes on). `isAdmin` = the
 * VIEWER is an admin (an engine name is shown only then). `deps` = the
 * engine decision's reads (tests inject them).
 */
export async function engineLanguageSaveRefusal(
  userId: string,
  before: LanguageSaveState,
  after: LanguageSaveState,
  isAdmin: boolean,
  deps: DecideDeps = {},
): Promise<LanguageSaveRefusal | null> {
  const mismatch = voiceLanguageMismatch(before, after);
  if (mismatch) return mismatch;
  const language = langOf(after.primaryLanguage);
  const languageChanged = language !== langOf(before.primaryLanguage);
  const engineChanged =
    effectiveRealtimeProvider(before.realtimeProvider) !== effectiveRealtimeProvider(after.realtimeProvider) ||
    (before.model ?? "").trim() !== (after.model ?? "").trim();
  if (!languageChanged && !engineChanged) return null;
  // The account's EFFECTIVE engine after the save: the SAME decision as the call.
  const { decision } = await decideInboundEngine(
    userId,
    { realtimeProvider: after.realtimeProvider, model: after.model, primaryLanguage: language },
    NO_ENGINE_ALERT,
    deps,
  );
  const languages = await (deps.languages ?? (() => getEngineLanguages()))();
  if (speaksOn(decision.engine, decision.model, language, languages)) return null;
  if (engineChanged) {
    return { status: 409, body: { error: "engine_language_unsupported", language, engine: decision.engine, model: decision.model } };
  }
  return { status: 409, body: { error: "language_unsupported_by_engine", language, ...(isAdmin ? { engine: decision.engine } : {}) } };
}
