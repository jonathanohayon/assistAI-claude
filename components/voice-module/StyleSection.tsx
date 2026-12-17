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
// Q3 (VP item 5):
//   (a) each preset chip carries its one line (STYLE_MESSAGES presetHint);
//   (c) with the SAVED value (`saved`): the section's « Modifié » mark (Style: on the chips' label row, else the
//       pace's; « Plus de réglages » / « Réglages développeur »: in the disclosure's button) and each changed preset /
//       fine scale / « Plus de réglages » field's own « Réinitialiser » (to the saved value, ./saved-diff.ts); the
//       pace keeps its own « Réinitialiser » (→ Normal, today's meaning);
//   (d)(e) a control the engine does not set (`engineHidden`): one sentence in its place, in a slot that holds the
//       control's height (./HeldSlot.tsx: given `engineHidden`, even [], the pace and the fine scales sit in slots,
//       so an engine change never moves what is below); « Plus de réglages » stays while it holds such a sentence.
// Item 9: the developer disclosure mounts its admin chunk only from its first open (DevFields adminOpened).
import type { ReactNode } from "react";

import { AdminBadge } from "./AdminBadge";
import { DevFields } from "./dev-fields/DevFields";

export { AdminBadge };
import { Disclosure } from "./Disclosure";
import { NO_FIELD_ERRORS, type FieldErrorMap } from "./field-errors";
import { FineScale } from "./FineScale";
import { HeldSlot } from "./HeldSlot";
import { MORE_FIELDS_MESSAGES } from "./more-fields/messages";
import { anyMoreField, MoreFields } from "./more-fields/MoreFields";
import { PaceSlider } from "./PaceSlider";
import { PresetChips } from "./PresetChips";
import { ModifiedMark, ResetControl } from "./ResetControl";
import { changedControls, modifiedSections, resetToSaved, type ResettableKey } from "./saved-diff";
import { editPace, editPreset, editScale, hasExactSpeed, resetPace } from "./style-edits";
import { STYLE_MESSAGES, dirOf } from "./style-messages";
import type { AdminFieldSet, EngineHiddenControl, FineScaleKey, VoiceModuleCapabilities, VoiceModuleDevData, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale } from "./types";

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
  /** Q3: the draft as last saved (VoiceModuleProps.saved): « Modifié » + the per-control resets. Absent = none. */
  saved?: VoiceModuleDraft;
  /** Q3: the controls the engine does not set (VoiceModuleProps.engineHidden). Given (even []) = held slots. */
  engineHidden?: readonly EngineHiddenControl[];
  /** A unique prefix for the ids the section draws (the preset chips' name / line). */
  idBase?: string;
}

const MORE_KEYS = ["scale.warmth", "scale.emotion", "patience", "bargeIn", "languageLock", "noise", "keyTerms", "pronunciations"];
/** A disclosure opens on a new refusal when one of its controls is in error. */
const revealFor = (reveal: number, errors: FieldErrorMap, inside: (key: string) => boolean): number =>
  reveal > 0 && Object.keys(errors).some(inside) ? reveal : 0;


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
  saved,
  engineHidden,
  idBase = "vm-style",
}: StyleSectionProps) {
  const m = STYLE_MESSAGES[locale];
  const dir = dirOf(locale);
  const rtl = dir === "rtl";
  const emit = ([next, edit]: readonly [VoiceModuleDraft, VoiceModuleEdit]) => onChange(next, edit);
  // Only the keys the module knows, in the site's order, once each.
  const scales = FINE_SCALE_KEYS.filter((k) => cap.fineScales.includes(k)).sort(
    (a, b) => cap.fineScales.indexOf(a) - cap.fineScales.indexOf(b),
  );

  // Q3 (c): what differs from the saved value.
  const changed = changedControls(value, saved, cap);
  const sections = modifiedSections(changed);
  const mark = (section: "style" | "more" | "developer") => (sections.has(section) ? <ModifiedMark section={section} text={m.modified} /> : null);
  const reset = (key: ResettableKey, label: string) => {
    if (!changed.has(key)) return null;
    const r = resetToSaved(value, saved, key);
    return r ? <ResetControl control={key} text={m.paceReset} name={m.resetControl(label)} disabled={disabled} onReset={() => emit(r)} /> : null;
  };
  // Q3 (d)(e): the controls the engine does not set (only when their capability is off: a shown control wins).
  const held = engineHidden !== undefined;
  const hidden = engineHidden ?? [];
  const hiddenPace = !cap.pace && hidden.includes("pace");
  const hiddenFine = FINE_SCALE_KEYS.filter((k) => !scales.includes(k) && hidden.includes(k));
  const hiddenLine = (k: EngineHiddenControl) => (
    <p role="note" data-vm-engine-hidden={k} className="m-0 text-xs text-[var(--vm-muted)]">
      {m.engineHidden[k]}
    </p>
  );
  const slot = (name: string, isHeld: boolean, child: ReactNode) =>
    held ? (
      <HeldSlot key={name} name={name} held={isHeld}>
        {child}
      </HeldSlot>
    ) : (
      child
    );

  // Held slots keep ONE order whatever the engine shows (the module's: warmth, emotion), so a slot never moves.
  const fineKeys: readonly FineScaleKey[] = held ? FINE_SCALE_KEYS.filter((k) => scales.includes(k) || hiddenFine.includes(k)) : scales;
  const fine: ReactNode[] = fineKeys.map((k) => slot(`scale.${k}`, !scales.includes(k), !scales.includes(k) ? hiddenLine(k) : (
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
      reset={reset(`scale.${k}`, m.scale[k].label)}
    />
  )));
  const m2 = MORE_FIELDS_MESSAGES[locale];
  const moreResets = {
    patience: reset("patience", m2.patienceLabel),
    bargeIn: reset("bargeIn", m2.bargeInLabel),
    languageLock: reset("languageLock", m2.languageLockLabel),
    noise: reset("noise", m2.noiseLabel),
    keyTerms: reset("keyTerms", m2.keyTermsLabel),
    pronunciations: reset("pronunciations", m2.pronunciationsLabel),
  };

  return (
    <div data-vm-style dir={dir} className="space-y-5">
      {cap.presets && (
        <PresetChips
          label={m.styleLabel}
          labels={m.preset}
          hints={m.presetHint}
          idBase={`${idBase}-preset`}
          mark={mark("style")}
          reset={reset("preset", m.styleLabel)}
          value={value.preset}
          rtl={rtl}
          disabled={disabled}
          badge={presetsAdminOnly && cap.admin ? <AdminBadge label={m.admin} title={m.adminTitle} /> : null}
          onPick={(preset) => emit(editPreset(value, preset))}
          error={errors.preset}
        />
      )}

      {(cap.pace || hiddenPace) && slot("pace", !cap.pace, !cap.pace ? hiddenLine("pace") : (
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
          mark={cap.presets ? null : mark("style")}
        />
      ))}

      {(cap.moreSettings || anyMoreField(cap) || hiddenFine.length > 0) && (
        <Disclosure name="more" title={m.moreSettings} reveal={revealFor(reveal, errors, (k) => MORE_KEYS.includes(k))} mark={mark("more")}>
          {(cap.moreSettings || hiddenFine.length > 0) && fine}
          {anyMoreField(cap) && <MoreFields locale={locale} capabilities={cap} value={value} onChange={onChange} disabled={disabled} errors={errors} resets={moreResets} />}
          {cap.moreSettings && moreSettingsSlot}
        </Disclosure>
      )}

      {cap.developer && (
        <Disclosure name="developer" title={m.developerSettings} reveal={revealFor(reveal, errors, (k) => /^(dev|admin|described)\./.test(k))} mark={mark("developer")}>
          {(opened: boolean) => (
            <>
              <DevFields locale={locale} capabilities={cap} value={value} onChange={onChange} data={devFields} disabled={disabled} loadAdminFields={loadAdminFields} adminFields={adminFields} errors={errors} adminOpened={opened} />
              {developerSlot}
            </>
          )}
        </Disclosure>
      )}
    </div>
  );
}
