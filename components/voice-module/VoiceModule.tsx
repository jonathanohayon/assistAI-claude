"use client";

// The ONE voice module's root (contract and final layout: ./types.ts). Top to bottom:
//   (no summary line: VP 17/12, each fact once; the summary STRING is ./summary.ts, for a host) · engine row (capability engineRow) · call-language row (capability languageRow) · the voice
//   cards (capability voiceChoice, absent = on; off → the voiceChoiceNote line instead) · <StyleSection> · the
//   « Écouter » hint (Q2: under the style it speaks of) · <TestCard> (capability micTest + a startTest).
// Q3 (VP items 5, 9): `saved` (« Modifié » on the disclosures + « Réinitialiser » per control) and `engineHidden`
// (one sentence in a held slot) go to <StyleSection>. GATE (VP 17/12): the sentences say « Ce moteur… », so
// engineHidden reaches the section ONLY with capabilities.engineRow (an engine row on screen); otherwise it is
// ignored: no sentence, no held slot, the control simply absent; the « Écouter » player and the admin chunk load on first use only
// (VoiceCards: the player module on the first « Écouter »; the developer disclosure: the admin chunk on its first open).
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

import { editedControls, shownCarries, testCoverage } from "./test-coverage";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import "./voice-module.css";

import { forceFocusRing, isNewRefusal, NO_FIELD_ERRORS, planFieldErrors, visibleEngines, type FieldErrorMap } from "./field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "./FieldErrorLine";
import { vmText } from "./messages";
import { EngineInTestLine, EngineStatusLines, NoteLine, TestEngineLine, voiceNoteKey } from "./notes";
import { StyleSection } from "./StyleSection";
import { TestCard } from "./TestCard";
import type { VoiceModuleProps } from "./types";
import { VoiceCards } from "./VoiceCards";

export { stopVoicePreview } from "./VoiceCards";

const FOCUS = "focus-visible:focus-ring";
const LABEL = "text-sm font-semibold text-[var(--vm-text)]";
const SELECT = `vm-select min-h-11 w-full min-w-0 cursor-pointer rounded-[var(--vm-radius-field)] border border-[var(--vm-border)] bg-[var(--vm-surface)] px-3 text-sm text-[var(--vm-text)] disabled:cursor-not-allowed disabled:opacity-60 @md:w-auto @md:max-w-72 ${FOCUS}`;

// Moved to ./field-errors.ts (the refusal placement reads it too); re-exported here, unchanged.
export { visibleEngines };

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
  const engineNoteId = useId();
  const languageId = useId();
  const styleId = useId();

  const engines = capabilities.engineRow ? visibleEngines(props.engines, capabilities, value.engineId) : [];
  const languages = capabilities.languageRow ? (props.languages ?? []) : [];
  const showTest = capabilities.micTest && startTest !== undefined;
  // A voice (or a language) still to choose: the live test waits, with the same line beside its button.
  const holdKey = props.voiceNote === "chooseVoice" || props.voiceNote === "chooseVoiceEngine" ? props.voiceNote : props.languageNote;
  // The voice cards and their lines (absent capability = on; vox's lend-voice role turns it off).
  const voiceChoice = capabilities.voiceChoice !== false;
  // « en test »: an admin's view only (as today), and only on a scale the module shows.
  const testing = capabilities.admin ? (props.testingScales ?? []).filter((k) => capabilities.fineScales.includes(k)) : [];
  // A refused save, ON its controls (./field-errors.ts): the sentence per control, then (a NEW refusal only) the
  // focus on the first invalid control, its disclosure opened first, and one polite announcement.
  const errorPrefix = useId();
  const errors: FieldErrorMap = props.fieldErrors?.length ? planFieldErrors(props.fieldErrors, props, locale, errorPrefix) : NO_FIELD_ERRORS;
  const root = useRef<HTMLDivElement>(null);
  const placedTexts = Object.values(errors)
    .map((e) => e.text)
    .join(" ");
  // Per new `fieldErrors` (adjusted during render, React's « storing information from previous renders »): a NEW
  // refusal with a placed sentence bumps `reveal` (the disclosures open, the effect below focuses) and announces.
  const [seen, setSeen] = useState<{ ids?: readonly string[]; prev?: readonly string[]; reveal: number; announce: string }>({ reveal: 0, announce: "" });
  if (seen.ids !== props.fieldErrors) {
    const fresh = isNewRefusal(seen.ids, props.fieldErrors) && placedTexts !== "";
    setSeen({
      ids: props.fieldErrors,
      prev: seen.ids,
      reveal: fresh ? seen.reveal + 1 : seen.reveal,
      announce: fresh ? placedTexts : props.fieldErrors?.length ? seen.announce : "",
    });
  }
  const { reveal, announce } = seen;
  useEffect(() => {
    if (reveal === 0 || !isNewRefusal(seen.prev, seen.ids)) return;
    // After the disclosures opened (their render): the first control in error, in document order. The ONE focus the
    // module moves outside a user event, and only behind isNewRefusal(): the owner's own save was just refused
    // (scripts/tests/voice-module-scroll-writers.test.ts allows exactly that).
    // VP 17/12: the person SEES where they are taken, on every browser: the forced ring (data-vm-force-ring, removed on
    // the control's next input / blur) + the error border (data-vm-invalid). `focusVisible` is passed too (harmless
    // where unsupported, never relied on; TS's FocusOptions lacks the key: a widened type).
    const frame = requestAnimationFrame(() => {
      const target = firstInvalidTarget(root.current);
      if (!target) return;
      forceFocusRing(target);
      target.focus({ focusVisible: true } as FocusOptions & { focusVisible: boolean });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per reveal (a new refusal), never per re-render
  }, [reveal]);

  const panel = (
    <div className="@container col-span-2 flex min-w-0 flex-col gap-5 @3xl:col-span-1" data-voice-panel>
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
            aria-invalid={ariaInvalid(errors.engine)}
            data-vm-invalid={ariaInvalid(errors.engine) ? "" : undefined}
            aria-describedby={describedBy(props.engineInTest ? engineNoteId : undefined, errors.engine?.domId)}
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
      {engines.length > 0 && <FieldErrorLine error={errors.engine} />}
      {engines.length > 0 && props.engineStatus ? <EngineStatusLines locale={locale} status={props.engineStatus} /> : null}
      {engines.length > 0 && props.engineInTest !== undefined ? <EngineInTestLine locale={locale} id={engineNoteId} shown={props.engineInTest} /> : null}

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
            aria-invalid={ariaInvalid(errors.language)}
            data-vm-invalid={ariaInvalid(errors.language) ? "" : undefined}
            aria-describedby={describedBy(errors.language?.domId)}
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
      {languages.length >= 2 && <FieldErrorLine error={errors.language} />}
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
            {...(errors.voice ? { errorId: errors.voice.domId } : {})}
            sampleLanguage={props.sampleLanguage}
            callLanguage={languages.length > 0 ? value.language : undefined}
          />
          <FieldErrorLine error={errors.voice} />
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
        speedKind={props.speedKind}
        paceBarely={props.paceBarely}
        loadAdminFields={props.loadAdminFields}
        adminFields={props.adminFields}
        errors={errors}
        reveal={reveal}
        idBase={styleId}
        testShown={!!showTest}
        {...(props.saved ? { saved: props.saved } : {})}
        {...(capabilities.engineRow && props.engineHidden ? { engineHidden: props.engineHidden } : {})}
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
      ref={root}
      data-voice-module
      className={`vm-module @container font-[family-name:var(--vm-font)] text-[var(--vm-text)] ${showTest ? "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-6" : ""}`}
    >
      {panel}
      {/* The refusal's sentences, announced once per NEW refusal (the controls carry them visibly). */}
      <p className="sr-only" aria-live="polite" data-vm-field-errors-live>
        {announce}
      </p>
      {showTest && (
        <div className="@container col-span-2 min-w-0 @3xl:sticky @3xl:top-4 @3xl:col-span-1 @3xl:w-[22rem]" data-voice-test-column>
          <TestCard
            locale={locale}
            startTest={startTest}
            draft={value}
            disabled={disabled}
            {...(holdKey ? { hold: vmText(locale, holdKey) } : {})}
            {...(props.testUsesDraft !== undefined ? { testUsesDraft: props.testUsesDraft } : {})}
            {...(props.testUsesDraft && props.testCarries
              ? {
                  // VP 18/12: is every edited control one the test carries? (./test-coverage.ts)
                  testCoverage: testCoverage(editedControls(props.value, props.saved, props.capabilities), props.testCarries),
                  testCarried: shownCarries(props.testCarries, props.capabilities),
                }
              : {})}
            {...(props.dirty !== undefined ? { dirty: props.dirty } : {})}
            {...(props.testAccountAction ? { accountAction: props.testAccountAction } : {})}
            {...(props.testAnchor ? { anchor: props.testAnchor } : {})}
            {...(engines.length > 0 && props.testEngine ? { note: <TestEngineLine locale={locale} name={props.testEngine.name} /> } : {})}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The element to focus for the first control in error (document order). A radio group in error hands it to its tab
 * stop (the checked radio, else the first one): a group's own element is not focusable.
 */
export function firstInvalidTarget(root: ParentNode | null): HTMLElement | null {
  const first = root?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? null;
  if (!first) return null;
  const role = first.getAttribute("role");
  return role === "radiogroup" || role === "group" ? (first.querySelector<HTMLElement>('[tabindex="0"]') ?? first.querySelector<HTMLElement>('[role="radio"]')) : first;
}
