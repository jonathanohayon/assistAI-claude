// Pure helpers of the developer fields: each control's next draft + its exact edit kind, and the commit rules
// copied from reception's VoiceBrick (NumberField / SpeedField) so the validation is unchanged. Only `dev` moves.
import type { DevLimitKey, DevLimitRange, LanguageHintId, VoiceModuleDevDraft, VoiceModuleDraft, VoiceModuleEdit } from "../types";

export type DevEditResult = readonly [VoiceModuleDraft, VoiceModuleEdit];

const withDev = (value: VoiceModuleDraft, patch: Partial<VoiceModuleDevDraft>): VoiceModuleDraft => ({ ...value, dev: { ...value.dev, ...patch } });

export const editLimit = (value: VoiceModuleDraft, key: DevLimitKey, n: number): DevEditResult => {
  const limits = { ...(value.dev?.limits as Record<DevLimitKey, number>), [key]: n };
  return [withDev(value, { limits }), { kind: "devLimit", key }];
};

export const editSpeed = (value: VoiceModuleDraft, speed: number | null): DevEditResult => [withDev(value, { speed }), { kind: "devSpeed" }];

export const editLanguageHint = (value: VoiceModuleDraft, languageHint: LanguageHintId): DevEditResult => [
  withDev(value, { languageHint }),
  { kind: "adminLanguageHint" },
];

export const editFillers = (value: VoiceModuleDraft, fillers: boolean): DevEditResult => [withDev(value, { fillers }), { kind: "adminFillers" }];

export const editSpeakingStyle = (value: VoiceModuleDraft, speakingStyle: string): DevEditResult => [
  withDev(value, { speakingStyle }),
  { kind: "adminSpeakingStyle" },
];

/**
 * A limit field's commit (VoiceBrick NumberField): empty or not a number → nothing; else rounded to the step and
 * clamped to the range; the stored value again → nothing. Returns the number to send, or null (no edit).
 */
export function commitLimit(text: string, value: number, range: Pick<DevLimitRange, "min" | "max" | "step">): number | null {
  const n = Number(text);
  if (text.trim() === "" || !Number.isFinite(n)) return null;
  const clamped = Math.min(range.max, Math.max(range.min, Math.round(n / range.step) * range.step));
  return clamped !== value ? clamped : null;
}

/**
 * The exact speed's commit (VoiceBrick SpeedField): empty → null (follows the pace) when a speed was set; a comma
 * reads as a decimal point; not a number → nothing; else rounded to 0.01 and clamped. `undefined` = no edit.
 * `text` null = nothing was typed: leaving the field never brings a saved value outside the range into it.
 */
export function commitSpeed(text: string | null, value: number | null, range: { min: number; max: number }): number | null | undefined {
  if (text === null) return undefined;
  const raw = text.trim().replace(",", ".");
  if (raw === "") return value !== null ? null : undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  const clamped = Math.min(range.max, Math.max(range.min, Math.round(n * 100) / 100));
  return clamped !== value ? clamped : undefined;
}
