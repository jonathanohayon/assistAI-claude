// « Voix et style » (voice module, mount): the block's LOCAL DRAFT, pure and
// client-safe. The slider rule is the PACKAGE's: tamara-voice/ui-core/scale
// (0.4.2's supplier-free entry: style keys only, no engine, no catalogue)
// editScale(styleVoice, key, stop, visibleControls) and scaleStateOf. The
// browser view (lib/voice/connector-voice-view.ts toBrowserView, type import
// only) carries no stored voice, only what each VISIBLE scale shows, so the
// draft rebuilds the style keys those scales show (seedStyleVoice: the stops,
// and the old preset they come from) and lets the package move them; the
// visible controls are the view's display.controls (the server's
// styleControls). The server applies the contract's own write on save.
//
//   - editDraftScale: the package's editScale on the visible controls, then
//     scaleStateOf for every visible scale;
//   - changeLanguage (#598): each call language is SERVED on its own engine
//     (view.byLanguage[lang]: its voices, its controls, its engineTag, the
//     equivalent of every voice there). A language change swaps the scales to
//     that engine's (a moved stop on a control the new engine does not show
//     is DROPPED), keeps the picked voice when offered there, else
//     pre-selects its equivalent (an unsaved change, « closest » line) or
//     clears it (« choose » line, nothing savable until a voice is picked);
//     back to the saved language with nothing else edited, the draft is clean;
//   - draftProfile: the whole profile on screen (the save AND the mic test send
//     editedProfile, the edited keys only):
//     tenant keys only, every HIDDEN key omitted (an omitted key keeps the
//     stored value): the style carries the visible scales only, the language
//     only when a language row exists.
import { DEFAULT_VOICE_STYLE, editScale, readStyleVoice, scaleStateOf, STYLE_MIDDLE_STOP, STYLE_PRESET_STOPS, type StyleVoice, type VoiceStyle, type VoiceStyleStops } from "tamara-voice/ui-core/scale";

import type { BrowserVoiceProfile, BrowserVoiceView, VoiceViewControl } from "@/lib/voice/connector-voice-view";
import { playableRate } from "./preview-playback";

export type StyleStop = 0 | 1 | 2 | 3 | 4;
type StyleKey = VoiceViewControl["key"];
type CallLanguage = NonNullable<BrowserVoiceProfile["language"]>["preferred"];

/** One scale as the draft shows it: the view's row, its stop and state from the draft. */
export type ShownScale = VoiceViewControl;

export type VoiceStyleDraft = {
  /** The voice the picker shows: a catalogue option id (the server's voiceChoice), "" = none listed. */
  pick: string;
  /** The voice the picker showed when the view was rendered (a changed pick is a choice). */
  savedPick: string;
  /** The effective call language (null = no language row). */
  language: CallLanguage | null;
  /** The visible scales, in the view's order. */
  scales: ShownScale[];
  /** The style keys the visible scales show (what the package's editScale moves); null = nothing editable. */
  styleVoice: StyleVoice | null;
  /** The pick was set by a language change (an equivalent, or cleared), not by the customer. */
  pickAuto: boolean;
  /** The line under « Voix » after a language change: the closest voice pre-selected, or choose one. */
  voiceNote: "closest" | "closestEngine" | "choose" | null;
  /** M3: the engine option differs from the saved one in this draft (the equivalent line then names the engine). */
  engineChanged?: boolean;
  /**
   * M3 (engine change, decision 6): the draft language is not spoken by the
   * chosen engine, so it was CLEARED (never silently swapped): « choose a
   * language » until one is picked; nothing savable meanwhile.
   */
  languageNote?: "choose" | "mismatch" | null;
};

/** What the screen shows for a call language (view.byLanguage[lang]); null = none (an older or unresolved view). */
export function languageEntry(view: BrowserVoiceView, lang: CallLanguage | null) {
  return lang ? (view.byLanguage?.[lang] ?? null) : null;
}

/** The controls a language's served engine shows (its stored stops); the view's own without an entry. */
export function controlsFor(view: BrowserVoiceView, lang: CallLanguage | null): VoiceViewControl[] {
  return languageEntry(view, lang)?.controls ?? view.display.controls;
}

/** The engineTag a save in that language sends (its served engine); the view's own without an entry. */
export function engineTagFor(view: BrowserVoiceView, lang: CallLanguage | null): string | null {
  return languageEntry(view, lang)?.engineTag ?? view.engineTag;
}

/** The language a call starts in: the stored preference when offered, else the view's default. */
export function effectiveLanguage(view: BrowserVoiceView): CallLanguage | null {
  const offered = view.display.languages;
  if (offered.length === 0) return null;
  const pref = view.profile?.language?.preferred;
  if (pref && offered.some((l) => l.code === pref)) return pref;
  return (offered.find((l) => l.isDefault) ?? offered[0]).code;
}

/** The style keys as a stored v2 voice (the package reads a stored voice: its version tag first). */
const asStored = (v: Partial<StyleVoice>) => ({ version: 2 as const, ...v });

/** The old presets a view's scales can come from (the default is never a preset). */
const PRESETS = (Object.keys(STYLE_PRESET_STOPS) as VoiceStyle[]).filter((p) => p !== DEFAULT_VOICE_STYLE);

/**
 * The style keys the visible scales show, rebuilt from the view alone:
 *   - EVERY visible scale from an old preset: the account is on that preset
 *     (any preset matching the shown stops gives the same visible result:
 *     hidden stops are never sent); a speed the preset does not carry is
 *     stored explicitly (preset mode allows it);
 *   - only some: kept preset markers (presetTone for warmth / emotion,
 *     presetSpeed for the speed), the other scales their own stops.
 * null = the package refuses the rebuilt keys (nothing editable).
 */
export function seedStyleVoice(controls: readonly VoiceViewControl[]): StyleVoice | null {
  const fromPreset = controls.filter((c) => c.fromPreset);
  const matching = (keys: readonly VoiceViewControl[]) => PRESETS.filter((p) => keys.every((c) => STYLE_PRESET_STOPS[p][c.key] === c.stop));
  const style: VoiceStyleStops = {};
  const keys: Partial<StyleVoice> = { sampleStyle: DEFAULT_VOICE_STYLE };
  if (fromPreset.length && fromPreset.length === controls.length) {
    const tone = fromPreset.filter((c) => c.key !== "speed");
    const preset = matching(fromPreset)[0] ?? matching(tone)[0] ?? null;
    if (preset) {
      keys.sampleStyle = preset;
      const speed = controls.find((c) => c.key === "speed");
      if (speed && speed.stop !== STYLE_PRESET_STOPS[preset].speed) style.speed = speed.stop as StyleStop;
    }
  } else {
    const tone = fromPreset.filter((c) => c.key !== "speed");
    const speed = fromPreset.find((c) => c.key === "speed");
    if (tone.length) keys.presetTone = matching(tone)[0];
    if (speed) keys.presetSpeed = matching([speed])[0];
    for (const c of controls) if (!c.fromPreset && c.stop !== STYLE_MIDDLE_STOP) style[c.key] = c.stop as StyleStop;
  }
  if (keys.sampleStyle === DEFAULT_VOICE_STYLE && !keys.presetTone && !keys.presetSpeed) {
    for (const c of controls) if (c.stop !== STYLE_MIDDLE_STOP) style[c.key] = c.stop as StyleStop;
  }
  const r = readStyleVoice(asStored({ ...keys, ...(Object.keys(style).length ? { style } : {}) }));
  return r.ok ? r.value : null;
}

/** A fresh draft = the saved view (after a render, a 200 or a 409's view). */
export function draftFromView(view: BrowserVoiceView, pick: string): VoiceStyleDraft {
  const language = effectiveLanguage(view);
  const controls = controlsFor(view, language);
  return { pick, savedPick: pick, language, scales: controls.map((c) => ({ ...c })), styleVoice: seedStyleVoice(controls), pickAuto: false, voiceNote: null };
}

/** The customer picks a voice (the picker): their choice, no line under « Voix ». */
export function pickVoice(draft: VoiceStyleDraft, id: string): VoiceStyleDraft {
  return { ...draft, pick: id, pickAuto: false, voiceNote: null };
}

const STYLE_ORDER: readonly StyleKey[] = ["speed", "warmth", "emotion"];

/**
 * The call language changes (#598, VP-decided): the scales become the new
 * language's engine's, the customer's moved stops replayed on the controls it
 * shows (the others DROPPED); the voice is kept when offered there, else its
 * equivalent is pre-selected (« closest »), else cleared (« choose »). Back to
 * the saved language, an automatic pick returns to the saved voice.
 */
export function changeLanguage(view: BrowserVoiceView, draft: VoiceStyleDraft, lang: CallLanguage): VoiceStyleDraft {
  if (lang === draft.language || !view.display.languages.some((l) => l.code === lang)) return draft;
  // The customer's moved stops (against the stored stops on the current language's engine).
  const before = new Map(controlsFor(view, draft.language).map((c) => [c.key, c.stop]));
  const moved = draft.scales.filter((sc) => before.has(sc.key) && before.get(sc.key) !== sc.stop).map((sc) => [sc.key, sc.stop] as const);
  const controls = controlsFor(view, lang);
  let next: VoiceStyleDraft = { ...draft, language: lang, scales: controls.map((c) => ({ ...c })), styleVoice: seedStyleVoice(controls) };
  const visible = new Set(controls.map((c) => c.key));
  for (const key of STYLE_ORDER) {
    const m = moved.find(([k]) => k === key);
    if (m && visible.has(key)) next = editDraftScale(view, next, key, m[1] as StyleStop);
  }
  next = { ...next, languageNote: null };
  // The voice.
  const saved = lang === effectiveLanguage(view);
  if (saved && draft.pickAuto) return { ...next, pick: draft.savedPick, pickAuto: false, voiceNote: null };
  return mapVoiceTo(languageEntry(view, lang), next, saved);
}

/**
 * THE voice rule of a change that offers another voice list (a language, #598,
 * or an engine, M3 decision 7): the picked voice kept when offered there;
 * else its equivalent pre-selected (an unsaved change, « closest »); else
 * cleared (« choose », nothing savable until a pick). `onSaved`: the list is
 * the saved one (the saved voice pre-selected again reads clean).
 */
export function mapVoiceTo(entry: { voices: readonly { id: string }[]; equivalentOf: Record<string, string | null> } | null, draft: VoiceStyleDraft, onSaved: boolean): VoiceStyleDraft {
  if (!entry) return draft;
  const offered = new Set(entry.voices.map((v) => v.id));
  if (draft.pick && offered.has(draft.pick)) return draft;
  const from = draft.pick || draft.savedPick;
  const eq = from ? (entry.equivalentOf[from] ?? null) : null;
  // The line follows its cause: an engine change (also when the language changed too) → the engine form.
  if (eq && offered.has(eq)) return { ...draft, pick: eq, pickAuto: true, voiceNote: onSaved && eq === draft.savedPick ? null : draft.engineChanged ? "closestEngine" : "closest" };
  return { ...draft, pick: "", pickAuto: true, voiceNote: "choose" };
}

/**
 * « Écouter »'s playback rate for what the screen shows (the voice itself
 * follows the draft: its pick, its language): the DRAFT language's entry
 * (the engine a call in it is served on; under M3 the view of the option on
 * screen), and the speed scale ON SCREEN: at its saved stop → the voice as
 * saved (`stored`), moved (unsaved) → `speed[stop]`, the same « moved » rule
 * as editedProfile. No rate served (not OpenAI-served, an older view) → 1.
 */
export function voxListenRate(view: BrowserVoiceView, draft: VoiceStyleDraft): number {
  const r = languageEntry(view, draft.language)?.listenRate;
  if (!r) return 1;
  const shown = draft.scales.find((s) => s.key === "speed")?.stop;
  const saved = controlsFor(view, draft.language).find((c) => c.key === "speed")?.stop;
  return playableRate(shown === undefined || shown === saved ? r.stored : r.speed[shown as StyleStop]);
}

export function shownScales(_view: BrowserVoiceView, draft: VoiceStyleDraft): ShownScale[] {
  return draft.scales;
}

/**
 * Moves one VISIBLE scale through the package's editScale (visibleControls =
 * the view's display.controls). A hidden key, a stop outside 0..4, no profile
 * or no engine, a refused edit: the draft is returned as it is.
 */
export function editDraftScale(view: BrowserVoiceView, draft: VoiceStyleDraft, key: StyleKey, stop: StyleStop): VoiceStyleDraft {
  if (!view.profile || !engineTagFor(view, draft.language) || !draft.styleVoice) return draft;
  const visible = controlsFor(view, draft.language).map((c) => c.key);
  const next = editScale(asStored(draft.styleVoice), key, stop, visible);
  if (!next) return draft;
  const scales = draft.scales.map((s) => {
    const st = scaleStateOf(next, s.key);
    return st ? { ...s, stop: st.stop, isDefault: st.isDefault, fromPreset: st.fromPreset } : s;
  });
  return { ...draft, scales, styleVoice: next };
}

/**
 * The whole profile the draft shows (the mic test's, later): the browser's
 * tenant keys voiceId, style (visible scales), language { preferred }; never
 * the engine nor the model (they travel as the view's opaque engineTag).
 */
export function draftProfile(view: BrowserVoiceView, draft: VoiceStyleDraft): BrowserVoiceProfile | null {
  const p = view.profile;
  if (!p) return null;
  const out: BrowserVoiceProfile = { voiceId: draft.pick && draft.pick !== draft.savedPick ? draft.pick : p.voiceId };
  if (draft.scales.length) {
    const style: NonNullable<BrowserVoiceProfile["style"]> = {};
    for (const s of draft.scales) style[s.key] = s.stop as StyleStop;
    out.style = style;
  }
  if (draft.language && view.display.languages.length) out.language = { preferred: draft.language };
  return out;
}

/** The PATCH profile: only the keys the customer EDITED (an omitted key keeps the stored value). */
export type VoiceEditProfile = Partial<BrowserVoiceProfile>;

/**
 * What the customer EDITED in this draft, and nothing else:
 *   - voiceId: only when another voice was picked, and then the picked
 *     CATALOGUE id from the offered list (never the stored voice name);
 *   - style: only the visible scales whose stop moved (a hidden key never);
 *   - language: only when the language row exists and the choice changed.
 */
export function editedProfile(view: BrowserVoiceView, draft: VoiceStyleDraft): VoiceEditProfile | null {
  if (!view.profile) return null;
  const out: VoiceEditProfile = {};
  if (draft.pick && draft.pick !== draft.savedPick) out.voiceId = draft.pick;
  const saved = new Map(controlsFor(view, draft.language).map((c) => [c.key, c.stop]));
  const style: NonNullable<BrowserVoiceProfile["style"]> = {};
  for (const s of draft.scales) if (saved.has(s.key) && saved.get(s.key) !== s.stop) style[s.key] = s.stop as StyleStop;
  if (Object.keys(style).length) out.style = style;
  // Against the STORED preference when there is one (a legacy stored language outside the offered list
  // reads as no preference otherwise, and a pick of the default would never be sent).
  const savedLanguage = view.profile?.language?.preferred ?? effectiveLanguage(view);
  if (view.display.languages.length && draft.language && draft.language !== savedLanguage) out.language = { preferred: draft.language };
  return out;
}

/** The PATCH body: EXACTLY { profile, engineTag, ifMatch }, the profile holding the edited keys only. */
export type VoiceSaveBody = { profile: VoiceEditProfile; engineTag: string; ifMatch: string };

/**
 * null = nothing to send: no profile, nothing edited, no resolved engine (the
 * route needs an engineTag string), or a language changed with NO voice
 * picked for it (« choose »). The engineTag is the DRAFT language's.
 */
export function saveBody(view: BrowserVoiceView, draft: VoiceStyleDraft): VoiceSaveBody | null {
  const engineTag = engineTagFor(view, draft.language);
  if (!engineTag) return null;
  // A language row with no language chosen (M3 decision 6): nothing savable.
  if (view.display.languages.length && !draft.language) return null;
  if (draft.pickAuto && !draft.pick) return null;
  const profile = editedProfile(view, draft);
  return profile && Object.keys(profile).length ? { profile, engineTag, ifMatch: view.ifMatch } : null;
}

/** A language changed and no voice is picked for it: the save stays disabled (never an error after a click). */
export function needsVoice(draft: VoiceStyleDraft): boolean {
  return draft.pickAuto && !draft.pick;
}

/** Something was edited (drives the save button, « Modifications non enregistrées » and the leave warning). */
export function draftDirty(view: BrowserVoiceView, draft: VoiceStyleDraft): boolean {
  return saveBody(view, draft) !== null || needsVoice(draft) || draft.languageNote === "choose";
}
