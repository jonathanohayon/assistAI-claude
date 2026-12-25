// M3: what an ENGINE change does to « Voix et style ». Pure,
// client-safe; it REUSES the block's own rules (voice-style-draft.ts):
//   - the screen for the chosen option is that option's byLanguage
//     (byOption[key], today's shape), its languages the option's own;
//   - decision 7: the picked voice kept when offered there, else its
//     equivalent PRE-SELECTED (« Voix équivalente… »), else cleared and
//     nothing savable: mapVoiceTo, the same rule as a language change;
//   - the controls swap (a moved stop on a control the option hides is dropped);
//   - decision 6: a draft language the option does not speak is CLEARED
//     (never silently swapped): « Choisissez une langue pour ce moteur. »,
//     nothing savable until a language is picked (then the language change
//     rule applies).
// Never a silent reset: every change shows as an unsaved edit or a line.
import type { BrowserVoiceView, VoiceViewControl } from "@/lib/voice/connector-voice-view";

import { optionLanguages, type ByOption, type EngineChoice, type OptionKey } from "./engine-choice";
import { controlsFor, draftFromView, editDraftScale, editedProfile, effectiveLanguage, engineTagFor, mapVoiceTo, needsVoice, seedStyleVoice, type StyleStop, type VoiceEditProfile, type VoiceStyleDraft } from "./voice-style-draft";

export type EngineState = {
  /** The option on screen ("auto" = as the account). */
  option: "auto" | OptionKey;
  /** The option saved for the agent. */
  savedOption: "auto" | OptionKey;
  draft: VoiceStyleDraft;
};

/** The block's view for an option: its byLanguage, its languages; the base view itself for the saved option. */
export function viewForOption(base: BrowserVoiceView, choice: EngineChoice, byOption: ByOption, key: "auto" | OptionKey, savedOption: "auto" | OptionKey): BrowserVoiceView {
  if (key === savedOption) return base;
  const byLanguage = (byOption[key]?.byLanguage ?? {}) as Partial<Record<string, NonNullable<BrowserVoiceView["byLanguage"][keyof BrowserVoiceView["byLanguage"]]>>>;
  // « Comme le compte » keeps the account's language fallback (every language its byLanguage serves); an
  // explicit option offers ONLY its own languages (no fallback).
  const speaks = key === "auto" ? Object.keys(byLanguage) : optionLanguages(choice, key).filter((l) => byLanguage[l]);
  const baseDefault = base.display.languages.find((l) => l.isDefault)?.code;
  const def = speaks.find((l) => l === baseDefault) ?? speaks[0] ?? null;
  const first = speaks.length ? byLanguage[speaks[0]] : undefined;
  return {
    ...base,
    engineTag: first?.engineTag ?? null,
    display: { controls: [] as VoiceViewControl[], languages: speaks.map((code) => ({ code: code as never, isDefault: code === def })) },
    byLanguage: byLanguage as BrowserVoiceView["byLanguage"],
  };
}

const STYLE_ORDER = ["speed", "warmth", "emotion"] as const;

/**
 * The screen at LOAD. The legacy case (engineChoice.storedMismatch): the saved
 * explicit option shown, the language EMPTY (languageNote "mismatch": the
 * stored language isn't offered by that engine), nothing savable, nothing
 * rewritten (no unsaved marker until the customer acts).
 */
export function initialEngineState(base: BrowserVoiceView, choice: EngineChoice, pick: string): EngineState {
  const draft = draftFromView(base, pick);
  const st: EngineState = { option: choice.current, savedOption: choice.current, draft };
  if (!choice.storedMismatch) return st;
  return { ...st, draft: { ...draft, language: null, languageNote: "mismatch", scales: [], styleVoice: null } };
}

/** The engine select changes (decisions 6-7). */
export function changeEngine(base: BrowserVoiceView, choice: EngineChoice, byOption: ByOption, state: EngineState, key: "auto" | OptionKey): EngineState {
  if (key === state.option) return state;
  const from = viewForOption(base, choice, byOption, state.option, state.savedOption);
  const to = viewForOption(base, choice, byOption, key, state.savedOption);
  const d = { ...state.draft, engineChanged: key !== state.savedOption };
  // Legacy: the stored language comes back on an option that speaks it (« Comme le compte »: the fallback applies again).
  const lang = d.language ?? (d.languageNote === "mismatch" ? ((choice.storedMismatch?.language ?? null) as VoiceStyleDraft["language"]) : null);
  if (!lang || !to.display.languages.some((l) => l.code === lang)) {
    if (d.languageNote === "mismatch" && key === state.savedOption) return { ...state, option: key, draft: { ...d, engineChanged: false } };
    // Decision 6: the language is cleared, never swapped; the voice waits for a language.
    return { ...state, option: key, draft: { ...d, language: null, languageNote: "choose", scales: [], styleVoice: null, voiceNote: null } };
  }
  // The customer's moved stops (against the stored stops on the previous option), replayed where shown.
  const before = new Map(controlsFor(from, lang).map((c) => [c.key, c.stop]));
  const moved = d.scales.filter((s) => before.has(s.key) && before.get(s.key) !== s.stop).map((s) => [s.key, s.stop] as const);
  const controls = controlsFor(to, lang);
  let next: VoiceStyleDraft = { ...d, language: lang, scales: controls.map((c) => ({ ...c })), styleVoice: seedStyleVoice(controls), languageNote: null };
  const shown = new Set(controls.map((c) => c.key));
  for (const k of STYLE_ORDER) {
    const m = moved.find(([x]) => x === k);
    if (m && shown.has(k)) next = editDraftScale(to, next, k, m[1] as StyleStop);
  }
  const onSaved = key === state.savedOption && lang === effectiveLanguage(to);
  if (onSaved && next.pickAuto) next = { ...next, pick: next.savedPick, pickAuto: false, voiceNote: null };
  // The saved option shows the base view, whose table does not know the other options' voices: its byOption entry does.
  const entry = to.byLanguage?.[lang];
  const known = entry && { ...entry, equivalentOf: { ...byOption[key]?.byLanguage?.[lang]?.equivalentOf, ...entry.equivalentOf } };
  next = mapVoiceTo(known ?? null, next, onSaved);
  return { ...state, option: key, draft: next };
}

/** The PATCH body with the engine: { profile, engineTag, ifMatch, engineOption? } (engineOption omitted = unchanged). */
export type EngineSaveBody = { profile: VoiceEditProfile; engineTag: string; ifMatch: string; engineOption?: "auto" | OptionKey };

/**
 * What a CHANGE of engine sends for the voice: a named engine always gets the voice on screen, even the saved one kept
 * as it is (the server takes a named engine only with its voice, and never guesses one: engineOptionEdit).
 */
export function engineChangeProfile(profile: VoiceEditProfile, state: EngineState): VoiceEditProfile {
  const named = state.option !== state.savedOption && state.option !== "auto";
  return named && state.draft.pick ? { ...profile, voiceId: state.draft.pick } : profile;
}

/** null = nothing savable: no language picked (decision 6), no voice picked (decision 7), nothing edited. */
export function engineSaveBody(base: BrowserVoiceView, choice: EngineChoice, byOption: ByOption, state: EngineState): EngineSaveBody | null {
  const view = viewForOption(base, choice, byOption, state.option, state.savedOption);
  const d = state.draft;
  if (!d.language || needsVoice(d)) return null;
  const engineTag = engineTagFor(view, d.language);
  if (!engineTag || !view.profile) return null;
  const profile = engineChangeProfile(editedProfile(view, d) ?? {}, state);
  const changed = state.option !== state.savedOption;
  if (!changed && !Object.keys(profile).length) return null;
  return { profile, engineTag, ifMatch: view.ifMatch, ...(changed ? { engineOption: state.option } : {}) };
}
