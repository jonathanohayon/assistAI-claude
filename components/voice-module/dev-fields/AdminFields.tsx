"use client";

// The ADMIN developer fields, loaded with React.lazy from ./DevFields.tsx only when one of them is on (its words,
// ./admin-messages.ts, travel with this chunk). Ported from reception's VoiceAdminFields (the voice profile's
// fields that name no supplier): the « Profil vocal » title + the admin badge, then « Indice de langue » and
// « Mots de remplissage » side by side from sm, then « Style de parole » (free text, 300 characters).
// Same behaviour: each select change and each keystroke is one edit (VoiceAdminFields onPatch).
// Before them, the DESCRIBED admin fields (capabilities.adminEngine): the site's loader runs ONCE, when this chunk
// mounts, which is the developer disclosure's FIRST OPEN (Q3, VP item 9; before Q3: on the module's mount); its
// result shows until the site passes its current `adminFields`. Its `tail` (the samples) is drawn LAST, after
// `middle` (our limits + speed): VoiceBrick level 3's order. The title / badge frame and the loading line are the
// fallback's too (./fields.tsx AdminBlockFrame), so the chunk's arrival moves nothing.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { NO_FIELD_ERRORS, type FieldErrorInfo, type FieldErrorMap } from "../field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "../FieldErrorLine";
import { STYLE_MESSAGES } from "../style-messages";
import { AdminBadge } from "../AdminBadge";
import { LANGUAGE_HINT_IDS, type AdminFieldSet, type LanguageHintId, type VoiceModuleDraft, type VoiceModuleEdit, type VoiceModuleLocale } from "../types";
import { ADMIN_MESSAGES } from "./admin-messages";
import { DescribedFields } from "./DescribedFields";
import { editFillers, editLanguageHint, editSpeakingStyle } from "./dev-edits";
import { DEV_MESSAGES } from "./dev-messages";
import { AdminBlockFrame, AdminLoadingLine, FIELD_INPUT, FIELD_LABEL } from "./fields";

export interface AdminFieldsProps {
  locale: VoiceModuleLocale;
  /** Which fields show (./DevFields.tsx adminFieldsShown: capability on AND a value). */
  shown: { languageHint: boolean; fillers: boolean; speakingStyle: boolean };
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  disabled?: boolean;
  /** capabilities.adminEngine: the described admin fields (types.ts AdminField). */
  described?: boolean;
  /** The site's loader (called once, when this chunk mounts = the developer disclosure's first open, only when `described`). */
  load?: () => Promise<AdminFieldSet>;
  /** The site's current descriptors: they win over the loader's result. */
  fields?: AdminFieldSet;
  /** The module's own fields drawn between the admin block and the described `tail` (our limits + speed). */
  middle?: ReactNode;
  /** A refused save's errors per control (../field-errors.ts). */
  errors?: FieldErrorMap;
}

export type AdminLoadState = { status: "idle" } | { status: "loading" } | { status: "error" } | { status: "loaded"; set: AdminFieldSet };

/**
 * The ONE place the site's loader is called: only when the described fields are on, a loader exists and it was
 * not called yet (`called`, one call per mount). Reports loading, then the result or the error.
 * Returns whether it called the loader.
 */
export function startAdminLoad(opts: {
  described: boolean;
  load: (() => Promise<AdminFieldSet>) | undefined;
  called: { current: boolean };
  report: (s: AdminLoadState) => void;
}): boolean {
  if (!opts.described || !opts.load || opts.called.current) return false;
  opts.called.current = true;
  opts.report({ status: "loading" });
  opts.load().then(
    (set) => opts.report({ status: "loaded", set }),
    () => opts.report({ status: "error" }),
  );
  return true;
}

export function AdminFields({ locale, shown, value, onChange, disabled, described = false, load, fields, middle = null, errors = NO_FIELD_ERRORS }: AdminFieldsProps) {
  const m = ADMIN_MESSAGES[locale];
  // A loader about to run reads « loading » from the first frame (the fallback's line, held: no blink).
  const [loadState, setLoadState] = useState<AdminLoadState>(() => (described && load && !fields ? { status: "loading" } : { status: "idle" }));
  const called = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    startAdminLoad({ described, load, called, report: (st) => live.current && setLoadState(st) });
    return () => {
      live.current = false;
    };
  }, [described, load]);
  const set = described ? (fields ?? (loadState.status === "loaded" ? loadState.set : null)) : null;
  const s = STYLE_MESSAGES[locale];
  const d = DEV_MESSAGES[locale];
  const dev = value.dev ?? {};
  const emit = ([next, edit]: readonly [VoiceModuleDraft, VoiceModuleEdit]) => onChange(next, edit);
  const tail = set?.tail?.length ? set.tail : null;
  return (
    <>
      <AdminBlockFrame title={d.adminTitle} badge={<AdminBadge label={s.admin} title={s.adminTitle} />} below={middle !== null}>
          {described && set && <DescribedFields set={set} value={value} onChange={onChange} disabled={disabled} errors={errors} />}
          {described && !set && loadState.status === "loading" && <AdminLoadingLine text={d.adminLoading} />}
          {described && !set && loadState.status === "error" && (
            <p data-vm-admin-load-error role="alert" className="m-0 text-xs font-semibold text-[var(--vm-danger-text)]">
              {m.loadError}
            </p>
          )}
          {(shown.languageHint || shown.fillers) && (
            <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
              {shown.languageHint && (
                <Select
                  name="languageHint"
                  error={errors["admin.languageHint"]}
                  label={m.languageHint}
                  value={dev.languageHint as string}
                  disabled={disabled}
                  options={LANGUAGE_HINT_IDS.map((id) => ({ id, label: m.languageHintOptions[id] }))}
                  onChange={(v) => {
                    if ((LANGUAGE_HINT_IDS as readonly string[]).includes(v)) emit(editLanguageHint(value, v as LanguageHintId));
                  }}
                />
              )}
              {shown.fillers && (
                <Select
                  name="fillers"
                  error={errors["admin.fillers"]}
                  label={m.fillers}
                  value={dev.fillers ? "on" : "off"}
                  disabled={disabled}
                  options={[
                    { id: "on", label: m.on },
                    { id: "off", label: m.off },
                  ]}
                  onChange={(v) => emit(editFillers(value, v === "on"))}
                />
              )}
            </div>
          )}
          {shown.speakingStyle && (
            <SpeakingStyle error={errors["admin.speakingStyle"]} label={m.speakingStyle} value={dev.speakingStyle ?? ""} disabled={disabled} onChange={(t) => emit(editSpeakingStyle(value, t))} />
          )}
      </AdminBlockFrame>
      {middle}
      {tail && (
        <div data-vm-dev="admin-tail" className="flex flex-col gap-2 border-t border-[var(--vm-border)] pt-4">
          <div className="flex items-center gap-2">
            <AdminBadge label={s.admin} title={s.adminTitle} />
          </div>
          <DescribedFields set={tail} value={value} onChange={onChange} disabled={disabled} errors={errors} />
        </div>
      )}
    </>
  );
}

function Select({
  name,
  label,
  value,
  options,
  disabled,
  onChange,
  error,
}: {
  name: string;
  label: string;
  value: string;
  options: Array<{ id: string; label: string }>;
  disabled?: boolean;
  onChange: (v: string) => void;
  error?: FieldErrorInfo;
}) {
  const id = useId();
  return (
    <div data-vm-dev={name}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <select id={id} value={value} disabled={disabled} aria-invalid={ariaInvalid(error)} data-vm-invalid={ariaInvalid(error) ? "" : undefined} aria-describedby={describedBy(error?.domId)} onChange={(e) => onChange(e.target.value)} className={`vm-select mt-1 cursor-pointer ${FIELD_INPUT}`}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <FieldErrorLine error={error} />
    </div>
  );
}

function SpeakingStyle({ label, value, disabled, onChange, error }: { label: string; value: string; disabled?: boolean; onChange: (v: string) => void; error?: FieldErrorInfo }) {
  const id = useId();
  return (
    <div data-vm-dev="speakingStyle">
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        maxLength={300}
        rows={3}
        disabled={disabled}
        aria-invalid={ariaInvalid(error)}
        data-vm-invalid={ariaInvalid(error) ? "" : undefined}
        aria-describedby={describedBy(error?.domId)}
        onChange={(e) => onChange(e.target.value)}
        className={`mt-1 py-2 ${FIELD_INPUT}`}
      />
      <FieldErrorLine error={error} />
    </div>
  );
}
