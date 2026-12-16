"use client";

// The ONE voice module's root (contract and final layout: ./types.ts). Top to bottom:
//   the summary line (Q1: voice · style · rhythm · language, live from the draft; ./VoiceSummary; it omits what a
//   capability hides) · engine row (capability engineRow) · call-language row (capability languageRow) · the voice
//   cards (capability voiceChoice, absent = on; off → the voiceChoiceNote line instead) · <StyleSection> · the
//   « Écouter » hint (Q2: under the style it speaks of) · <TestCard> (capability micTest + a startTest).
// The split keys on the MODULE's own width, never the viewport (reception mounts it in a ~33rem tile at any
// viewport): the root is a size container (`@container`); from 48rem (`@3xl`) the panel sits on the start side
// and the test card in a sticky 22rem column on the end side; narrower: the test card under the panel. 48rem =
// the panel's designed minimum (~24.5rem: the two card columns with « Écouter », the pace row and its three
// labels) + the gap (1.5rem) + the test column (22rem). The grid is always 2 tracks [1fr | auto]: below 48rem both
// children span them (the auto track then holds nothing and collapses), from 48rem each takes its own.
// Containers, nearest wins: the ROOT (the split above), the PANEL (its rows: label beside select from @md = 28rem),
// the TEST COLUMN (the card's roomier padding from @xs = 20rem), each DISCLOSURE region (Disclosure.tsx: the site
// fields inside it, e.g. pronunciations / admin fields, query the width they really get). No screen-width
// breakpoint anywhere in the module (scripts/tests/voice-module-boundary.test.ts). Every colour is a --vm-* token (./voice-module.css), every
// string the module's own (./messages.ts). No save here: each site saves with its own bar.

import { useId, type ReactNode } from "react";

import "./voice-module.css";

import { vmText } from "./messages";
import { EngineStatusLines, NoteLine, voiceNoteKey } from "./notes";
import { StyleSection } from "./StyleSection";
import { TestCard } from "./TestCard";
import type { ModuleOption, VoiceModuleCapabilities, VoiceModuleProps } from "./types";
import { VoiceCards } from "./VoiceCards";
import { VoiceSummary } from "./VoiceSummary";

export { stopVoicePreview } from "./VoiceCards";

const FOCUS = "focus-visible:focus-ring";
const LABEL = "text-sm font-semibold text-[var(--vm-text)]";
const SELECT = `vm-select min-h-11 w-full min-w-0 cursor-pointer rounded-[var(--vm-radius-field)] border border-[var(--vm-border)] bg-[var(--vm-surface)] px-3 text-sm text-[var(--vm-text)] disabled:cursor-not-allowed disabled:opacity-60 @md:w-auto @md:max-w-72 ${FOCUS}`;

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
    <div className="flex flex-col gap-1.5 @md:flex-row @md:items-center @md:justify-between @md:gap-4" data-voice-row={testId}>
      {label}
      {children}
    </div>
  );
}

export function VoiceModule(props: VoiceModuleProps) {
  const { locale, capabilities, value, onChange, disabled, startTest } = props;
  const engineId = useId();
  const languageId = useId();

  const engines = capabilities.engineRow ? visibleEngines(props.engines, capabilities, value.engineId) : [];
  const languages = capabilities.languageRow ? (props.languages ?? []) : [];
  const showTest = capabilities.micTest && startTest !== undefined;
  // The voice cards and their lines (absent capability = on; vox's lend-voice role turns it off).
  const voiceChoice = capabilities.voiceChoice !== false;
  // « en test »: an admin's view only (as today), and only on a scale the module shows.
  const testing = capabilities.admin ? (props.testingScales ?? []).filter((k) => capabilities.fineScales.includes(k)) : [];

  const panel = (
    <div className="@container col-span-2 flex min-w-0 flex-col gap-5 @3xl:col-span-1" data-voice-panel>
      <VoiceSummary
        locale={locale}
        capabilities={capabilities}
        voices={props.voices}
        languages={languages}
        value={value}
        currentVoiceOutsideList={props.currentVoiceOutsideList}
        dirty={props.dirty}
      />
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
      {engines.length > 0 && props.engineStatus ? <EngineStatusLines locale={locale} status={props.engineStatus} /> : null}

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

      {languages.length > 0 && props.languageNote ? <NoteLine locale={locale} k="chooseLanguage" attr="data-voice-language-note" /> : null}

      {voiceChoice ? (
        <>
          <VoiceCards
            locale={locale}
            voices={props.voices}
            value={value}
            onChange={onChange}
            disabled={disabled}
            previewRate={props.previewRate}
            outside={props.currentVoiceOutsideList}
            sampleLanguage={props.sampleLanguage}
            callLanguage={languages.length > 0 ? value.language : undefined}
          />
          {props.voiceNote ? <NoteLine locale={locale} k={voiceNoteKey(props.voiceNote, props.voices.find((v) => v.id === value.voiceId))} attr="data-voice-note" /> : null}
        </>
      ) : props.voiceChoiceNote === "lendVoice" ? (
        // The panel's ONLY content in that role (VP): body text (the panel's size and --vm-text) in a plain bordered
        // box, the panel column's full width. No info-note box exists in the module: the box is the « Plus de
        // réglages » disclosure's (Disclosure.tsx: rounded-2xl, --vm-border, --vm-surface, px-4 py-4).
        <p role="note" data-voice-choice-note="lendVoice" className="m-0 rounded-2xl border border-[var(--vm-border)] bg-[var(--vm-surface)] px-4 py-4 text-sm text-[var(--vm-text)]">
          {vmText(locale, "lendVoice")}
        </p>
      ) : null}

      <StyleSection
        locale={locale}
        capabilities={capabilities}
        value={value}
        onChange={onChange}
        disabled={disabled}
        presetsAdminOnly={capabilities.admin && capabilities.presetsAdminOnly === true}
        devFields={props.devFields}
        loadAdminFields={props.loadAdminFields}
        adminFields={props.adminFields}
        {...(testing.length ? { moreSettingsSlot: <NoteLine locale={locale} k="testingHint" attr="data-voice-testing-hint" />, scaleTags: Object.fromEntries(testing.map((k) => [k, vmText(locale, "testing")])) } : {})}
      />
      {/* Q2 (VP): « Écouter » plays the voice alone; the style is heard at the mic: ONE sentence, UNDER the style. */}
      {voiceChoice && props.listenHint && (props.voices.some((v) => v.sampleUrl) || props.currentVoiceOutsideList?.sampleUrl) ? (
        <NoteLine locale={locale} k={showTest ? "listenHintMic" : "listenHint"} attr="data-voice-listen-hint" />
      ) : null}
    </div>
  );

  return (
    <div
      data-voice-module
      className={`vm-module @container font-[family-name:var(--vm-font)] text-[var(--vm-text)] ${showTest ? "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-6" : ""}`}
    >
      {panel}
      {showTest && (
        <div className="@container col-span-2 min-w-0 @3xl:sticky @3xl:top-4 @3xl:col-span-1 @3xl:w-[22rem]" data-voice-test-column>
          <TestCard
            locale={locale}
            startTest={startTest}
            draft={value}
            disabled={disabled}
            {...(props.testUsesDraft !== undefined ? { testUsesDraft: props.testUsesDraft } : {})}
            {...(props.dirty !== undefined ? { dirty: props.dirty } : {})}
          />
        </div>
      )}
    </div>
  );
}
