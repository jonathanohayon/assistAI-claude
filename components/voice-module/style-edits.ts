// Pure helpers of the style section: the next draft + the exact edit kind for each control, and the small
// slider / keyboard helpers copied in (the module is standalone and imports nothing from the sites).
import type { FineScaleKey, StylePresetId, ToneValue, VoiceModuleDraft, VoiceModuleEdit } from "./types";

export type StyleEditResult = readonly [VoiceModuleDraft, VoiceModuleEdit];

/** The pace's notches (0..4), 2 = Normal (types.ts VoiceModuleDraft.pace). */
export const PACE_NOTCHES = 5;
export const PACE_NORMAL = 2;
/** The fine scales' stops (0..4), 2 = the default (components/vox/StyleScale.tsx STOPS). */
export const SCALE_STOPS = [0, 1, 2, 3, 4] as const;
export const SCALE_DEFAULT = 2;

export const editPreset = (value: VoiceModuleDraft, preset: StylePresetId): StyleEditResult => [{ ...value, preset }, { kind: "preset" }];

/** « Ton ». Never the pace (types.ts ToneValue). */
export const editTone = (value: VoiceModuleDraft, tone: ToneValue): StyleEditResult => [{ ...value, tone }, { kind: "tone" }];

/** An exact speed is set (the developer field « Vitesse exacte », dev.speed): the slider reads « Custom »
 *  (cf. components/bricks/voice/voice-ui.ts paceNotch `custom` / voice-client.ts isCustomPace). */
export const hasExactSpeed = (value: Pick<VoiceModuleDraft, "dev">): boolean => typeof value.dev?.speed === "number";

/** The next draft without its exact speed (VoiceBrick's merge rule: picking a pace clears a kept custom speed). */
const clearExactSpeed = (next: VoiceModuleDraft): VoiceModuleDraft => ({ ...next, dev: { ...next.dev, speed: null } });

export const editPace = (value: VoiceModuleDraft, notch: number): StyleEditResult => {
  const pace = Math.min(PACE_NOTCHES - 1, Math.max(0, Math.round(notch)));
  const next = { ...value, pace };
  return hasExactSpeed(value) ? [clearExactSpeed(next), { kind: "pace", clearsExactSpeed: true }] : [next, { kind: "pace" }];
};

/** « Réinitialiser »: back to « not set » (the stored default applies); an exact speed is cleared too (VoiceBrick: onPace("normal")). */
export const resetPace = (value: VoiceModuleDraft): StyleEditResult => {
  const next = { ...value, pace: null };
  return hasExactSpeed(value) ? [clearExactSpeed(next), { kind: "paceReset", clearsExactSpeed: true }] : [next, { kind: "paceReset" }];
};

export const editScale = (value: VoiceModuleDraft, key: FineScaleKey, stop: number): StyleEditResult => [
  { ...value, scales: { ...value.scales, [key]: stop } },
  { kind: "scale", key },
];

/** The notch the slider shows: unset → Normal. */
export const paceIndex = (pace: number | null): number => (pace === null ? PACE_NORMAL : pace);

/** « Réinitialiser » shows only off plain Normal: a pace off Normal, or an exact speed even on the Normal notch
 *  (cf. components/bricks/voice/voice-ui.ts paceResettable: pace !== "normal" || speed !== null). */
export const paceResettable = (pace: number | null, custom = false): boolean => custom || (pace !== null && pace !== PACE_NORMAL);

/**
 * The keys that CHANGE a range's value (the native slider's own keyboard): only their key-up is a « touch ».
 * Q1 (VP item 1): VoiceBrick took ANY key-up, so tabbing ONTO the slider (Tab's key-up lands on it) or pressing
 * Shift / a modifier there cleared the exact speed; now those leave it alone.
 */
export const PACE_VALUE_KEYS: ReadonlySet<string> = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

/** A key-up is a touch only for a value key (a pointer-up always is). */
export const paceTouchKey = (key: string): boolean => PACE_VALUE_KEYS.has(key);

/**
 * The slider's « touch » (pointer-up, or the key-up of a value key: paceTouchKey) while « Custom » shows: as
 * VoiceBrick, it commits the notch under the thumb even when it didn't move, which clears the exact speed. ONE edit
 * per gesture: when the gesture already moved the notch (its change event emitted the edit), the touch emits
 * nothing. Returns the notch to commit, or null.
 */
export function paceTouch(custom: boolean, alreadyCommitted: boolean, notch: number): number | null {
  if (!custom || alreadyCommitted) return null;
  return notch;
}

/**
 * The filled part of the pace track: from the centre (Normal) to the notch, as LOGICAL offsets so right-to-left
 * mirrors it (copied from components/bricks/voice/voice-ui.ts paceFill). Empty at Normal.
 */
export function paceFill(index: number, notches: number = PACE_NOTCHES): { insetInlineStart: string; width: string } {
  const at = (index / (notches - 1)) * 100;
  return { insetInlineStart: `${Math.min(at, 50)}%`, width: `${Math.abs(at - 50)}%` };
}

/**
 * Radio group keyboard pattern (WAI-ARIA): arrows move AND select, mirrored in right-to-left, Home/End jump to the
 * ends (copied from components/bricks/voice/voice-ui.ts radioKeyTarget). Returns the id to select, or null.
 */
export function radioKeyTarget<T extends string>(key: string, ids: readonly T[], current: T | null, rtl: boolean): T | null {
  if (ids.length === 0) return null;
  const i = current === null ? -1 : ids.indexOf(current);
  const next = (d: number) => ids[(((i < 0 ? (d > 0 ? -1 : 0) : i) + d) % ids.length + ids.length) % ids.length];
  switch (key) {
    case "ArrowDown":
      return next(1);
    case "ArrowUp":
      return next(-1);
    case "ArrowRight":
      return next(rtl ? -1 : 1);
    case "ArrowLeft":
      return next(rtl ? 1 : -1);
    case "Home":
      return ids[0];
    case "End":
      return ids[ids.length - 1];
    default:
      return null;
  }
}
