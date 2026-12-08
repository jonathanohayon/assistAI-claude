// « Voix et style » (voice module, mount): the block's LOCAL DRAFT, pure and
// client-safe. It imports NOTHING from tamara-voice (the package's modules
// name the engines and their models; a tenant's browser bundle must not):
// the server's view (lib/voice/connector-voice-view.ts, type import only)
// (toBrowserView: no engine, no model, the pair as an opaque engineTag)
// already carries what each visible scale shows, so the draft needs only
// the stop logic of ui-core editScale on VISIBLE scales, below; the server
// applies the contract's own write (applyTenantVoiceEdit / mergeVoiceV2) on
// save. scripts/tests/vox-voice-style-block.test.ts proves editDraftScale
// equal to editScale + scaleState on every visible scale, for every old
// preset, viewer, engine, key and stop.
//
//   - editDraftScale: the edited scale takes the stop; the preset rule (the
//     first edit on an old preset writes every shown stop and drops the
//     preset) leaves the other scales' stops as shown and ends their
//     « from the preset » state; a warmth / emotion edit ends a kept preset
//     tone on the other one;
//   - draftProfile: the whole profile on screen (the save AND the mic test send
//     editedProfile, the edited keys only):
//     tenant keys only, every HIDDEN key omitted (an omitted key keeps the
//     stored value): the style carries the visible scales only, the language
//     only when a language row exists.
import type { BrowserVoiceProfile, BrowserVoiceView, VoiceViewControl } from "@/lib/voice/connector-voice-view";

export type StyleStop = 0 | 1 | 2 | 3 | 4;
type StyleKey = VoiceViewControl["key"];
type CallLanguage = NonNullable<BrowserVoiceProfile["language"]>["preferred"];

/** The middle stop: today's behaviour, « par défaut » when not from a preset. */
const MIDDLE = 2;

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
};

/** The language a call starts in: the stored preference when offered, else the view's default. */
export function effectiveLanguage(view: BrowserVoiceView): CallLanguage | null {
  const offered = view.display.languages;
  if (offered.length === 0) return null;
  const pref = view.profile?.language?.preferred;
  if (pref && offered.some((l) => l.code === pref)) return pref;
  return (offered.find((l) => l.isDefault) ?? offered[0]).code;
}

/** A fresh draft = the saved view (after a render, a 200 or a 409's view). */
export function draftFromView(view: BrowserVoiceView, pick: string): VoiceStyleDraft {
  return { pick, savedPick: pick, language: effectiveLanguage(view), scales: view.display.controls.map((c) => ({ ...c })) };
}

export function shownScales(_view: BrowserVoiceView, draft: VoiceStyleDraft): ShownScale[] {
  return draft.scales;
}

const TONE: readonly StyleKey[] = ["warmth", "emotion"];
const own = (s: ShownScale, stop: number): ShownScale => ({ ...s, stop, isDefault: stop === MIDDLE, fromPreset: false });

/**
 * Moves one VISIBLE scale (editScale's stop logic on the visible scales). A
 * hidden key, a stop outside 0..4, no profile or no engine: refused, the
 * draft is returned as it is. A stop equal to what the scale shows: no edit.
 */
export function editDraftScale(view: BrowserVoiceView, draft: VoiceStyleDraft, key: StyleKey, stop: StyleStop): VoiceStyleDraft {
  if (!view.profile || !view.engineTag) return draft;
  if (!Number.isInteger(stop) || stop < 0 || stop > 4) return draft;
  const target = draft.scales.find((s) => s.key === key);
  if (!target || target.stop === stop) return draft;
  // Every visible scale still on the old preset: the preset rule drops it for all of them.
  const presetMode = draft.scales.every((s) => s.fromPreset);
  const scales = draft.scales.map((s) => {
    if (s.key === key) return own(s, stop);
    if (s.fromPreset && (presetMode || (TONE.includes(key) && TONE.includes(s.key)))) return own(s, s.stop);
    return s;
  });
  return { ...draft, scales };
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
