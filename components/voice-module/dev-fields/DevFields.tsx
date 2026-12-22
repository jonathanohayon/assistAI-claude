"use client";

// « Réglages développeur »'s module-owned fields (types.ts, the dev block), in reception's order (VoiceBrick level 3):
//   1. the admin block: the DESCRIBED admin fields (adminEngine, ./DescribedFields.tsx), then the voice-profile fields (adminLanguageHint / adminFillers / adminSpeakingStyle): a LAZY chunk
//      (./AdminFields.tsx via React.lazy), fetched only when one of them is on AND the developer disclosure has been
//      opened once (`adminOpened`, Q3 VP item 9: before Q3 it was fetched, and the site's loader called, on mount);
//      while it loads, the fallback draws the same frame (title + badge) and the module's loading line;
//   2. « our limits » (devLimits): the hint, then the three numbers, ranges from the SITE (devFields.limitRanges);
//   3. « Vitesse exacte » (devSpeed): empty = follows the pace, clamp from the site (devFields.speedRange).
// Each control renders ONLY when its capability is on (and its value / data exist): off → nothing in the DOM.
// Hook-free on purpose (each field keeps its own typing state), so a unit can walk its element tree.
import { lazy, Suspense, type ReactNode } from "react";

import { NO_FIELD_ERRORS, type FieldErrorMap } from "../field-errors";
import { HINT } from "../style-classes";
import type { AdminFieldSet, DevLimitKey, VoiceModuleCapabilities, VoiceModuleDevData, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale, VoiceSpeedKind } from "../types";
import { DEV_LIMIT_KEYS } from "../types";
import { editLimit, editSpeed } from "./dev-edits";
import { DEV_MESSAGES } from "./dev-messages";
import { AdminBadge } from "../AdminBadge";
import { STYLE_MESSAGES } from "../style-messages";
import { AdminBlockFrame, AdminLoadingLine, LimitField, SpeedField } from "./fields";

const AdminFields = lazy(() => import("./AdminFields").then((m) => ({ default: m.AdminFields })));

export interface DevFieldsProps {
  locale: VoiceModuleLocale;
  capabilities: VoiceModuleCapabilities;
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  data?: VoiceModuleDevData;
  /** How the voice takes the speed (VoiceModuleProps.speedKind): « Vitesse exacte » is disabled where it is ignored. */
  speedKind?: VoiceSpeedKind;
  disabled?: boolean;
  /** The described admin fields (capabilities.adminEngine): the site's loader / current descriptors. */
  loadAdminFields?: () => Promise<AdminFieldSet>;
  adminFields?: AdminFieldSet;
  /** A refused save's errors per control (../field-errors.ts). */
  errors?: FieldErrorMap;
  /** The developer disclosure has been opened once (Disclosure's `opened`): only then the admin chunk mounts. */
  adminOpened?: boolean;
}

/** The described admin fields render: capability on AND the site gives a loader or descriptors. */
export const describedShown = (cap: VoiceModuleCapabilities, p: Pick<DevFieldsProps, "loadAdminFields" | "adminFields">): boolean =>
  cap.adminEngine === true && (p.loadAdminFields !== undefined || p.adminFields !== undefined);

/** Which admin fields show: capability on AND a value to show. */
export function adminFieldsShown(cap: VoiceModuleCapabilities, value: VoiceModuleDraft) {
  const dev = value.dev;
  return {
    languageHint: cap.adminLanguageHint === true && dev?.languageHint !== undefined,
    fillers: cap.adminFillers === true && dev?.fillers !== undefined,
    speakingStyle: cap.adminSpeakingStyle === true && dev?.speakingStyle !== undefined,
  };
}

export function DevFields({ locale, capabilities: cap, value, onChange, data, speedKind, disabled, loadAdminFields, adminFields, errors = NO_FIELD_ERRORS, adminOpened = false }: DevFieldsProps) {
  const m = DEV_MESSAGES[locale];
  const dev = value.dev;
  const shown = adminFieldsShown(cap, value);
  const described = describedShown(cap, { loadAdminFields, adminFields });
  const anyAdmin = described || shown.languageHint || shown.fillers || shown.speakingStyle;
  const limits = cap.devLimits === true && dev?.limits !== undefined && data !== undefined ? dev.limits : null;
  const speed = cap.devSpeed === true && dev?.speed !== undefined && data !== undefined;
  if (!anyAdmin && !limits && !speed) return null;

  // The exact speed where the voice ignores it: shown (Jonathan 22/12: nothing hidden), disabled, with the reason.
  const speedIgnored = speedKind === "steps" || speedKind === "asked";
  const figure = (n: number) => String(n).replace(".", locale === "fr" ? "," : ".");
  const speedHint = speedIgnored
    ? m.speedNone
    : speedKind === "exact" && data
      ? `${m.hintOf.speed} ${m.speedLimits.replace("{min}", figure(data.speedRange.min)).replace("{max}", figure(data.speedRange.max))}`
      : m.hintOf.speed;

  const emit = ([next, edit]: readonly [VoiceModuleDraft, VoiceModuleEdit]) => onChange(next, edit);
  const numbers: ReactNode[] = limits
    ? DEV_LIMIT_KEYS.map((k: DevLimitKey) => (
        <LimitField
          key={k}
          name={k}
          label={m.label[k]}
          hint={m.hintOf[k]}
          unit={m.unit[data!.limitRanges[k].unit]}
          range={data!.limitRanges[k]}
          value={limits[k]}
          disabled={disabled}
          onCommit={(n) => emit(editLimit(value, k, n))}
          error={errors[`dev.${k}`]}
        />
      ))
    : [];

  // Our limits + the exact speed (everyone who sees level 3).
  const middle =
    limits || speed ? (
      <>
        {limits && (
          <p data-vm-dev="limits-hint" className={`m-0 ${HINT}`}>
            {m.hint}
          </p>
        )}
        <div className="grid grid-cols-1 gap-4">
          {numbers}
          {speed && (
            <SpeedField
              label={m.label.speed}
              hint={speedHint}
              placeholder={m.speedFollowsPace}
              range={data!.speedRange}
              value={dev!.speed as number | null}
              disabled={disabled || speedIgnored}
              onCommit={(s) => emit(editSpeed(value, s))}
              error={errors["dev.speed"]}
            />
          )}
        </div>
      </>
    ) : null;

  // Reception's order (VoiceBrick level 3): the admin block (described fields, then the voice-profile fields), our
  // limits + speed, then the described `tail` (the samples). The admin chunk draws all three around `middle`; while
  // it loads, `middle` alone shows.
  // The admin chunk's fallback (its first open): the same frame, the loading line, then our limits + speed.
  const s = STYLE_MESSAGES[locale];
  const loading = (
    <>
      <AdminBlockFrame title={m.adminTitle} badge={<AdminBadge label={s.admin} title={s.adminTitle} />} below={middle !== null}>
        <AdminLoadingLine text={m.adminLoading} />
      </AdminBlockFrame>
      {middle}
    </>
  );
  return (
    <div data-vm-dev-fields className="flex flex-col gap-4">
      {anyAdmin && adminOpened ? (
        <Suspense fallback={loading}>
          <AdminFields
            locale={locale}
            shown={shown}
            value={value}
            onChange={onChange}
            disabled={disabled}
            described={described}
            load={loadAdminFields}
            fields={adminFields}
            middle={middle}
            errors={errors}
          />
        </Suspense>
      ) : (
        middle
      )}
    </div>
  );
}
