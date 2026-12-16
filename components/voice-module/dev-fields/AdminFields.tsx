"use client";

// The ADMIN developer fields, loaded with React.lazy from ./DevFields.tsx only when one of them is on (its words,
// ./admin-messages.ts, travel with this chunk). Ported from reception's VoiceAdminFields (the voice profile's
// fields that name no supplier): the « Profil vocal » title + the admin badge, then « Indice de langue » and
// « Mots de remplissage » side by side from sm, then « Style de parole » (free text, 300 characters).
// Same behaviour: each select change and each keystroke is one edit (VoiceAdminFields onPatch).
import { useId } from "react";

import { STYLE_MESSAGES } from "../style-messages";
import { AdminBadge } from "../StyleSection";
import { LANGUAGE_HINT_IDS, type LanguageHintId, type VoiceModuleDraft, type VoiceModuleEdit, type VoiceModuleLocale } from "../types";
import { ADMIN_MESSAGES } from "./admin-messages";
import { editFillers, editLanguageHint, editSpeakingStyle } from "./dev-edits";
import { FIELD_INPUT, FIELD_LABEL } from "./fields";

export interface AdminFieldsProps {
  locale: VoiceModuleLocale;
  /** Which fields show (./DevFields.tsx adminFieldsShown: capability on AND a value). */
  shown: { languageHint: boolean; fillers: boolean; speakingStyle: boolean };
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  disabled?: boolean;
}

export function AdminFields({ locale, shown, value, onChange, disabled }: AdminFieldsProps) {
  const m = ADMIN_MESSAGES[locale];
  const s = STYLE_MESSAGES[locale];
  const dev = value.dev ?? {};
  const emit = ([next, edit]: readonly [VoiceModuleDraft, VoiceModuleEdit]) => onChange(next, edit);
  return (
    <div data-vm-dev-admin className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h4 className="m-0 text-sm font-semibold text-[var(--vm-text)]">{m.title}</h4>
        <AdminBadge label={s.admin} title={s.adminTitle} />
      </div>
      {(shown.languageHint || shown.fillers) && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {shown.languageHint && (
            <Select
              name="languageHint"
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
        <SpeakingStyle label={m.speakingStyle} value={dev.speakingStyle ?? ""} disabled={disabled} onChange={(t) => emit(editSpeakingStyle(value, t))} />
      )}
    </div>
  );
}

function Select({
  name,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  options: Array<{ id: string; label: string }>;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <div data-vm-dev={name}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`vm-select mt-1 cursor-pointer ${FIELD_INPUT}`}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function SpeakingStyle({ label, value, disabled, onChange }: { label: string; value: string; disabled?: boolean; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div data-vm-dev="speakingStyle">
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <textarea id={id} value={value} maxLength={300} rows={3} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`mt-1 py-2 ${FIELD_INPUT}`} />
    </div>
  );
}
