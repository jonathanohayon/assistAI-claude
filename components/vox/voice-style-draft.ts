// « Voix et style » (voice module, mount): the block's LOCAL DRAFT, pure and
// client-safe. It imports NOTHING from tamara-voice (the package's modules
// name the engines and their models; a tenant's browser bundle must not):
// the server's view (lib/voice/connector-voice-view.ts, type import only)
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
//   - draftProfile: the profile the block sends (and the mic test will send):
//     tenant keys only, every HIDDEN key omitted (an omitted key keeps the
//     stored value): the style carries the visible scales only, the language
//     only when a language row exists.
import type { ConnectorVoiceView, TenantVoiceProfile, VoiceViewControl } from "@/lib/voice/connector-voice-view";

export type StyleStop = 0 | 1 | 2 | 3 | 4;
type StyleKey = VoiceViewControl["key"];
type CallLanguage = NonNullable<TenantVoiceProfile["language"]>["preferred"];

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
export function effectiveLanguage(view: ConnectorVoiceView): CallLanguage | null {
  const offered = view.display.languages;
  if (offered.length === 0) return null;
  const pref = view.profile?.language?.preferred;
  if (pref && offered.some((l) => l.code === pref)) return pref;
  return (offered.find((l) => l.isDefault) ?? offered[0]).code;
}

/** A fresh draft = the saved view (after a render, a 200 or a 409's view). */
export function draftFromView(view: ConnectorVoiceView, pick: string): VoiceStyleDraft {
  return { pick, savedPick: pick, language: effectiveLanguage(view), scales: view.display.controls.map((c) => ({ ...c })) };
}

export function shownScales(_view: ConnectorVoiceView, draft: VoiceStyleDraft): ShownScale[] {
  return draft.scales;
}

const TONE: readonly StyleKey[] = ["warmth", "emotion"];
const own = (s: ShownScale, stop: number): ShownScale => ({ ...s, stop, isDefault: stop === MIDDLE, fromPreset: false });

/**
 * Moves one VISIBLE scale (editScale's stop logic on the visible scales). A
 * hidden key, a stop outside 0..4, no profile or no engine: refused, the
 * draft is returned as it is. A stop equal to what the scale shows: no edit.
 */
export function editDraftScale(view: ConnectorVoiceView, draft: VoiceStyleDraft, key: StyleKey, stop: StyleStop): VoiceStyleDraft {
  if (!view.profile || !view.engine) return draft;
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
 * The profile the block sends (and the mic test will send): the tenant keys
 * voiceId, style, language { preferred }, engine, model.
 *   - voiceId: the stored one, unless the picker changed: then the picked
 *     catalogue id (the server resolves it, as the connector PATCH does);
 *   - style: one stop per VISIBLE scale (a stop equal to what the scale
 *     showed is no edit on the server); a hidden key is never sent;
 *   - language: only when a language row exists.
 */
export function draftProfile(view: ConnectorVoiceView, draft: VoiceStyleDraft): TenantVoiceProfile | null {
  const p = view.profile;
  if (!p) return null;
  const out: TenantVoiceProfile = { voiceId: draft.pick && draft.pick !== draft.savedPick ? draft.pick : p.voiceId, engine: p.engine, model: p.model };
  if (draft.scales.length) {
    const style: NonNullable<TenantVoiceProfile["style"]> = {};
    for (const s of draft.scales) style[s.key] = s.stop as StyleStop;
    out.style = style;
  }
  if (draft.language && view.display.languages.length) out.language = { preferred: draft.language };
  return out;
}

/** The PATCH body: EXACTLY { profile, engine, ifMatch }. */
export type VoiceSaveBody = { profile: TenantVoiceProfile; engine: ConnectorVoiceView["engine"]; ifMatch: string };

export function saveBody(view: ConnectorVoiceView, draft: VoiceStyleDraft): VoiceSaveBody | null {
  const profile = draftProfile(view, draft);
  return profile ? { profile, engine: view.engine, ifMatch: view.ifMatch } : null;
}

/** The draft differs from the saved view (drives « Modifications non enregistrées » and the leave warning). */
export function draftDirty(view: ConnectorVoiceView, draft: VoiceStyleDraft): boolean {
  const saved = draftFromView(view, draft.savedPick);
  return JSON.stringify(draftProfile(view, draft)) !== JSON.stringify(draftProfile(view, saved));
}
