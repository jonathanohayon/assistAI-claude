"use client";

// The ONE voice module's root (contract and final layout: ./types.ts). Top to bottom:
//   engine row (capability engineRow) · call-language row (capability languageRow) · the voice cards ·
//   <StyleSection> · <TestCard> (capability micTest + a startTest).
// Desktop (≥ 64rem, Tailwind `lg`): the panel on the start side, the test card in a sticky column on the end
// side; narrower: the test card under the panel. Every colour is a --vm-* token (./voice-module.css), every
// string the module's own (./messages.ts). No save here: each site saves with its own bar.

import { useId, type ReactNode } from "react";

import "./voice-module.css";

import { vmText } from "./messages";
import { StyleSection } from "./StyleSection";
import { TestCard } from "./TestCard";
import type { ModuleOption, VoiceModuleCapabilities, VoiceModuleProps } from "./types";
import { VoiceCards } from "./VoiceCards";

export { stopVoicePreview } from "./VoiceCards";

const FOCUS = "focus-visible:focus-ring";
const LABEL = "text-sm font-semibold text-[var(--vm-text)]";
const SELECT = `min-h-11 w-full min-w-0 cursor-pointer rounded-xl border border-[var(--vm-border)] bg-[var(--vm-surface)] px-3 text-sm text-[var(--vm-text)] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto sm:max-w-72 ${FOCUS}`;

/**
 * The engine options this viewer may see: admin-only ones only for an admin, except the one already selected
 * (a select must show its value; the site decides what is stored, the module never hides it).
 */
export function visibleEngines(
  engines: readonly ModuleOption[] | undefined,
  capabilities: Pick<VoiceModuleCapabilities, "admin">,
  selected: string | null,
): ModuleOption[] {
  return (engines ?? []).filter((o) => !o.adminOnly || capabilities.admin || o.id === selected);
}

function Row({ label, children, testId }: { label: ReactNode; children: ReactNode; testId: string }) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4" data-voice-row={testId}>
      {label}
      {children}
    </div>
  );
}

export function VoiceModule(props: VoiceModuleProps) {
  const { locale, capabilities, value, onChange, disabled, slots, startTest } = props;
  const engineId = useId();
  const languageId = useId();

  const engines = capabilities.engineRow ? visibleEngines(props.engines, capabilities, value.engineId) : [];
  const languages = capabilities.languageRow ? (props.languages ?? []) : [];
  const showTest = capabilities.micTest && startTest !== undefined;

  const panel = (
    <div className="flex min-w-0 flex-col gap-5" data-voice-panel>
      {engines.length > 0 && (
        <Row
          testId="engine"
          label={
            <label htmlFor={engineId} className={LABEL}>
              {vmText(locale, "engineLabel")}
            </label>
          }
        >
          <select
            id={engineId}
            className={SELECT}
            value={value.engineId ?? ""}
            disabled={disabled}
            data-voice-engine
            onChange={(e) => {
              const id = e.target.value;
              if (id && id !== value.engineId) onChange({ ...value, engineId: id }, { kind: "engine" });
            }}
          >
            {value.engineId === null && <option value="" />}
            {engines.map((o) => (
              <option key={o.id} value={o.id}>
                {o.adminOnly && capabilities.admin ? `${o.label} ${vmText(locale, "adminOnly")}` : o.label}
              </option>
            ))}
          </select>
        </Row>
      )}
      {engines.length > 0 && slots?.engineNote ? <div data-voice-engine-note>{slots.engineNote}</div> : null}

      {languages.length >= 2 && (
        <Row
          testId="language"
          label={
            <label htmlFor={languageId} className={LABEL}>
              {vmText(locale, "languageLabel")}
            </label>
          }
        >
          <select
            id={languageId}
            className={SELECT}
            value={value.language ?? ""}
            disabled={disabled}
            data-voice-language
            onChange={(e) => {
              const id = e.target.value;
              if (id && id !== value.language) onChange({ ...value, language: id }, { kind: "language" });
            }}
          >
            {value.language === null && <option value="" />}
            {languages.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </Row>
      )}
      {languages.length === 1 && (
        <Row testId="language" label={<span className={LABEL}>{vmText(locale, "languageLabel")}</span>}>
          <span className="text-sm text-[var(--vm-text)]" data-voice-language-text>
            {languages[0].label}
          </span>
        </Row>
      )}

      <VoiceCards
        locale={locale}
        voices={props.voices}
        value={value}
        onChange={onChange}
        disabled={disabled}
        previewRate={props.previewRate}
      />
      {slots?.voiceNote ? <div data-voice-note-slot>{slots.voiceNote}</div> : null}

      <StyleSection
        locale={locale}
        capabilities={capabilities}
        value={value}
        onChange={onChange}
        disabled={disabled}
        presetsAdminOnly={capabilities.admin && capabilities.presetsAdminOnly === true}
        moreSettingsSlot={slots?.moreSettings}
        developerSlot={slots?.developer}
        scaleTags={props.scaleTags}
      />
    </div>
  );

  return (
    <div
      data-voice-module
      className={`text-[var(--vm-text)] ${showTest ? "grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] lg:items-start" : ""}`}
    >
      {panel}
      {showTest && (
        <div className="min-w-0 lg:sticky lg:top-4" data-voice-test-column>
          <TestCard locale={locale} startTest={startTest} disabled={disabled} note={slots?.testNote} />
        </div>
      )}
    </div>
  );
}
