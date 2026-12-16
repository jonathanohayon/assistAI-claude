"use client";

// « Réglages développeur »'s module-owned fields (types.ts, the dev block), in reception's order (VoiceBrick level 3):
//   1. the admin block: the DESCRIBED admin fields (adminEngine, ./DescribedFields.tsx), then the voice-profile fields (adminLanguageHint / adminFillers / adminSpeakingStyle): a LAZY chunk
//      (./AdminFields.tsx via React.lazy), fetched only when one of them is on, so its words never load otherwise;
//   2. « our limits » (devLimits): the hint, then the three numbers, ranges from the SITE (devFields.limitRanges);
//   3. « Vitesse exacte » (devSpeed): empty = follows the pace, clamp from the site (devFields.speedRange).
// Each control renders ONLY when its capability is on (and its value / data exist): off → nothing in the DOM.
// Hook-free on purpose (each field keeps its own typing state), so a unit can walk its element tree.
import { lazy, Suspense, type ReactNode } from "react";

import { HINT } from "../style-classes";
import type { AdminFieldSet, DevLimitKey, VoiceModuleCapabilities, VoiceModuleDevData, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale } from "../types";
import { DEV_LIMIT_KEYS } from "../types";
import { editLimit, editSpeed } from "./dev-edits";
import { DEV_MESSAGES } from "./dev-messages";
import { LimitField, SpeedField } from "./fields";

const AdminFields = lazy(() => import("./AdminFields").then((m) => ({ default: m.AdminFields })));

export interface DevFieldsProps {
  locale: VoiceModuleLocale;
  capabilities: VoiceModuleCapabilities;
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  data?: VoiceModuleDevData;
  disabled?: boolean;
  /** The described admin fields (capabilities.adminEngine): the site's loader / current descriptors. */
  loadAdminFields?: () => Promise<AdminFieldSet>;
  adminFields?: AdminFieldSet;
}

/** The described admin fields render: capability on AND the site gives a loader or descriptors. */
export const describedShown = (cap: VoiceModuleCapabilities, p: Pick<DevFieldsProps, "loadAdminFields" | "adminFields">): boolean =>
  cap.adminEngine === true && (p.loadAdminFields !== undefined || p.adminFields !== undefined);

/** The three limits (VoiceV2.advanced), only when the site gave all three: else « our limits » stay absent. */
function limitsOf(dev: VoiceModuleDraft["advanced"]): Record<DevLimitKey, number> | null {
  if (!dev) return null;
  const { minInterruptionMs, idleHangupSec, maxDurationMin } = dev;
  return minInterruptionMs !== undefined && idleHangupSec !== undefined && maxDurationMin !== undefined ? { minInterruptionMs, idleHangupSec, maxDurationMin } : null;
}

/** Which admin fields show: capability on AND a value to show. */
export function adminFieldsShown(cap: VoiceModuleCapabilities, value: VoiceModuleDraft) {
  const dev = value.advanced;
  return {
    languageHint: cap.adminLanguageHint === true && dev?.languageHint !== undefined,
    fillers: cap.adminFillers === true && dev?.fillers !== undefined,
    speakingStyle: cap.adminSpeakingStyle === true && dev?.speakingStyle !== undefined,
  };
}

export function DevFields({ locale, capabilities: cap, value, onChange, data, disabled, loadAdminFields, adminFields }: DevFieldsProps) {
  const m = DEV_MESSAGES[locale];
  const dev = value.advanced;
  const shown = adminFieldsShown(cap, value);
  const described = describedShown(cap, { loadAdminFields, adminFields });
  const anyAdmin = described || shown.languageHint || shown.fillers || shown.speakingStyle;
  const limits = cap.devLimits === true && data !== undefined ? limitsOf(dev) : null;
  const speed = cap.devSpeed === true && dev?.speed !== undefined && data !== undefined;
  if (!anyAdmin && !limits && !speed) return null;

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
              hint={m.hintOf.speed}
              placeholder={m.speedFollowsPace}
              range={data!.speedRange}
              value={dev!.speed as number | null}
              disabled={disabled}
              onCommit={(s) => emit(editSpeed(value, s))}
            />
          )}
        </div>
      </>
    ) : null;

  // Reception's order (VoiceBrick level 3): the admin block (described fields, then the voice-profile fields), our
  // limits + speed, then the described `tail` (the samples). The admin chunk draws all three around `middle`; while
  // it loads, `middle` alone shows.
  return (
    <div data-vm-dev-fields className="flex flex-col gap-4">
      {anyAdmin ? (
        <Suspense fallback={middle}>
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
          />
        </Suspense>
      ) : (
        middle
      )}
    </div>
  );
}
