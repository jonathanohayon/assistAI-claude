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
//                                      can't speak the account's language; also
//                                      a CONNECTOR whose admin-pinned engine
//                                      (voice.engine ≠ "auto") CHANGED to one
//                                      that can't speak it (connectorEngineLanguageRefusal,
//                                      the connector POST / PATCH; "auto" follows
//                                      the account's engine, already guarded);
//   409 language_unsupported_by_engine the primaryLanguage CHANGED to one that
//       { language, connectorIds? }    a LIVE connector's admin-pinned engine
//                                      can't speak (`connectorIds` only for an
//                                      admin viewer, as the engine name).
// Only a CHANGE is checked: an unchanged re-send passes (even on a state
// stored before this rule; the call-time fallback covers it), an omitted
// field keeps its stored value. languageLock carries no language of its own
// (it locks the call to the primary language), so the hint is the voice
// profile's only language.

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { connectors } from "@/lib/db/schema";
import { runningModelOf, speaksOn } from "@/lib/engine-language-guard";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { decideInboundEngine, NO_ENGINE_ALERT, type DecideDeps } from "@/lib/engine-override-load";
import { effectiveRealtimeProvider, REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "@/lib/realtime-provider";
import { parseVoice, type Voice } from "@/lib/voice/contract";

/** A live connector whose engine an admin pinned (voice.engine ≠ "auto"). */
export type PinnedConnectorEngine = { id: string; engine: RealtimeProvider; model: string | null };

/** The save check's reads: the engine decision's, plus the account's pinned connectors (tests inject them). */
export type LanguageSaveDeps = DecideDeps & { pinnedConnectors?: (userId: string) => Promise<PinnedConnectorEngine[]> };

/** The account's LIVE connectors with an admin-pinned engine (explicit column picks). */
export async function loadPinnedConnectorEngines(userId: string): Promise<PinnedConnectorEngine[]> {
  const rows = await db
    .select({ id: connectors.id, voiceConfig: connectors.voiceConfig })
    .from(connectors)
    .where(and(eq(connectors.userId, userId), isNull(connectors.deletedAt)));
  const out: PinnedConnectorEngine[] = [];
  for (const r of rows) {
    if (r.voiceConfig == null) continue;
    const v = parseVoice(r.voiceConfig);
    if (!v.ok || v.value.engine === "auto") continue;
    out.push({ id: r.id, engine: v.value.engine, model: v.value.advanced.model });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** The model a pinned connector engine runs on: OpenAI = its own model, else the account's; Gemini / Grok = the worker's env model. */
const pinnedModel = (engine: RealtimeProvider, model: string | null, accountModel: string | null | undefined) =>
  runningModelOf(engine, (model ?? "").trim() || (accountModel ?? "").trim() || REALTIME_PROVIDER_MODEL.openai);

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
    | { error: "language_unsupported_by_engine"; language: string; engine?: string; connectorIds?: string[] }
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
  deps: LanguageSaveDeps = {},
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
  if (!speaksOn(decision.engine, decision.model, language, languages)) {
    if (engineChanged) {
      return { status: 409, body: { error: "engine_language_unsupported", language, engine: decision.engine, model: decision.model } };
    }
    return { status: 409, body: { error: "language_unsupported_by_engine", language, ...(isAdmin ? { engine: decision.engine } : {}) } };
  }
  // The account's engine speaks it: a live connector pinned to an engine that
  // doesn't would still put its calls on the language fallback → refused.
  if (!languageChanged) return null;
  const pinned = await (deps.pinnedConnectors ?? loadPinnedConnectorEngines)(userId);
  const mute = pinned.filter((c) => !speaksOn(c.engine, pinnedModel(c.engine, c.model, after.model), language, languages));
  if (!mute.length) return null;
  return { status: 409, body: { error: "language_unsupported_by_engine", language, ...(isAdmin ? { connectorIds: mute.map((c) => c.id) } : {}) } };
}

/**
 * The connector POST / PATCH check: the voice about to be stored pins an
 * engine (voice.engine ≠ "auto", admins only) that can't speak the account's
 * language → 409 engine_language_unsupported. "auto" is never refused; only a
 * CHANGE of the pinned engine / model is checked (an unchanged re-send passes,
 * an omitted voiceConfig keeps the stored one). `before` = the stored voice
 * (null on a create or a NULL voice_config).
 */
export async function connectorEngineLanguageRefusal(
  before: Voice | null,
  after: Voice | null,
  account: { primaryLanguage: string | null | undefined; model: string | null | undefined },
  deps: Pick<DecideDeps, "languages"> = {},
): Promise<LanguageSaveRefusal | null> {
  if (!after || after.engine === "auto") return null;
  const model = pinnedModel(after.engine, after.advanced.model, account.model);
  if (before && before.engine === after.engine && pinnedModel(before.engine, before.advanced.model, account.model) === model) return null;
  const language = langOf(account.primaryLanguage);
  const languages = await (deps.languages ?? (() => getEngineLanguages()))();
  if (speaksOn(after.engine, model, language, languages)) return null;
  return { status: 409, body: { error: "engine_language_unsupported", language, engine: after.engine, model } };
}
