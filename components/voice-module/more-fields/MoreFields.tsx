"use client";

// The « Plus de réglages » fields (reception's VoiceBrick level 2, in its order): patience, barge-in, language
// lock, noise reduction, key terms, pronunciations. Each renders ONLY when its own capability is on: a field that
// is off is not in the DOM, and no edit of it can be emitted. Every edit calls onChange(next, edit) with its kind
// (./edits.ts). Hook-free on purpose (the fields keep their own input state), so a unit can walk its element tree.
import type { ReactNode } from "react";

import { NO_FIELD_ERRORS, type FieldErrorMap } from "../field-errors";
import type { VoiceModuleCapabilities, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale } from "../types";
import {
  editAddKeyTerm,
  editAddPronunciation,
  editBargeIn,
  editLanguageLock,
  editNoise,
  editPatience,
  editRemoveKeyTerm,
  editRemovePronunciation,
  type FieldEditResult,
} from "./edits";
import { KeyTermsField } from "./KeyTermsField";
import { FIELD_FALLBACK, NOISE_RANGE, PATIENCE_RANGE } from "./limits";
import { MORE_FIELDS_MESSAGES } from "./messages";
import { PronunciationsField } from "./PronunciationsField";
import { RangeField } from "./RangeField";
import { ToggleField } from "./ToggleField";

export const MORE_FIELD_CAPABILITIES = ["patience", "bargeIn", "languageLock", "noise", "keyTerms", "pronunciations"] as const;
export type MoreFieldCapability = (typeof MORE_FIELD_CAPABILITIES)[number];

/** At least one « Plus de réglages » field is on. */
export const anyMoreField = (cap: Partial<Pick<VoiceModuleCapabilities, MoreFieldCapability>>): boolean => MORE_FIELD_CAPABILITIES.some((k) => cap[k] === true);

export function MoreFields({
  locale,
  capabilities: cap,
  value,
  onChange,
  disabled,
  errors = NO_FIELD_ERRORS,
  resets = {},
}: {
  locale: VoiceModuleLocale;
  capabilities: VoiceModuleCapabilities;
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  disabled?: boolean;
  /** A refused save's errors per control (../field-errors.ts). */
  errors?: FieldErrorMap;
  /** Q3: each changed field's own « Réinitialiser » (StyleSection draws them from the saved value). */
  resets?: Partial<Record<MoreFieldCapability, ReactNode>>;
}) {
  const m = MORE_FIELDS_MESSAGES[locale];
  const emit = (r: FieldEditResult | null) => {
    if (r) onChange(r[0], r[1]);
  };
  const bargeIn = value.bargeIn ?? FIELD_FALLBACK.bargeIn;
  const languageLock = value.languageLock ?? FIELD_FALLBACK.languageLock;
  return (
    <>
      {cap.patience === true && (
        <RangeField
          field="patience"
          label={m.patienceLabel}
          hint={m.patienceHint}
          {...PATIENCE_RANGE}
          value={value.patience ?? FIELD_FALLBACK.patience}
          minLabel={m.patienceMin}
          maxLabel={m.patienceMax}
          disabled={disabled}
          onChange={(screen) => emit(editPatience(value, screen))}
          error={errors.patience}
          action={resets.patience}
        />
      )}
      {cap.bargeIn === true && (
        <ToggleField
          field="bargeIn"
          label={m.bargeInLabel}
          hint={bargeIn ? m.bargeInOn : m.bargeInOff}
          checked={bargeIn}
          disabled={disabled}
          onChange={(on) => emit(editBargeIn(value, on))}
          error={errors.bargeIn}
          action={resets.bargeIn}
        />
      )}
      {cap.languageLock === true && (
        <ToggleField
          field="languageLock"
          label={m.languageLockLabel}
          hint={languageLock ? m.languageLockOn : m.languageLockOff}
          checked={languageLock}
          disabled={disabled}
          onChange={(on) => emit(editLanguageLock(value, on))}
          error={errors.languageLock}
          action={resets.languageLock}
        />
      )}
      {cap.noise === true && (
        <RangeField
          field="noise"
          label={m.noiseLabel}
          hint={m.noiseHint}
          {...NOISE_RANGE}
          value={value.noiseReduction ?? FIELD_FALLBACK.noiseReduction}
          minLabel={m.noiseMin}
          maxLabel={m.noiseMax}
          disabled={disabled}
          onChange={(level) => emit(editNoise(value, level))}
          error={errors.noise}
          action={resets.noise}
        />
      )}
      {cap.keyTerms === true && (
        <KeyTermsField
          m={m}
          value={value.keyTerms ?? []}
          disabled={disabled}
          onAdd={(raw) => emit(editAddKeyTerm(value, raw))}
          onRemove={(term) => emit(editRemoveKeyTerm(value, term))}
          error={errors.keyTerms}
          action={resets.keyTerms}
        />
      )}
      {cap.pronunciations === true && (
        <PronunciationsField
          m={m}
          value={value.pronunciations ?? []}
          disabled={disabled}
          onAdd={(term, sayAs) => emit(editAddPronunciation(value, term, sayAs))}
          onRemove={(term) => emit(editRemovePronunciation(value, term))}
          error={errors.pronunciations}
          action={resets.pronunciations}
        />
      )}
    </>
  );
}
