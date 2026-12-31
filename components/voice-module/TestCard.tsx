"use client";

// The « Tester en direct » card + its conversation box (reception's LiveTestPanelLK look), driven ONLY by the
// site's startTest() and the VoiceTestSession it resolves to: the server's limit (limitMs, null → no countdown),
// the conversation lines (onLine), the state (onState), who speaks (onSpeaking, optional), stop(). The module owns
// no transport (no room SDK here).
// Stops the session on « stop », on unmount, on pagehide, and when the server's limit is reached.
// Colours only through the [data-voice-module] tokens; logical properties (RTL).
// Split in two for the units: useTestCard (the state, hooks only: useState / useRef / useEffect) and
// TestCardView (the markup; its only hook scrolls the box).
//
// Q1 states (spec item 2): ready · asking for the microphone (startTest's onPhase "mic") · connecting · listening ·
// Tamara speaking (the room's active speaker is the agent) · ended, ALWAYS with its reason in a sentence: the time
// limit, « you stopped », the other side ended it, the connection lost, the microphone refused (+ the help for the
// viewer's OWN browser, ./mic-help), any other error. On ended the box keeps the last conversation; with none it is
// empty, no prompt (« Recommencer » is the instruction).

import type { TestCarry, TestCoverage } from "./test-coverage";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { AccountRefusalText } from "./account-refusal";
import { TestAgentLine, TestEngineSwapLine } from "./notes";
import { browserMicHelpTarget, micHelpKey, micHelpSentence, type MicHelpTarget } from "./mic-help";
import {
  formatClock,
  carryList,
  TEST_CARD_MESSAGES,
  isAccountRefusal,
  toVoiceTestFailure,
  voiceTestEndMessage,
  voiceTestErrorMessage,
  isVoiceTestReason,
  type VoiceTestEnd,
  type VoiceTestReason,
  type VoiceTestWait,
} from "./test-messages";
// The mic button's focus sign: the app's ring + band (FOCUS), the band widened to 6px so the ring is drawn
// OUTSIDE the button's 4px halo (ring-4 at 40%), on the card's surface (suite 90: on the halo it was < 3:1).
import { FOCUS } from "./style-classes";
import type {
  VoiceModuleDraft,
  VoiceModuleLocale,
  VoiceTestAccountAction,
  VoiceTestAgentCount,
  VoiceTestPhase,
  VoiceTestSession,
  VoiceTestSpeaker,
  VoiceTestOtherEngine,
  VoiceTestStartOptions,
  VoiceTestState,
} from "./types";

export interface TestCardProps {
  locale: VoiceModuleLocale;
  startTest: (draft: VoiceModuleDraft, options?: VoiceTestStartOptions) => Promise<VoiceTestSession>;
  /** The module's live value, handed to startTest at each start. */
  draft?: VoiceModuleDraft;
  /** The honest line's data (VoiceModuleProps.testUsesDraft / dirty). */
  testUsesDraft?: boolean;
  /** VP 18/12: how many of the edits the draft test carries, and the carried nouns for « some » (./test-coverage.ts). */
  testCoverage?: TestCoverage;
  testCarried?: readonly TestCarry[];
  dirty?: boolean;
  disabled?: boolean;
  /** Why the test can't start yet (a voice or a language still to choose): said under the button, which waits. */
  hold?: string;
  note?: ReactNode;
  /** The card's id, for a link that opens the page at it (absent = no id, not focusable). */
  anchor?: string;
  /** The link of an account refusal (VoiceModuleProps.testAccountAction). */
  accountAction?: VoiceTestAccountAction | null;
}

export type TestCardLine = { who: "agent" | "caller"; text: string };
/** "mic": the browser's microphone prompt is open (the adapter's onPhase). "ended" / "error": the card's end states. */
export type TestCardPhase = "idle" | "mic" | "connecting" | "live" | "ended" | "error";

/** The countdown's time source: the browser's by default; a unit passes a fake one. */
export type TestCardClock = {
  now: () => number;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
};

export const BROWSER_TEST_CARD_CLOCK: TestCardClock = {
  now: () => Date.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

/** How often the countdown reads the clock while live. */
export const TEST_CARD_TICK_MS = 250;
/** The one countdown announcement (spec: a timer must not chatter every second). */
export const TEST_CARD_ANNOUNCE_MS = 30_000;

export interface TestCardModel {
  phase: TestCardPhase;
  lines: readonly TestCardLine[];
  failure: { reason: VoiceTestReason; minutes: number | null; wait?: VoiceTestWait; metered?: boolean } | null;
  /** Why the last session ended normally (phase "ended"). */
  end: VoiceTestEnd | null;
  /** Who speaks now (live only; the session's onSpeaking). */
  speaking: VoiceTestSpeaker;
  /** The running (or last) test uses another engine than it should (the session's onOtherEngine); null → no line. */
  otherEngine: VoiceTestOtherEngine | null;
  /** What happened with the customer's agent in the running (or last) test (onAgentCount); null → no line. */
  agentCount: VoiceTestAgentCount | null;
  /** The server's limit for the running (or last) session; null → no countdown. */
  limitMs: number | null;
  /** ms left on the server's limit while live; null when the limit is unknown or not live. */
  remainingMs: number | null;
  start: () => void;
  stop: () => void;
  /** The running session offers a mute (VoiceTestSession.setMuted); false → no toggle. */
  canMute: boolean;
  muted: boolean;
  toggleMute: () => void;
}

const OPEN: readonly TestCardPhase[] = ["mic", "connecting", "live"];

export function useTestCard(props: TestCardProps, clock: TestCardClock = BROWSER_TEST_CARD_CLOCK): TestCardModel {
  const [phase, setPhase] = useState<TestCardPhase>("idle");
  const [lines, setLines] = useState<readonly TestCardLine[]>([]);
  const [failure, setFailure] = useState<TestCardModel["failure"]>(null);
  const [end, setEnd] = useState<VoiceTestEnd | null>(null);
  const [speaking, setSpeaking] = useState<VoiceTestSpeaker>(null);
  const [otherEngine, setOtherEngine] = useState<VoiceTestOtherEngine | null>(null);
  const [agentCount, setAgentCount] = useState<VoiceTestAgentCount | null>(null);
  const [limitMs, setLimitMs] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState<number>(0);
  const [canMute, setCanMute] = useState(false);
  const [muted, setMuted] = useState(false);

  const clockRef = useRef(clock);
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
  });
  // The phase ahead of the render (a second click, a late callback see it).
  const phaseRef = useRef<TestCardPhase>("idle");
  const limitRef = useRef<number | null>(null);
  const meteredRef = useRef(false);
  const sessionRef = useRef<VoiceTestSession | null>(null);
  const unsubsRef = useRef<(() => void)[]>([]);
  // Bumped by every start / stop / unmount: a late startTest() result or callback from an earlier run is dropped.
  const runRef = useRef(0);

  const go = (p: TestCardPhase) => {
    phaseRef.current = p;
    setPhase(p);
  };
  const release = () => {
    for (const u of unsubsRef.current.splice(0)) u();
    const s = sessionRef.current;
    sessionRef.current = null;
    s?.stop();
    setSpeaking(null);
  };
  const finish = (e: VoiceTestEnd) => {
    setEnd(e);
    go("ended");
  };
  const fail = (f: { reason: VoiceTestReason; minutes: number | null; wait?: VoiceTestWait }) => {
    setFailure({ ...f, metered: meteredRef.current });
    go("error");
  };
  /** The card's own end: the user's « stop » (default), or its countdown reaching the server's limit. */
  const stopWith = (e: VoiceTestEnd) => {
    runRef.current++;
    const wasOpen = OPEN.includes(phaseRef.current);
    release();
    if (wasOpen) finish(e);
  };
  const stop = () => stopWith({ kind: "stopped" });

  const start = () => {
    const p = phaseRef.current;
    if (OPEN.includes(p) || propsRef.current.disabled || propsRef.current.hold) return;
    const mine = ++runRef.current;
    const alive = () => mine === runRef.current;
    setLines([]);
    setFailure(null);
    setEnd(null);
    setSpeaking(null);
    setOtherEngine(null);
    setAgentCount(null);
    setLimitMs(null);
    limitRef.current = null;
    meteredRef.current = false;
    setStartedAt(null);
    setCanMute(false);
    setMuted(false);
    go("connecting");
    const p0 = propsRef.current;
    const options: VoiceTestStartOptions = {
      onPhase: (ph: VoiceTestPhase) => {
        if (!alive() || phaseRef.current === "live") return;
        go(ph === "mic" ? "mic" : "connecting");
      },
    };
    // A site without a draft (a unit's bare card) still gets the options as the 2nd argument.
    (p0.startTest as (d: VoiceModuleDraft | undefined, o: VoiceTestStartOptions) => Promise<VoiceTestSession>)(p0.draft, options).then(
      (session) => {
        if (!alive()) {
          // Stopped, restarted or unmounted while it connected: close it now.
          session.stop();
          return;
        }
        sessionRef.current = session;
        const limit = typeof session.limitMs === "number" && Number.isFinite(session.limitMs) && session.limitMs > 0 ? session.limitMs : null;
        setLimitMs(limit);
        limitRef.current = limit;
        meteredRef.current = session.metered === true;
        setCanMute(typeof session.setMuted === "function");
        const t0 = clockRef.current.now();
        setStartedAt(t0);
        setNow(t0);
        go("live");
        unsubsRef.current.push(
          session.onLine((line) => {
            if (!alive()) return;
            if (!line || typeof line.text !== "string" || !line.text.trim()) return;
            setLines((prev) => [...prev, { who: line.who === "caller" ? "caller" : "agent", text: line.text.trim() }]);
          }),
          session.onState((state: VoiceTestState, detail?: { reason?: string }) => {
            if (!alive()) return;
            if (state === "ended") {
              runRef.current++;
              release();
              const r = detail?.reason;
              if (r === "limit") finish({ kind: "limit", limitMs: limitRef.current });
              else if (isVoiceTestReason(r)) fail(toVoiceTestFailure(r));
              else finish({ kind: "remote" });
            } else if (state === "error") {
              runRef.current++;
              release();
              fail(toVoiceTestFailure(detail?.reason ?? "connection_lost"));
            }
            // "connecting" / "live": the card is already live once startTest() resolved.
          }),
        );
        if (typeof session.onOtherEngine === "function") {
          unsubsRef.current.push(
            session.onOtherEngine((names) => {
              if (alive()) setOtherEngine(names);
            }),
          );
        }
        if (typeof session.onAgentCount === "function") {
          unsubsRef.current.push(
            session.onAgentCount((count) => {
              if (alive()) setAgentCount(count);
            }),
          );
        }
        if (typeof session.onSpeaking === "function") {
          unsubsRef.current.push(
            session.onSpeaking((who) => {
              if (!alive()) return;
              setSpeaking(who === "agent" || who === "caller" ? who : null);
            }),
          );
        }
      },
      (e: unknown) => {
        if (!alive()) return;
        fail(toVoiceTestFailure(e));
      },
    );
  };

  // The countdown's clock, while live with a known limit.
  const ticking = phase === "live" && limitMs !== null;
  useEffect(() => {
    if (!ticking) return;
    const c = clockRef.current;
    const id = c.setInterval(() => setNow(c.now()), TEST_CARD_TICK_MS);
    return () => c.clearInterval(id);
  }, [ticking]);

  const remainingMs = phase === "live" && limitMs !== null && startedAt !== null ? Math.max(0, limitMs - (now - startedAt)) : null;

  // The server's limit is reached: the session is closed here too (the server closes its side at ITS clock).
  const expired = remainingMs === 0;
  useEffect(() => {
    if (expired) stopWith({ kind: "limit", limitMs: limitRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stopWith reads refs only
  }, [expired]);

  // Leaving the page or unmounting stops the session at once.
  useEffect(() => {
    const w = typeof window !== "undefined" ? window : null;
    const leave = () => stop();
    w?.addEventListener("pagehide", leave);
    const runs = runRef;
    return () => {
      w?.removeEventListener("pagehide", leave);
      runs.current++;
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount / unmount only
  }, []);

  const toggleMute = () => {
    const s = sessionRef.current;
    if (!s?.setMuted || phaseRef.current !== "live") return;
    const next = !muted;
    s.setMuted(next);
    setMuted(next);
  };

  return { phase, lines, failure, end, speaking, otherEngine, agentCount, limitMs, remainingMs, start, stop, canMute, muted, toggleMute };
}

export function TestCard(props: TestCardProps) {
  const model = useTestCard(props);
  return (
    <TestCardView locale={props.locale} disabled={props.disabled} hold={props.hold} note={props.note} anchor={props.anchor} testUsesDraft={props.testUsesDraft} testCoverage={props.testCoverage} testCarried={props.testCarried} dirty={props.dirty} accountAction={props.accountAction} model={model} />
  );
}

/** Digits, times and figures (« 9:30 », « 11 », « 1.5 ») inside a line: each is isolated in a <bdi>. */
const FIGURE = /\d+(?:[:.,/]\d+)*/g;

/** A line's text with its figures isolated (VP: a time inside a Hebrew sentence keeps its own order). */
export function isolateFigures(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(FIGURE)) {
    const i = m.index ?? 0;
    if (i > at) out.push(text.slice(at, i));
    out.push(<bdi key={i}>{m[0]}</bdi>);
    at = i + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** One conversation line: the speaker's label above its bubble (never colour / side only). */
export function TestCardLineView({ line, locale }: { line: TestCardLine; locale: VoiceModuleLocale }) {
  const caller = line.who === "caller";
  return (
    <div data-vm-line={line.who} className={`flex flex-col gap-1 ${caller ? "items-end" : "items-start"}`}>
      <span className="vm-who px-1 text-xs font-semibold text-[var(--vm-muted)]">{TEST_CARD_MESSAGES[locale].who[line.who]}</span>
      <p
        dir="auto"
        className={`vm-bubble m-0 max-w-[80%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-start text-[13px] leading-snug ${
          caller ? "bg-[var(--vm-accent)] text-[var(--vm-accent-ink)]" : "border border-[var(--vm-border)] bg-[var(--vm-surface)]"
        }`}
      >
        {isolateFigures(line.text)}
      </p>
    </div>
  );
}

/**
 * The transcript box follows the latest line ONLY when a NEW line arrived since the last render (`count` > the count
 * it last showed). On mount the two are equal → false: the module writes no scroll on mount or hydration (suite 91:
 * a tile open makes exactly one page scroll write, the reveal). Pure (scripts/tests/voice-module-scroll-writers.test.ts).
 */
export function transcriptFollows(shown: number, count: number): boolean {
  return count > shown;
}

export function TestCardView({
  locale,
  disabled,
  hold,
  note,
  anchor,
  testUsesDraft,
  testCoverage = "all",
  testCarried = [],
  dirty,
  model,
  micHelp,
  accountAction,
}: {
  locale: VoiceModuleLocale;
  disabled?: boolean;
  hold?: string;
  note?: ReactNode;
  anchor?: string;
  testUsesDraft?: boolean;
  testCoverage?: TestCoverage;
  testCarried?: readonly TestCarry[];
  dirty?: boolean;
  model: Pick<TestCardModel, "phase" | "lines" | "failure" | "remainingMs" | "start" | "stop" | "canMute" | "muted" | "toggleMute"> &
    Partial<Pick<TestCardModel, "end" | "speaking" | "limitMs" | "otherEngine" | "agentCount">>;
  /** The viewer's browser for the « micro bloqué » help; absent → read from navigator (client only). */
  micHelp?: MicHelpTarget;
  accountAction?: VoiceTestAccountAction | null;
}) {
  const m = TEST_CARD_MESSAGES[locale];
  const ids = useId();
  const reasonId = `${ids}-reason`;
  const convId = `${ids}-conversation`;
  const captionId = `${ids}-caption`;
  // The box scrolls to the latest line, only when a NEW line arrives: nothing is written on mount (a tile open
  // must make exactly one page scroll write, the reveal: suite 91).
  const boxRef = useRef<HTMLDivElement | null>(null);
  const count = model.lines.length;
  const shown = useRef(count);
  useEffect(() => {
    const grew = transcriptFollows(shown.current, count);
    shown.current = count;
    const el = boxRef.current;
    if (grew && el) el.scrollTop = el.scrollHeight;
  }, [count]);
  const { phase, lines, failure, remainingMs } = model;
  const end = model.end ?? null;
  const limitMs = model.limitMs ?? null;
  const live = phase === "live";
  const asking = phase === "mic";
  const connecting = phase === "connecting";
  const busy = asking || connecting;
  const over = phase === "ended" || phase === "error";
  const agentSpeaking = live && model.speaking === "agent";
  const micBlocked = phase === "error" && failure?.reason === "mic_refused";

  const status = micBlocked
    ? m.status.micBlocked
    : agentSpeaking
      ? m.status.speaking
      : phase === "error"
        ? m.status.error
        : m.status[phase];
  const held = !!hold && !live && !connecting && !asking;
  const caption = held ? hold : over ? m.restart : asking ? m.hintMic : connecting ? m.hintConnecting : live ? m.hintLive : m.hintIdle;

  // The ended callout: a failure (danger edge, role=alert) or a normal end (neutral).
  let callout: ReactNode = null;
  if (phase === "error" && failure) {
    if (micBlocked) {
      const target = micHelp !== undefined ? micHelp : browserMicHelpTarget();
      callout = (
        <div
          id={reasonId}
          role="alert"
          data-vm-test-error="mic_refused"
          className="rounded-2xl border border-[var(--vm-danger)] border-s-4 px-3 py-2 text-start text-sm leading-snug text-[var(--vm-danger-text)]"
        >
          <p className="m-0 font-semibold">{m.errors.mic_refused}</p>
          <p className="m-0 mt-1" data-vm-mic-help={micHelpKey(target)}>
            {micHelpSentence(locale, target)}
          </p>
        </div>
      );
    } else {
      callout = (
        <p
          id={reasonId}
          role="alert"
          data-vm-test-error={failure.reason}
          className="m-0 rounded-2xl border border-[var(--vm-danger)] border-s-4 px-3 py-2 text-start text-sm leading-snug text-[var(--vm-danger-text)]"
        >
          {isAccountRefusal(failure.reason) ? (
            <AccountRefusalText locale={locale} reason={failure.reason} action={accountAction} />
          ) : (
            voiceTestErrorMessage(locale, failure.reason, failure.minutes, failure.metered === true, null, failure.wait ?? null)
          )}
        </p>
      );
    }
  } else if (phase === "ended" && end) {
    callout = (
      <p
        id={reasonId}
        data-vm-test-end={end.kind}
        className="m-0 rounded-2xl border border-[var(--vm-border)] px-3 py-2 text-start text-sm leading-snug text-[var(--vm-text)]"
      >
        {voiceTestEndMessage(locale, end)}
      </p>
    );
  }

  const dot = (
    <span
      aria-hidden
      className={`h-2 w-2 rounded-full ${
        phase === "error"
          ? "bg-[var(--vm-danger)]"
          : busy
            ? "bg-[var(--vm-muted)] motion-safe:animate-pulse"
            : live
              ? "bg-[var(--vm-ring)] motion-safe:animate-pulse"
              : phase === "ended"
                ? "bg-[var(--vm-muted)]"
                : "bg-[var(--vm-ring)]"
      }`}
    />
  );
  const bars = (
    <span aria-hidden className="vm-bars inline-flex h-3 items-end gap-0.5" data-vm-test-bars>
      <span className="h-1.5 w-[3px] rounded-full bg-[var(--vm-accent)]" />
      <span className="h-3 w-[3px] rounded-full bg-[var(--vm-accent)]" />
      <span className="h-2 w-[3px] rounded-full bg-[var(--vm-accent)]" />
    </span>
  );
  const announce30 = live && remainingMs !== null && limitMs !== null && limitMs > TEST_CARD_ANNOUNCE_MS && remainingMs <= TEST_CARD_ANNOUNCE_MS;

  return (
    <section
      {...(anchor ? { id: anchor, tabIndex: -1, "aria-labelledby": `${ids}-title` } : {})}
      data-vm-test={phase}
      className="vm-test relative overflow-hidden rounded-[var(--vm-radius-panel)] border border-[var(--vm-border)] bg-[var(--vm-surface)] p-5 shadow-[var(--vm-test-shadow)] @xs:p-6"
    >
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h3 {...(anchor ? { id: `${ids}-title` } : {})} className="min-w-0 font-display text-xl tracking-tight">{m.title}</h3>
        <p
          role="status"
          aria-live="polite"
          data-vm-test-state
          data-vm-test-speaking={agentSpeaking ? "agent" : undefined}
          className={`m-0 inline-flex shrink-0 items-center gap-2 rounded-full bg-[var(--vm-surface)] px-3 py-1 text-xs font-semibold ring-1 ring-inset ${
            phase === "error" ? "text-[var(--vm-danger-text)] ring-[var(--vm-danger)]" : "text-[var(--vm-accent)] ring-[var(--vm-ring)]"
          }`}
        >
          {agentSpeaking ? bars : dot}
          {status}
          {announce30 ? <span className="sr-only">{` ${m.thirtySeconds}`}</span> : null}
        </p>
      </header>

      {dirty ? (
        testUsesDraft ? (
          <p
            data-vm-test-honest="draft"
            data-vm-test-coverage={testCoverage}
            className="mb-4 rounded-2xl border border-[var(--vm-border)] border-s-4 border-s-[var(--vm-accent)] px-3 py-2 text-xs leading-snug text-[var(--vm-text)]"
          >
            {testCoverage === "none"
              ? m.saveThese
              : testCoverage === "some"
                ? `${m.testsUses.replace("{list}", carryList(locale, testCarried.map((c) => m.carryNouns[c])))} ${m.saveOthers}`
                : m.testsDraft}
          </p>
        ) : (
          <div
            data-vm-test-honest="saved"
            className="mb-4 rounded-2xl border border-[var(--vm-border)] px-3 py-2 text-xs leading-snug text-[var(--vm-text)]"
          >
            <p className="m-0">{m.testsSaved}</p>
            <p className="m-0 mt-0.5 font-semibold">{m.saveFirst}</p>
          </div>
        )
      ) : null}
      {note ? <div className="mb-4">{note}</div> : null}
      {model.otherEngine ? (
        <div className="mb-4">
          <TestEngineSwapLine locale={locale} names={model.otherEngine} />
        </div>
      ) : null}

      <div className="flex flex-col gap-5">
        <div className="flex flex-col items-center gap-3">
          {callout ? <div className="w-full">{callout}</div> : null}
          <button
            type="button"
            onClick={busy ? undefined : live ? model.stop : model.start}
            disabled={!busy && !live && disabled}
            aria-label={live ? m.stopAria : over ? m.restartAria : m.startAria}
            aria-disabled={busy || held || undefined} // busy: still focusable, so the keyboard stays here
            aria-describedby={held ? captionId : over && callout ? reasonId : undefined}
            data-vm-test-button
            className={`inline-flex h-24 w-24 items-center justify-center rounded-full text-[var(--vm-accent-ink)] shadow-[var(--vm-test-button-shadow)] ring-4 ring-[var(--vm-ring)]/40 transition-transform duration-300 [--focus-band-width:6px] ${FOCUS} disabled:cursor-not-allowed disabled:opacity-80 ${held ? "cursor-not-allowed opacity-50" : busy ? "cursor-not-allowed opacity-80" : "motion-safe:hover:scale-[1.06] motion-safe:active:scale-95"} ${
              busy ? "bg-[var(--vm-muted)]" : live ? "bg-[var(--vm-danger)]" : "bg-[var(--vm-accent)]"
            }`}
          >
            {connecting ? (
              <svg aria-hidden viewBox="0 0 24 24" fill="none" className="vm-spin h-9 w-9 motion-safe:animate-spin">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
                <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
              </svg>
            ) : live ? (
              <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-9 w-9">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            ) : over ? (
              <svg aria-hidden viewBox="0 0 24 24" fill="none" className="h-10 w-10" data-vm-test-restart-icon>
                <path d="M4 12a8 8 0 1 0 2.34-5.66" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />
                <path d="M4 4v4h4" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg aria-hidden viewBox="0 0 24 24" fill="none" className="h-10 w-10">
                <rect x="9" y="3" width="6" height="12" rx="3" fill="currentColor" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            )}
          </button>

          <p id={captionId} data-vm-test-caption className="m-0 max-w-[240px] text-center text-xs font-medium leading-relaxed text-[var(--vm-muted)]">
            {caption}
          </p>

          {live && model.canMute ? (
            <button
              type="button"
              onClick={model.toggleMute}
              aria-pressed={model.muted}
              data-vm-test-mute
              className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold ring-1 ring-inset ring-[var(--vm-border)] transition-colors ${FOCUS} ${
                model.muted ? "bg-[var(--vm-accent)] text-[var(--vm-accent-ink)]" : "bg-[var(--vm-surface)] text-[var(--vm-muted)]"
              }`}
            >
              {model.muted ? m.muted : m.mute}
            </button>
          ) : null}

          {remainingMs !== null && limitMs !== null ? (
            <div role="timer" aria-label={m.remaining} className="flex w-full max-w-[240px] flex-col gap-1.5">
              <p className="m-0 flex items-baseline justify-center gap-2 text-sm text-[var(--vm-muted)]">
                <span aria-hidden>{m.remaining}</span>
                <span data-vm-test-countdown dir="ltr" className="font-mono font-semibold tabular-nums text-[var(--vm-text)]">
                  {formatClock(remainingMs)}
                </span>
              </p>
              <span aria-hidden className="block h-1 w-full overflow-hidden rounded-full bg-[var(--vm-border)]">
                <span
                  className="vm-meter block h-full rounded-full bg-[var(--vm-accent)] transition-[width] duration-200"
                  style={{ width: `${Math.max(0, Math.min(100, (remainingMs / limitMs) * 100))}%` }}
                />
              </span>
            </div>
          ) : remainingMs !== null ? (
            <p role="timer" aria-label={m.remaining} className="m-0 text-sm">
              <span data-vm-test-countdown dir="ltr" className="font-mono tabular-nums text-[var(--vm-accent)]">
                {formatClock(remainingMs)}
              </span>
            </p>
          ) : null}
        </div>

        {model.agentCount && (live || over) ? <TestAgentLine locale={locale} count={model.agentCount} over={over} /> : null}

        <div>
          <p
            id={convId}
            className={`mb-2 text-xs font-semibold text-[var(--vm-accent)] ${locale === "he" ? "" : "uppercase tracking-wider"}`}
          >
            {m.conversation}
          </p>
          <div
            ref={boxRef}
            role="log"
            aria-labelledby={convId}
            tabIndex={0}
            data-vm-test-box
            className={`flex max-h-[280px] min-h-[180px] flex-col gap-3 overflow-y-auto rounded-2xl border border-[var(--vm-border)] bg-[var(--vm-surface)] p-3 ${FOCUS}`}
          >
            {lines.length > 0 ? (
              lines.map((line, i) => <TestCardLineView key={i} line={line} locale={locale} />)
            ) : phase === "idle" ? (
              <p className="m-auto text-center text-xs leading-snug text-[var(--vm-muted)]">{held ? null : m.emptyIdle}</p>
            ) : live ? (
              <p className="m-auto text-center text-xs leading-snug text-[var(--vm-muted)]">{m.emptyLive}</p>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
