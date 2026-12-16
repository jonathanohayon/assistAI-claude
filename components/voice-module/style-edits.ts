// Pure helpers of the style section: the next draft + the exact edit kind for each control, and the small
// slider / keyboard helpers copied in (the module is standalone and imports nothing from the sites).
import type { FineScaleKey, StylePresetId, VoiceModuleDraft, VoiceModuleEdit } from "./types";

export type StyleEditResult = readonly [VoiceModuleDraft, VoiceModuleEdit];

/** The pace's notches (0..4), 2 = Normal (types.ts VoiceModuleDraft.style.speed, a v2 stop). */
export const PACE_NOTCHES = 5;
export const PACE_NORMAL = 2;
/** The fine scales' stops (0..4), 2 = the default (components/vox/StyleScale.tsx STOPS). */
export const SCALE_STOPS = [0, 1, 2, 3, 4] as const;
export const SCALE_DEFAULT = 2;

export const editPreset = (value: VoiceModuleDraft, preset: StylePresetId): StyleEditResult => [{ ...value, sampleStyle: preset }, { kind: "preset" }];

export const editPace = (value: VoiceModuleDraft, notch: number): StyleEditResult => {
  const pace = Math.min(PACE_NOTCHES - 1, Math.max(0, Math.round(notch)));
  return [{ ...value, style: { ...value.style, speed: pace } }, { kind: "pace" }];
};

/** « Réinitialiser »: back to « not set » (v2: the speed key absent = the middle stop). */
export function resetPace(value: VoiceModuleDraft): StyleEditResult {
  const style = { ...value.style };
  delete style.speed;
  return [{ ...value, style }, { kind: "paceReset" }];
}

export const editScale = (value: VoiceModuleDraft, key: FineScaleKey, stop: number): StyleEditResult => [
  { ...value, style: { ...value.style, [key]: stop } },
  { kind: "scale", key },
];

/** The notch the slider shows: unset → Normal. */
export const paceIndex = (pace: number | null | undefined): number => (pace === null || pace === undefined ? PACE_NORMAL : pace);

/** « Réinitialiser » shows only off plain Normal (cf. components/bricks/voice/voice-ui.ts paceResettable). */
export const paceResettable = (pace: number | null | undefined): boolean => pace !== null && pace !== undefined && pace !== PACE_NORMAL;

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
