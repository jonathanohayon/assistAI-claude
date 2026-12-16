"use client";

// The style section of the ONE voice module (types.ts header, VP 16/12), top to bottom:
//   the style PRESET chips + « Rythme de parole » (+ Réinitialiser)
//   « Plus de réglages » (collapsible): the fine scales the engine allows (capabilities.fineScales), then the module's
//       own « Plus de réglages » fields, each behind its capability (./more-fields), then the site's slot. It renders
//       when capabilities.moreSettings OR any of those field capabilities is on.
//   « Réglages développeur » (collapsible): the module's developer fields (./dev-fields/, each behind its own
//       capability), then the site's developer slot
// Each control renders ONLY when its capability is on: nothing of a control that is off is in the DOM.
// Every edit calls onChange(next, edit) with its exact kind (preset / pace / paceReset / scale + key).
// Hook-free on purpose (the disclosures keep their own open state), so a unit can walk its element tree.
import type { ReactNode } from "react";

import { DevFields } from "./dev-fields/DevFields";
import { Disclosure } from "./Disclosure";
import { NO_FIELD_ERRORS, type FieldErrorMap } from "./field-errors";
import { FineScale } from "./FineScale";
import { anyMoreField, MoreFields } from "./more-fields/MoreFields";
import { PaceSlider } from "./PaceSlider";
import { PresetChips } from "./PresetChips";
import { editPace, editPreset, editScale, hasExactSpeed, resetPace } from "./style-edits";
import { STYLE_MESSAGES, dirOf } from "./style-messages";
import type { AdminFieldSet, FineScaleKey, VoiceModuleCapabilities, VoiceModuleDevData, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale } from "./types";

const FINE_SCALE_KEYS: readonly FineScaleKey[] = ["warmth", "emotion"];

export interface StyleSectionProps {
  locale: VoiceModuleLocale;
  capabilities: VoiceModuleCapabilities;
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  disabled?: boolean;
  moreSettingsSlot?: React.ReactNode;
  developerSlot?: React.ReactNode;
  /** The presets are shown only because the viewer is an admin (reception step 1): an ADMIN badge marks them
   *  when capabilities.admin. The site still decides whether they show (capabilities.presets). */
  presetsAdminOnly?: boolean;
  /** A small label beside a fine scale's name (the site's « en test »), per shown scale. */
  scaleTags?: Partial<Record<FineScaleKey, string>>;
  /** The developer fields' validation data (types.ts VoiceModuleDevData), from the site. */
  devFields?: VoiceModuleDevData;
  /** The described admin fields (types.ts VoiceModuleProps.loadAdminFields / adminFields). */
  loadAdminFields?: () => Promise<AdminFieldSet>;
  adminFields?: AdminFieldSet;
  /** A refused save's errors per control (./field-errors.ts planFieldErrors); absent = none. */
  errors?: FieldErrorMap;
  /** Bumped on a NEW refusal: a disclosure holding a control in error opens. 0 = never. */
  reveal?: number;
}

const MORE_KEYS = ["scale.warmth", "scale.emotion", "patience", "bargeIn", "languageLock", "noise", "keyTerms", "pronunciations"];
/** A disclosure opens on a new refusal when one of its controls is in error. */
const revealFor = (reveal: number, errors: FieldErrorMap, inside: (key: string) => boolean): number =>
  reveal > 0 && Object.keys(errors).some(inside) ? reveal : 0;

/** The violet « ADMIN » badge (cf. app/[locale]/dashboard/config/shared-ui.tsx AdminBadge, size xs). */
export function AdminBadge({ label, title }: { label: string; title: string }) {
  return (
    <span
      data-vm-admin-badge
      title={title}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--vm-admin-bg)] px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-[var(--vm-admin)]"
    >
      {label}
    </span>
  );
}

export function StyleSection({
  locale,
  capabilities: cap,
  value,
  onChange,
  disabled,
  moreSettingsSlot,
  developerSlot,
  presetsAdminOnly = false,
  scaleTags,
  devFields,
  loadAdminFields,
  adminFields,
  errors = NO_FIELD_ERRORS,
  reveal = 0,
}: StyleSectionProps) {
  const m = STYLE_MESSAGES[locale];
  const dir = dirOf(locale);
  const rtl = dir === "rtl";
  const emit = ([next, edit]: readonly [VoiceModuleDraft, VoiceModuleEdit]) => onChange(next, edit);
  // Only the keys the module knows, in the site's order, once each.
  const scales = FINE_SCALE_KEYS.filter((k) => cap.fineScales.includes(k)).sort(
    (a, b) => cap.fineScales.indexOf(a) - cap.fineScales.indexOf(b),
  );

  const fine: ReactNode[] = scales.map((k) => (
    <FineScale
      key={k}
      scaleKey={k}
      label={m.scale[k].label}
      tag={scaleTags?.[k]}
      low={m.scale[k].low}
      high={m.scale[k].high}
      defaultWord={m.scaleDefault}
      stopLabel={(n, total) => m.stop(m.scale[k].label, n, total)}
      stopDefaultLabel={m.stopDefault(m.scale[k].label)}
      value={value.scales[k]}
      rtl={rtl}
      disabled={disabled}
      onPick={(stop) => emit(editScale(value, k, stop))}
      error={errors[`scale.${k}`]}
    />
  ));

  return (
    <div data-vm-style dir={dir} className="space-y-5">
      {cap.presets && (
        <PresetChips
          label={m.styleLabel}
          labels={m.preset}
          value={value.preset}
          rtl={rtl}
          disabled={disabled}
          badge={presetsAdminOnly && cap.admin ? <AdminBadge label={m.admin} title={m.adminTitle} /> : null}
          onPick={(preset) => emit(editPreset(value, preset))}
          error={errors.preset}
        />
      )}

      {cap.pace && (
        <PaceSlider
          label={m.paceLabel}
          words={m.pace}
          resetLabel={m.paceReset}
          value={value.pace}
          custom={hasExactSpeed(value)}
          disabled={disabled}
          onPace={(notch) => emit(editPace(value, notch))}
          onReset={() => emit(resetPace(value))}
          error={errors.pace}
        />
      )}

      {(cap.moreSettings || anyMoreField(cap)) && (
        <Disclosure name="more" title={m.moreSettings} reveal={revealFor(reveal, errors, (k) => MORE_KEYS.includes(k))}>
          {cap.moreSettings && fine}
          {anyMoreField(cap) && <MoreFields locale={locale} capabilities={cap} value={value} onChange={onChange} disabled={disabled} errors={errors} />}
          {cap.moreSettings && moreSettingsSlot}
        </Disclosure>
      )}

      {cap.developer && (
        <Disclosure name="developer" title={m.developerSettings} reveal={revealFor(reveal, errors, (k) => /^(dev|admin|described)\./.test(k))}>
          <DevFields locale={locale} capabilities={cap} value={value} onChange={onChange} data={devFields} disabled={disabled} loadAdminFields={loadAdminFields} adminFields={adminFields} errors={errors} />
          {developerSlot}
        </Disclosure>
      )}
    </div>
  );
}
