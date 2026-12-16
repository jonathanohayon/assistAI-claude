"use client";

// The « Tester en direct » card + its conversation box (reception's LiveTestPanelLK look), driven ONLY by the
// site's startTest() and the VoiceTestSession it resolves to: the server's limit (limitMs, null → no countdown),
// the conversation lines (onLine), the state (onState), stop(). The module owns no transport (no room SDK here).
// Stops the session on « stop », on unmount, on pagehide, and when the server's limit is reached.
// Colours only through the [data-voice-module] variables (fallback = reception's hex); logical properties (RTL).
// Split in two for the units: useTestCard (the state, hooks only: useState / useRef / useEffect) and
// TestCardView (the markup; its only hook scrolls the box).

import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  formatClock,
  TEST_CARD_MESSAGES,
  toVoiceTestFailure,
  voiceTestErrorMessage,
  type VoiceTestReason,
} from "./test-messages";
// The mic button's focus sign: the app's ring + band (FOCUS), the band widened to 6px so the ring is drawn
// OUTSIDE the button's 4px halo (ring-4 at 40%), on the card's surface (suite 90: on the halo it was < 3:1).
import { FOCUS } from "./style-classes";
import type { VoiceModuleDraft, VoiceModuleLocale, VoiceTestSession, VoiceTestState } from "./types";

export interface TestCardProps {
  locale: VoiceModuleLocale;
  startTest: (draft: VoiceModuleDraft) => Promise<VoiceTestSession>;
  /** The module's live value, handed to startTest at each start. */
  draft?: VoiceModuleDraft;
  /** The honest line's data (VoiceModuleProps.testUsesDraft / dirty). */
  testUsesDraft?: boolean;
  dirty?: boolean;
  disabled?: boolean;
  note?: ReactNode;
}

export type TestCardLine = { who: "agent" | "caller"; text: string };
export type TestCardPhase = "idle" | "connecting" | "live" | "ended" | "error";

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

export interface TestCardModel {
  phase: TestCardPhase;
  lines: readonly TestCardLine[];
  failure: { reason: VoiceTestReason; minutes: number | null } | null;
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

export function useTestCard(props: TestCardProps, clock: TestCardClock = BROWSER_TEST_CARD_CLOCK): TestCardModel {
  const [phase, setPhase] = useState<TestCardPhase>("idle");
  const [lines, setLines] = useState<readonly TestCardLine[]>([]);
  const [failure, setFailure] = useState<TestCardModel["failure"]>(null);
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
  };
  const stop = () => {
    runRef.current++;
    const wasOpen = phaseRef.current === "connecting" || phaseRef.current === "live";
    release();
    if (wasOpen) go("ended");
  };

  const start = () => {
    const p = phaseRef.current;
    if (p === "connecting" || p === "live" || propsRef.current.disabled) return;
    const mine = ++runRef.current;
    const alive = () => mine === runRef.current;
    setLines([]);
    setFailure(null);
    setLimitMs(null);
    setStartedAt(null);
    setCanMute(false);
    setMuted(false);
    go("connecting");
    const p0 = propsRef.current;
    (p0.draft ? p0.startTest(p0.draft) : (p0.startTest as (d?: VoiceModuleDraft) => Promise<VoiceTestSession>)()).then(
      (session) => {
        if (!alive()) {
          // Stopped, restarted or unmounted while it connected: close it now.
          session.stop();
          return;
        }
        sessionRef.current = session;
        const limit = typeof session.limitMs === "number" && Number.isFinite(session.limitMs) && session.limitMs > 0 ? session.limitMs : null;
        setLimitMs(limit);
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
              go("ended");
            } else if (state === "error") {
              runRef.current++;
              release();
              setFailure(toVoiceTestFailure(detail?.reason ?? "connection_lost"));
              go("error");
            }
            // "connecting" / "live": the card is already live once startTest() resolved.
          }),
        );
      },
      (e: unknown) => {
        if (!alive()) return;
        setFailure(toVoiceTestFailure(e));
        go("error");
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
    if (expired) stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stop reads refs only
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

  return { phase, lines, failure, limitMs, remainingMs, start, stop, canMute, muted, toggleMute };
}

export function TestCard(props: TestCardProps) {
  const model = useTestCard(props);
  return (
    <TestCardView locale={props.locale} disabled={props.disabled} note={props.note} testUsesDraft={props.testUsesDraft} dirty={props.dirty} model={model} />
  );
}

const HEBREW_OR_ARABIC = /[֐-׿؀-ۿיִ-ﭏ]/;

export function TestCardView({
  locale,
  disabled,
  note,
  testUsesDraft,
  dirty,
  model,
}: {
  locale: VoiceModuleLocale;
  disabled?: boolean;
  note?: ReactNode;
  testUsesDraft?: boolean;
  dirty?: boolean;
  model: Pick<TestCardModel, "phase" | "lines" | "failure" | "remainingMs" | "start" | "stop" | "canMute" | "muted" | "toggleMute">;
}) {
  const m = TEST_CARD_MESSAGES[locale];
  // The box scrolls to the latest line, only when a NEW line arrives: nothing is written on mount (a tile open
  // must make exactly one page scroll write, the reveal: suite 91).
  const boxRef = useRef<HTMLDivElement | null>(null);
  const count = model.lines.length;
  const shown = useRef(count);
  useEffect(() => {
    const grew = count > shown.current;
    shown.current = count;
    const el = boxRef.current;
    if (grew && el) el.scrollTop = el.scrollHeight;
  }, [count]);
  const { phase, lines, failure, remainingMs } = model;
  const live = phase === "live";
  const connecting = phase === "connecting";
  const errorLine = phase === "error" && failure ? voiceTestErrorMessage(locale, failure.reason, failure.minutes) : null;

  const dot =
    phase === "error"
      ? "bg-[var(--vm-danger)]"
      : connecting
        ? "bg-[var(--vm-muted)] motion-safe:animate-pulse"
        : live
          ? "bg-[var(--vm-ring)] motion-safe:animate-pulse"
          : "bg-[var(--vm-ring)]";

  return (
    <section
      data-vm-test={phase}
      className="vm-test relative overflow-hidden rounded-[var(--vm-radius-panel)] border border-[var(--vm-border)] bg-[var(--vm-surface)] p-5 shadow-[var(--vm-test-shadow)] sm:p-6"
    >
      <header className="mb-5 flex items-center justify-between gap-3">
        <h3 className="min-w-0 font-display text-xl tracking-tight">{m.title}</h3>
        <p
          role="status"
          aria-live="polite"
          data-vm-test-state
          className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[var(--vm-surface)] px-2.5 py-1 text-[10px] font-semibold text-[var(--vm-accent)] ring-1 ring-inset ring-[var(--vm-ring)]"
        >
          <span aria-hidden className={`h-2 w-2 rounded-full ${dot}`} />
          {m.status[phase]}
        </p>
      </header>

      {dirty ? (
        <p
          data-vm-test-honest={testUsesDraft ? "draft" : "saved"}
          className="mb-4 rounded-2xl border border-[var(--vm-border)] px-3 py-2 text-[11px] leading-snug text-[var(--vm-muted)]"
        >
          {testUsesDraft ? m.testsDraft : m.saveFirst}
        </p>
      ) : null}
      {note ? <div className="mb-4">{note}</div> : null}

      <div className="flex flex-col gap-5">
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={live ? model.stop : model.start}
            disabled={connecting || (!live && disabled)}
            aria-label={live ? m.stopAria : m.startAria}
            data-vm-test-button
            className={`inline-flex h-24 w-24 items-center justify-center rounded-full text-[var(--vm-accent-ink)] shadow-[var(--vm-test-button-shadow)] ring-4 ring-[var(--vm-ring)]/40 transition-transform duration-300 [--focus-band-width:6px] ${FOCUS} disabled:cursor-not-allowed disabled:opacity-80 motion-safe:hover:scale-[1.06] motion-safe:active:scale-95 ${
              connecting ? "bg-[var(--vm-muted)]" : live ? "bg-[var(--vm-danger)]" : "bg-[var(--vm-accent)]"
            }`}
          >
            {connecting ? (
              <svg aria-hidden viewBox="0 0 24 24" fill="none" className="h-9 w-9 motion-safe:animate-spin">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
                <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
              </svg>
            ) : live ? (
              <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-9 w-9">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            ) : (
              <svg aria-hidden viewBox="0 0 24 24" fill="none" className="h-10 w-10">
                <rect x="9" y="3" width="6" height="12" rx="3" fill="currentColor" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            )}
          </button>

          <p className="max-w-[200px] text-center text-xs font-medium leading-relaxed text-[var(--vm-muted)]">
            {live ? m.hintLive : m.hintIdle}
          </p>

          {live && model.canMute ? (
            <button
              type="button"
              onClick={model.toggleMute}
              aria-pressed={model.muted}
              data-vm-test-mute
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ring-1 ring-inset ring-[var(--vm-border)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--vm-ring)] ${
                model.muted ? "bg-[var(--vm-accent)] text-[var(--vm-accent-ink)]" : "bg-[var(--vm-surface)] text-[var(--vm-muted)]"
              }`}
            >
              {model.muted ? m.muted : m.mute}
            </button>
          ) : null}

          {remainingMs !== null ? (
            <p
              role="timer"
              aria-label={m.remaining}
              data-vm-test-countdown
              dir="ltr"
              className="font-mono text-sm tabular-nums text-[var(--vm-accent)]"
            >
              {formatClock(remainingMs)}
            </p>
          ) : null}
        </div>

        <div>
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--vm-accent)]">{m.conversation}</p>
          <div
            ref={boxRef}
            role="log"
            aria-label={m.transcript}
            data-vm-test-box
            className="flex max-h-[280px] min-h-[180px] flex-col gap-2 overflow-y-auto rounded-2xl border border-[var(--vm-border)] bg-[var(--vm-surface)] p-3"
          >
            {errorLine ? (
              <p
                role="alert"
                data-vm-test-error
                className="rounded-lg border border-[var(--vm-danger)] px-3 py-2 text-start text-xs text-[var(--vm-danger-text)]"
              >
                {errorLine}
              </p>
            ) : null}
            {lines.length === 0 && !errorLine ? (
              <p className="m-auto text-center text-xs leading-snug text-[var(--vm-muted)]">{live ? m.emptyLive : m.emptyIdle}</p>
            ) : (
              lines.map((line, i) => {
                const rtl = HEBREW_OR_ARABIC.test(line.text);
                const caller = line.who === "caller";
                return (
                  <div key={i} data-vm-line={line.who} className={`flex ${caller ? "justify-end" : "justify-start"}`}>
                    <span
                      dir={rtl ? "rtl" : "ltr"}
                      lang={rtl ? "he" : undefined}
                      style={{ unicodeBidi: "plaintext" }}
                      className={`max-w-[80%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-[13px] leading-snug ${
                        caller
                          ? "bg-[var(--vm-accent)] text-[var(--vm-accent-ink)]"
                          : "border border-[var(--vm-border)] bg-[var(--vm-surface)]"
                      }`}
                    >
                      {line.text}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
