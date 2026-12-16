// The language rule of ONE call (voice v2, item 4), from what the call path
// SERVES: the persona's spoken list, else the served engine's languages
// (GPT-Live: its own list), and the admin's language lock. Pure. SERVER-ONLY.

import { defaultEngineLanguages, engineLanguagesFor, type EngineLanguages } from "@/lib/engine-languages";
import { GPT_LIVE, gptLiveLanguages } from "@/lib/gpt-live";
import { supportedCallLanguages, type CallLanguageRule } from "@/lib/persona/languages";

export function servedLanguageRule(i: {
  /** The call's ONE language. */
  primary: string;
  /** The call's spoken list (lib/persona/languages.ts callSpokenLanguages). */
  spoken: readonly string[];
  /** The served realtimeProvider, "openai_live" included. */
  engine: string;
  model: string | null | undefined;
  /** The engine × language table the guard read; absent (guard failed) → the defaults. */
  table?: EngineLanguages;
  lock: boolean;
}): CallLanguageRule {
  const engineLanguages = i.engine === GPT_LIVE ? gptLiveLanguages() : engineLanguagesFor(i.engine, i.model, i.table ?? defaultEngineLanguages());
  return { supported: supportedCallLanguages(i.primary, i.spoken, engineLanguages), lock: i.lock };
}
