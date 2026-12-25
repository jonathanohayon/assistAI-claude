// The module's own lines drawn from DATA (VoiceModuleProps.engineStatus, languageNote, voiceNote, listenHint,
// testingScales): the strings are ./messages.ts (copied from today's vox keys, cited there), never site JSX.
// Hook-free; every colour a bare --vm-* token.
import type { ReactNode } from "react";

import { vmText, type VoiceModuleMessages } from "./messages";
import type { VoiceEngineStatus, VoiceModuleLocale, VoiceModuleProps, VoiceOption, VoiceTestAgentCount, VoiceTestOtherEngine } from "./types";

const NOTE = "m-0 text-xs text-[var(--vm-muted)]";

/** A template with <engine>…</engine> spans: an engine's name never breaks inside itself. */
export function withEngineName(template: string): ReactNode[] {
  // split() with one capture group: text, name, text, name, …, text.
  return template.split(/<engine>([\s\S]*?)<\/engine>/).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <span key={i} className="whitespace-nowrap" data-voice-engine-name>
        {part}
      </span>
    ),
  );
}

/**
 * Today's EngineSelect lines under the engine row. The wrapper carries data-voice-engine-status: the bundle guard
 * (scripts/tenant-bundle-match.mjs) cuts it out with the engine <select>, the only places engine names render.
 */
export function EngineStatusLines({ locale, status }: { locale: VoiceModuleLocale; status: VoiceEngineStatus }) {
  if (!status.adminPinned && !status.autoMeans && !status.storedMismatch) return null;
  return (
    <div className="flex flex-col gap-1" data-voice-engine-status>
      {status.adminPinned ? (
        <span className="text-xs font-semibold text-[var(--vm-admin)]" data-voice-admin-pinned>
          {vmText(locale, "adminOnly")}
        </span>
      ) : null}
      {status.autoMeans ? (
        <p className={NOTE} data-voice-auto-means>
          {withEngineName(vmText(locale, "autoMeans", { name: status.autoMeans }))}
        </p>
      ) : null}
      {status.storedMismatch ? (
        <p className={NOTE} data-voice-stored-mismatch>
          {withEngineName(vmText(locale, "storedMismatch", { name: status.storedMismatch.engine, language: status.storedMismatch.language }))}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The engine on screen is in testing (its answers may be misreported): a plain sentence, never a colour alone. The
 * region is mounted BEFORE the line, so a screen reader reads it when the choice brings it up. No engine name in it.
 */
export function EngineInTestLine({ locale, id, shown }: { locale: VoiceModuleLocale; id: string; shown: boolean }) {
  return (
    // Empty, it takes back the panel's gap (gap-5): held in the page, never a hole in it.
    <div role="status" className={shown ? "-mt-3" : "-mt-5"} data-voice-engine-in-test={shown ? "on" : "off"}>
      {shown ? <p id={id} className="m-0 text-sm font-semibold text-[var(--vm-text)]">{vmText(locale, "engineInTest")}</p> : null}
    </div>
  );
}

/**
 * On the test card: the mic test runs on another engine than the selected one. The same wrapper attribute as the
 * status lines above: an engine's name renders only inside it (the bundle guard's cut).
 */
export function TestEngineLine({ locale, name }: { locale: VoiceModuleLocale; name: string | null }) {
  return (
    <div data-voice-engine-status>
      <p className="m-0 rounded-2xl border border-[var(--vm-border)] px-3 py-2 text-start text-xs leading-snug text-[var(--vm-text)]" data-vm-test-engine>
        {name ? withEngineName(vmText(locale, "testEngine", { name })) : vmText(locale, "testEngineUnnamed")}
      </p>
    </div>
  );
}

/** On the test card, during a test: the engine it should run on did not start (data from the running session). */
export function TestEngineSwapLine({ locale, names }: { locale: VoiceModuleLocale; names: VoiceTestOtherEngine }) {
  return (
    <div data-voice-engine-status>
      <p role="status" className="m-0 rounded-2xl border border-[var(--vm-border)] px-3 py-2 text-start text-xs leading-snug text-[var(--vm-text)]" data-vm-test-engine-swap>
        {withEngineName(vmText(locale, "testEngineSwap", { requested: names.requested, name: names.used }))}
      </p>
    </div>
  );
}

/** The sentence for the customer's agent's totals. null = nothing to say yet (« not asked » waits for the test's end). */
export function testAgentText(locale: VoiceModuleLocale, count: VoiceTestAgentCount, over: boolean): string | null {
  const n = count.answered;
  const total = n + count.failed;
  if (total === 0) return over ? vmText(locale, "testAgentNotAsked") : null;
  if (n === 0) return vmText(locale, "testAgentNoAnswer");
  if (n === total) return vmText(locale, n === 1 ? "testAgentAnsweredOne" : "testAgentAnswered", { n });
  return vmText(locale, n === 1 ? "testAgentSomeOne" : "testAgentSome", { n, total });
}

/** On the test card, during and after a test: what happened with the customer's agent (counts only). */
export function TestAgentLine({ locale, count, over }: { locale: VoiceModuleLocale; count: VoiceTestAgentCount; over: boolean }) {
  const text = testAgentText(locale, count, over);
  if (!text) return null;
  return (
    <p
      role="status"
      data-vm-test-agent
      className="m-0 rounded-2xl border border-[var(--vm-border)] px-3 py-2 text-center text-sm font-semibold leading-snug text-[var(--vm-text)]"
    >
      {text}
    </p>
  );
}

/** The voice note's message key: the « Écoutez-la » form only when the SELECTED card has a sample. */
export function voiceNoteKey(note: NonNullable<VoiceModuleProps["voiceNote"]>, selected: VoiceOption | undefined): keyof VoiceModuleMessages {
  if (note === "chooseVoice" || note === "chooseVoiceEngine") return note;
  return selected?.sampleUrl ? note : note === "closestEngine" ? "closestEngineNoSample" : "closestLanguageNoSample";
}

export function NoteLine({ locale, k, attr }: { locale: VoiceModuleLocale; k: keyof VoiceModuleMessages; attr: string }) {
  return (
    <p className={NOTE} {...{ [attr]: k }}>
      {vmText(locale, k)}
    </p>
  );
}
