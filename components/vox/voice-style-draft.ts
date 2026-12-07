// « Voix et style » (voice module, mount): the block's LOCAL DRAFT, pure and
// client-safe. Everything it shows comes from the server's view
// (lib/voice/connector-voice-view.ts loadConnectorVoiceView, type import only);
// every slider edit goes through ui-core editScale (tamara-voice), the ONE
// owner of the preset rule (the first edit of an old preset writes all three
// stops and drops the preset). Nothing here re-implements that rule.
//
//   - seedVoice: a v2 voice rebuilt from the view ALONE (its tenant profile +
//     the stops the visible scales show + the preset they come from), so
//     editScale sees what the screen shows. No admin value travels: the
//     other keys are the contract's defaults and never leave the browser;
//   - openedFromView: the rollout gate as the server applied it (a tenant's
//     warmth / emotion row exists only when opened), so editScale's
//     visibleControls equal the rows on screen;
//   - draftProfile: the profile the block sends (and the mic test will send):
//     tenant keys only, every HIDDEN key omitted (an omitted key keeps the
//     stored value): the style carries the visible scales only, the language
//     only when a language row exists.
import { DEFAULT_VOICE_STYLE, DEFAULT_VOICE_V2, parseVoiceV2, STYLE_MIDDLE_STOP, STYLE_PRESET_STOPS, type CallLanguage, type VoiceStyleStops } from "tamara-voice";
import { editScale, scaleState, type OpenedStyles, type StyleKey, type StyleViewer } from "tamara-voice/ui-core/voice-style";

import type { ConnectorVoiceView, TenantVoiceProfile, VoiceViewControl } from "@/lib/voice/connector-voice-view";

/** The draft's stored-like voice: what editScale reads and writes. */
type SeedVoice = NonNullable<ReturnType<typeof editScale>>;
export type StyleStop = 0 | 1 | 2 | 3 | 4;

export type VoiceStyleDraft = {
  /** The voice the picker shows: a catalogue option id (the server's voiceChoice), "" = none listed. */
  pick: string;
  /** The voice the picker showed when the view was rendered (a changed pick is a choice). */
  savedPick: string;
  /** The effective call language (null = no language row). */
  language: CallLanguage | null;
  /** The voice editScale edits (null = nothing editable: no profile or no engine). */
  voice: SeedVoice | null;
};

/** The old presets a view's scales can come from (the default "warm" is never a preset). */
const PRESETS = (Object.keys(STYLE_PRESET_STOPS) as (keyof typeof STYLE_PRESET_STOPS)[]).filter((p) => p !== DEFAULT_VOICE_STYLE);

/**
 * The preset the visible scales show, from the view only: the scales marked
 * fromPreset carry the preset's stops. Several presets can match the visible
 * stops; any of them gives editScale the same visible result (the hidden
 * stops are never sent). null = no scale comes from a preset.
 */
function presetOf(controls: readonly VoiceViewControl[]): { preset: (typeof PRESETS)[number]; explicitSpeed: StyleStop | null } | null {
  const fromPreset = controls.filter((c) => c.fromPreset);
  if (fromPreset.length === 0) return null;
  const tone = fromPreset.filter((c) => c.key !== "speed");
  const matchTone = PRESETS.filter((p) => tone.every((c) => STYLE_PRESET_STOPS[p][c.key] === c.stop));
  const full = matchTone.find((p) => fromPreset.every((c) => STYLE_PRESET_STOPS[p][c.key] === c.stop));
  const preset = full ?? matchTone[0] ?? null;
  if (!preset) return null;
  // A speed the preset does not carry (a kept v1 pace): stored explicitly, which preset mode allows.
  const speed = controls.find((c) => c.key === "speed");
  const explicitSpeed = speed && speed.stop !== STYLE_PRESET_STOPS[preset].speed ? (speed.stop as StyleStop) : null;
  return { preset, explicitSpeed };
}

/** The voice editScale reads: rebuilt from the view's tenant profile and its visible scales. null = nothing to edit. */
export function seedVoice(view: ConnectorVoiceView): SeedVoice | null {
  const p = view.profile;
  if (!p || !view.engine) return null;
  const controls = view.display.controls;
  const from = presetOf(controls);
  const style: VoiceStyleStops = {};
  for (const c of controls) {
    if (from && c.fromPreset) continue;
    if (c.stop !== STYLE_MIDDLE_STOP) style[c.key] = c.stop as StyleStop;
  }
  if (from?.explicitSpeed != null) style.speed = from.explicitSpeed;
  const raw = {
    ...DEFAULT_VOICE_V2,
    voiceId: p.voiceId,
    engine: p.engine,
    sampleStyle: from ? from.preset : DEFAULT_VOICE_STYLE,
    ...(Object.keys(style).length ? { style } : {}),
    ...(p.language ? { language: { preferred: p.language.preferred } } : {}),
    advanced: { ...DEFAULT_VOICE_V2.advanced, model: p.model },
  };
  const r = parseVoiceV2(raw);
  return r.ok ? r.value : null;
}

/** The rollout gate as the server applied it: a non-speed row a tenant sees, not « en test », is opened. */
export function openedFromView(view: ConnectorVoiceView): OpenedStyles {
  if (!view.engine) return {};
  const keys = view.display.controls.filter((c) => c.key !== "speed" && !c.inTest).map((c) => c.key);
  return keys.length ? { [view.engine]: keys } : {};
}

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
  return { pick, savedPick: pick, language: effectiveLanguage(view), voice: seedVoice(view) };
}

/** One scale as the draft shows it: the view's row, its stop from the draft. */
export type ShownScale = VoiceViewControl;

export function shownScales(view: ConnectorVoiceView, draft: VoiceStyleDraft): ShownScale[] {
  return view.display.controls.map((c) => {
    const s = draft.voice ? scaleState(draft.voice, c.key) : null;
    return s ? { ...c, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset } : c;
  });
}

/** Moves one VISIBLE scale through editScale. A refused edit (hidden key, no engine…) leaves the draft as it is. */
export function editDraftScale(view: ConnectorVoiceView, draft: VoiceStyleDraft, viewer: StyleViewer, key: StyleKey, stop: StyleStop): VoiceStyleDraft {
  if (!draft.voice || !view.engine) return draft;
  if (!view.display.controls.some((c) => c.key === key)) return draft;
  const next = editScale(draft.voice, key, stop, viewer, view.engine, openedFromView(view));
  return next ? { ...draft, voice: next } : draft;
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
  const scales = shownScales(view, draft);
  if (scales.length) {
    const style: VoiceStyleStops = {};
    for (const s of scales) style[s.key] = s.stop as StyleStop;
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
