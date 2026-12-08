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
//   - draftProfile: the whole profile on screen (the save AND the mic test send
//     editedProfile, the edited keys only):
//     tenant keys only, every HIDDEN key omitted (an omitted key keeps the
//     stored value): the style carries the visible scales only, the language
//     only when a language row exists.
import { DEFAULT_VOICE_STYLE, editScale, readStyleVoice, scaleStateOf, STYLE_MIDDLE_STOP, STYLE_PRESET_STOPS, type StyleVoice, type VoiceStyle, type VoiceStyleStops } from "tamara-voice/ui-core/scale";

import type { BrowserVoiceProfile, BrowserVoiceView, VoiceViewControl } from "@/lib/voice/connector-voice-view";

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
};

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
  return { pick, savedPick: pick, language: effectiveLanguage(view), scales: view.display.controls.map((c) => ({ ...c })), styleVoice: seedStyleVoice(view.display.controls) };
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
  if (!view.profile || !view.engineTag || !draft.styleVoice) return draft;
  const visible = view.display.controls.map((c) => c.key);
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
  const saved = new Map(view.display.controls.map((c) => [c.key, c.stop]));
  const style: NonNullable<BrowserVoiceProfile["style"]> = {};
  for (const s of draft.scales) if (saved.has(s.key) && saved.get(s.key) !== s.stop) style[s.key] = s.stop as StyleStop;
  if (Object.keys(style).length) out.style = style;
  if (view.display.languages.length && draft.language && draft.language !== effectiveLanguage(view)) out.language = { preferred: draft.language };
  return out;
}

/** The PATCH body: EXACTLY { profile, engineTag, ifMatch }, the profile holding the edited keys only. */
export type VoiceSaveBody = { profile: VoiceEditProfile; engineTag: string; ifMatch: string };

/** null = nothing to send (no profile, nothing edited, or no resolved engine: the route needs an engineTag string). */
export function saveBody(view: BrowserVoiceView, draft: VoiceStyleDraft): VoiceSaveBody | null {
  if (!view.engineTag) return null;
  const profile = editedProfile(view, draft);
  return profile && Object.keys(profile).length ? { profile, engineTag: view.engineTag, ifMatch: view.ifMatch } : null;
}

/** Something was edited (drives the save button, « Modifications non enregistrées » and the leave warning). */
export function draftDirty(view: BrowserVoiceView, draft: VoiceStyleDraft): boolean {
  return saveBody(view, draft) !== null;
}
