// ENGINE × LANGUAGE guard (VP rule, binding): a call never runs on an engine
// that does not speak the account's language. PURE and CLIENT-SAFE (no
// lib/db, no env, no voice catalogue): the decision only. The call-time I/O
// (table read, admin alert, fail-open) lives in
// lib/engine-language-guard-load.ts; the voice remapping in
// lib/voice/language-fallback-voice.ts.
//
// "Speaks" = listed for that engine (and model) in OUR table
// (lib/engine-languages.ts, admin-editable). Unknown / missing = NOT spoken.
//
// THE FIXED FALLBACK ORDER (documented, never configurable per account):
//   1. openai  — the call's own OpenAI model (the account's served model on
//                inbound, the env model on sales), then OpenAI's default
//                model (the supplier's latest offered one, passed in by the
//                server caller: lib/openai-latest-model.ts) if different;
//   2. gemini  — the worker's env model (gemini-3.8-live);
//   3. xai     — the worker's env model (grok-voice-3.0).
// The first candidate that (a) is not the engine/model the call already
// runs on, (b) the worker honours for this product (lib/engine-resolve.ts
// honouredOptions: sales = OpenAI only), and (c) speaks the language, wins.
// No candidate → the call keeps today's engine (never a failed call) and the
// admins are alerted (`kind: "none"`).
//
// When the engine the call resolves to speaks the language → `kind:
// "speaks"` and the caller changes NOTHING (the payload is byte-identical).

import { engineSpeaks, type EngineLanguages } from "./engine-languages";
import { isHonoured, type HonouredOptions } from "./engine-resolve";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "./realtime-provider";

/** The fixed engine order of the language fallback. */
export const LANGUAGE_FALLBACK_ORDER: readonly RealtimeProvider[] = ["openai", "gemini", "xai"];

/** The skipped engine, reported like the override's `ignored` (reason "language"). */
export type LanguageIgnored = {
  reason: "language";
  wanted: { engine: RealtimeProvider; model: string };
};

export type LanguageGuard =
  /** The resolved engine speaks the language: nothing changes. */
  | { kind: "speaks" }
  /** The call moves to this engine/model (the first of the fixed order that speaks). */
  | { kind: "fallback"; engine: RealtimeProvider; model: string; ignored: LanguageIgnored }
  /** No engine of the order speaks it: today's engine is kept (never a failed call). */
  | { kind: "none"; ignored: LanguageIgnored };

export type LanguageGuardInput = {
  /** The engine the call resolved to (after the account's choice, the overrides). */
  engine: RealtimeProvider;
  /** The model it runs on: OpenAI = the served model; Gemini / Grok = the worker's env model. */
  model: string;
  /** The OpenAI model the call would serve on OpenAI (inbound: the account's model column; sales: the env model). */
  openaiModel: string;
  /**
   * OpenAI's default model, the fallback's second OpenAI candidate: the
   * supplier's latest offered model (server callers: defaultOpenaiModel()).
   */
  openaiDefaultModel: string;
  /** The account's language (inbound: primaryLanguage; sales: the agent's). */
  language: string;
  languages: EngineLanguages;
  honoured: HonouredOptions;
};

/** The model an engine really runs on: Gemini / Grok = the worker's env model. */
export function runningModelOf(engine: RealtimeProvider, model: string): string {
  return engine === "openai" ? model : REALTIME_PROVIDER_MODEL[engine];
}

/** The candidates of the fixed order, in order: (engine, model). `openaiDefaultModel` = OpenAI's default (the latest offered). */
export function fallbackCandidates(openaiModel: string, openaiDefaultModel: string): Array<{ engine: RealtimeProvider; model: string }> {
  const out: Array<{ engine: RealtimeProvider; model: string }> = [];
  for (const engine of LANGUAGE_FALLBACK_ORDER) {
    if (engine === "openai") {
      const models = [...new Set([openaiModel.trim() || openaiDefaultModel, openaiDefaultModel])];
      for (const model of models) out.push({ engine, model });
    } else {
      out.push({ engine, model: REALTIME_PROVIDER_MODEL[engine] });
    }
  }
  return out;
}

export function languageGuard(input: LanguageGuardInput): LanguageGuard {
  const { engine, language, languages, honoured } = input;
  const model = runningModelOf(engine, input.model);
  if (engineSpeaks(engine, model, language, languages)) return { kind: "speaks" };
  const ignored: LanguageIgnored = { reason: "language", wanted: { engine, model } };
  for (const c of fallbackCandidates(input.openaiModel, input.openaiDefaultModel)) {
    if (c.engine === engine && c.model === model) continue;
    // Gemini / Grok run their env model only: asked as "the engine's default".
    if (!isHonoured(honoured, c.engine, c.engine === "openai" ? c.model : null)) continue;
    if (!engineSpeaks(c.engine, c.model, language, languages)) continue;
    return { kind: "fallback", engine: c.engine, model: c.model, ignored };
  }
  return { kind: "none", ignored };
}

/**
 * Does the engine/model speak the language? The save-time check
 * (lib/engine-language-save.ts) and wouldFallBack use this same predicate.
 */
export function speaksOn(engine: RealtimeProvider, model: string, language: string, languages: EngineLanguages): boolean {
  return engineSpeaks(engine, runningModelOf(engine, model), language, languages);
}
