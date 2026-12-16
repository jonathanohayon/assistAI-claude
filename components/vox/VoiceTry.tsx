"use client";

// #669: the try card's VOICE ROW (VP 14/12, the approved sketch
// 669-card-states): under the written chips, « ou », ONE button « Parler à
// l'agent d'exemple » (VP 15/12: the kit's light-ground PRIMARY, ultramarine,
// with a mic glyph; the chips stay secondary), the sample agent only, for a
// signed-out visitor. Rendered by AgentTester ONLY when the page's server read every
// switch on (PUBLIC_AGENT_TEST + the sample + VOICE_TRY): this file reads no
// environment.
// The session machinery is « Tester au micro »'s: tamara-voice's ui-core
// machine through ./use-mic-test (the microphone asked at the click, BEFORE
// the server request), the same room step (./mic-room, a click-time import),
// over ./voice-try's transport (POST /api/public/voice-try { locale }).
// The seven states (+ the three capped faces) are ./voice-try voiceTryFace.
//   - ONE button element through idle / asking / live / ended / capped /
//     microphone refused (its label changes; focus never drops); aria-disabled,
//     never `disabled`. « off » removes it and moves focus to the first chip.
//   - the timer is visible all along the live try (0:12 / 1:00, from the
//     route's constant); its last seconds are bold + accent, never motion;
//     ONE polite announcement « Il reste 10 secondes ».
//   - the meter follows the level under reduced motion too (information); the
//     voice bars play only while live, through the engine (still under reduce).
//   - the 60 s is said BEFORE the start; what is kept is in the « i ».
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { micClock } from "tamara-voice/ui-core";

import { VOICE_TRY_ACTIVE_MARGIN_SECONDS, VOICE_TRY_IP_HASH_MAX_HOURS, VOICE_TRY_MAX_SECONDS, VOICE_TRY_RECORD_MAX_DAYS, type VoiceTryLocale } from "@/lib/voice-try/policy";

import { buttonClass } from "./Button";
import { InfoTip, type InfoTipContent } from "./InfoTip";
import type { MicTransport } from "./mic-transport";
import { voiceBarsLoop } from "./motion/engine";
import { useMicTest, type MicClock } from "./use-mic-test";
import {
  createVoiceTryTransport,
  VOICE_TRY_END_TOLERANCE_S,
  VOICE_TRY_LIMIT_MS,
  VOICE_TRY_WARN_SECONDS,
  voiceTryBusy,
  voiceTryButtonOff,
  voiceTryFace,
  voiceTryLastTryDone,
  voiceTryRemainingLine,
  voiceTrySignupLink,
  voiceTryWarning,
  type VoiceTryFace,
  type VoiceTryRefusal,
  type VoiceTryReport,
} from "./voice-try";
import { VoiceBars } from "./VoiceBars";

/** The live meter's bars. */
export const VOICE_TRY_METER_BARS = 7;
/** The live voice bars. */
export const VOICE_TRY_BARS = 7;

/** The microphone glyph of the voice button (decorative: the label names the action). */
export function MicGlyph() {
  return (
    <svg className="vx-try-voice__glyph" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false" data-vx-glyph="mic">
      <rect x="5.5" y="1.5" width="5" height="8" rx="2.5" fill="currentColor" />
      <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2.5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** The stop glyph of the voice button while live (decorative: the label names the action). */
export function StopGlyph() {
  return (
    <svg className="vx-try-voice__glyph" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false" data-vx-glyph="stop">
      <rect x="3" y="3" width="10" height="10" rx="1.5" fill="currentColor" />
    </svg>
  );
}

/** What the voice row tells the card: a try holds it; the row shows the sign-up link. */
export type VoiceTryCardState = { busy: boolean; link: boolean };

/** What the page hands the row (server-read): the sign-up page. */
export type VoiceTryProps = { signupHref: string };

/** The timer behind the « active » re-arm: the browser's by default; a test passes a fake one. */
export type VoiceTryTimeout = (fn: () => void, ms: number) => () => void;
const browserTimeout: VoiceTryTimeout = (fn, ms) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

export type UseVoiceTry = { face: VoiceTryFace; remaining: number | null; start: () => void; stop: () => void };

/** The row's headless part: the mic test's hook on the voice try's transport, + the route's refusal and `remaining`. */
export function useVoiceTry({
  locale,
  makeTransport,
  clock,
  timeout = browserTimeout,
}: {
  locale: VoiceTryLocale;
  /** Tests (and captures) pass a fake session layer; the page never does. */
  makeTransport?: (report: VoiceTryReport) => MicTransport<null>;
  clock?: MicClock;
  timeout?: VoiceTryTimeout;
}): UseVoiceTry {
  const [refusal, setRefusal] = useState<VoiceTryRefusal | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [transport] = useState(() => {
    const report: VoiceTryReport = { refused: setRefusal, minted: setRemaining };
    return makeTransport ? makeTransport(report) : createVoiceTryTransport(locale, report);
  });
  const mic = useMicTest({ transport, profile: null, limitMs: VOICE_TRY_LIMIT_MS, clock, endToleranceMs: VOICE_TRY_END_TOLERANCE_S * 1000 });
  const face = voiceTryFace(mic.state, mic.startFailure, refusal);
  // « active » (another try of this visitor is running): the button re-arms at Retry-After, silently.
  const activeAfter = refusal?.kind === "capped" && refusal.scope === "active" ? (refusal.retryAfterS ?? VOICE_TRY_MAX_SECONDS + VOICE_TRY_ACTIVE_MARGIN_SECONDS) : null;
  const [timer] = useState(() => timeout);
  const { reset } = mic;
  useEffect(() => {
    if (activeAfter === null) return;
    return timer(() => {
      setRefusal(null);
      reset();
    }, activeAfter * 1000);
    // `reset` is the hook's own (a new closure each render): the re-arm keys on the refusal only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAfter, refusal, timer]);
  const start = () => {
    setRefusal(null);
    void mic.start();
  };
  return { face, remaining, start, stop: mic.stop };
}

export function VoiceTry({
  locale,
  signupHref,
  writtenRunning = false,
  linkTaken = false,
  onState,
}: {
  locale: VoiceTryLocale;
  signupHref: string;
  /** A written chip is in flight: the button waits (aria-disabled). */
  writtenRunning?: boolean;
  /** The card already shows a sign-up link elsewhere: this row words it without a link. */
  linkTaken?: boolean;
  /** busy: a try holds the card (asking / connecting / live: the chips wait); link: this row shows the sign-up link. */
  onState?: (s: VoiceTryCardState) => void;
}) {
  const v = useVoiceTry({ locale });
  const busy = voiceTryBusy(v.face);
  const link = voiceTrySignupLink(v.face, v.remaining);
  useEffect(() => {
    onState?.({ busy, link });
    // Unmounted (the select → « Votre agent »: the hook closes the session): the chips and the card's line are freed.
    return () => {
      if (busy || link) onState?.({ busy: false, link: false });
    };
  }, [busy, link, onState]);
  return <VoiceTryView face={v.face} remaining={v.remaining} writtenRunning={writtenRunning} linkTaken={linkTaken} signupHref={signupHref} onStart={v.start} onStop={v.stop} />;
}

export function VoiceTryView({
  face,
  remaining = null,
  writtenRunning = false,
  linkTaken = false,
  signupHref,
  onStart,
  onStop,
}: {
  face: VoiceTryFace;
  /** The route's `remaining` after a try of this page view; null before (or unknown). */
  remaining?: number | null;
  writtenRunning?: boolean;
  /** The card already shows a sign-up link: the row's « créez un compte » is plain words (ONE link per card). */
  linkTaken?: boolean;
  signupHref: string;
  onStart: () => void;
  onStop: () => void;
}) {
  const t = useTranslations("Vox.tryAgent.voice");
  const tKit = useTranslations("Vox.kit");
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const bars = useRef<HTMLSpanElement>(null);
  const live = face.face === "live";
  // The voice bars play only while live (the engine's loop: still under reduced motion).
  useEffect(() => (live && bars.current ? voiceBarsLoop(window, bars.current) : undefined), [live]);
  // « off » removes the button: focus goes to the first written chip (never to <body>).
  const off = face.face === "off";
  useEffect(() => {
    if (!off) return;
    root.current?.closest("form")?.querySelector<HTMLElement>("[data-vx-try-question]")?.focus();
  }, [off]);
  const tip: InfoTipContent = {
    title: t("tip.title"),
    buttonLabel: t("tip.button"),
    closeLabel: tKit("close"),
    // VP 15/12: what is not kept and the try's record (at most VOICE_TRY_RECORD_MAX_DAYS), THEN the fingerprint sentence.
    lines: [t("tip.relay", { seconds: VOICE_TRY_MAX_SECONDS }), t("tip.record", { days: VOICE_TRY_RECORD_MAX_DAYS }), t("tip.kept", { hours: VOICE_TRY_IP_HASH_MAX_HOURS })],
    links: [],
  };
  const link = (chunks: ReactNode) => (linkTaken ? <>{chunks}</> : <a href={signupHref}>{chunks}</a>);
  const lastDone = voiceTryLastTryDone(remaining, face);
  const disabled = voiceTryButtonOff(face, writtenRunning, remaining);
  // VP 15/12: after the last try the button is back to « Parler à l'agent d'exemple », aria-disabled (the capped look).
  const label = lastDone
    ? t("start")
    : face.face === "live"
      ? t("stop")
      : face.face === "ended"
        ? t("again")
        : face.face === "micRefused" || face.face === "error"
          ? t("retry")
          : t("start");
  const status =
    face.face === "asking"
      ? t("asking")
      : face.face === "connecting"
        ? t("connecting")
        : face.face === "live"
          ? t("live")
          : face.face === "ended"
            ? face.reason === "time_limit"
              ? t("ended.timeLimit", { seconds: VOICE_TRY_MAX_SECONDS })
              : t("ended.user", { seconds: Math.floor(face.elapsedMs / 1000) })
            : face.face === "capped"
              ? face.scope === "active"
                ? t("capped.active")
                : t.rich(`capped.${face.scope}`, { link })
              : face.face === "off"
                ? t("unavailable")
                : null;
  const alert =
    face.face === "micRefused"
      ? t(face.reason === "no_microphone" ? "error.noMicrophone" : "error.refused")
      : face.face === "error"
        ? t(face.code === "start_failed" ? "error.startFailed" : "error.lost")
        : null;
  const warning = voiceTryWarning(face);
  const left = voiceTryRemainingLine(remaining, face);
  const on = live ? Math.round(face.level * VOICE_TRY_METER_BARS) : 0;
  return (
    <div className="vx-try-voice" data-vx-try-voice={face.face} ref={root}>
      <p className="vx-try-voice__or">
        <span>{t("or")}</span>
      </p>
      {off ? null : (
        <>
          <div className="vx-try-voice__row">
            <button
              type="button"
              className={buttonClass("primary", "md", "vx-try-voice__go")}
              aria-disabled={disabled || undefined}
              aria-busy={face.face === "asking" || face.face === "connecting" || undefined}
              aria-describedby={`${id}-demo ${id}-limit`}
              onClick={() => {
                if (disabled) return;
                if (live) onStop();
                else onStart();
              }}
              data-vx-try-voice-go=""
            >
              {live ? <StopGlyph /> : <MicGlyph />}
              {label}
            </button>
            <InfoTip content={tip} topic="voice-try" />
          </div>
          {/* VP 16/12: the CARD itself says it's a demo with an AI voice, never left to the model's opening line. */}
          <p className="vx-try-voice__limit" id={`${id}-demo`} data-vx-try-voice-demo="">
            {t("demo")}
          </p>
          <p className="vx-try-voice__limit" id={`${id}-limit`}>
            {t("limit", { seconds: VOICE_TRY_MAX_SECONDS })}
          </p>
        </>
      )}
      {live ? (
        <div className="vx-try-voice__live">
          <span className="vx-try-voice__meter" role="meter" aria-label={t("levelLabel")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(face.level * 100)}>
            {Array.from({ length: VOICE_TRY_METER_BARS }, (_, i) => (
              <i key={i} data-on={i < on ? "" : undefined} />
            ))}
          </span>
          <span className="vx-try-voice__timer" role="timer" aria-label={t("timerLabel")} data-vx-warn={warning ? "" : undefined}>
            <span className="vx-try-voice__now">{micClock(face.elapsedMs)}</span> <span className="vx-try-voice__max">/ {micClock(face.limitMs)}</span>
          </span>
          <VoiceBars ref={bars} n={VOICE_TRY_BARS} className="vx-try-voice__bars" driven />
        </div>
      ) : null}
      {/* its OWN live region (not the written answer's #res), mounted in every state */}
      <p className="vx-try-voice__line" role="status" data-vx-try-voice-status="">
        {status}
      </p>
      {alert ? (
        <p className="vx-try-voice__line vx-try-voice__line--err" role="alert">
          {alert}
        </p>
      ) : null}
      {/* VP 15/12: after the last try, ONE line (the written questions + sign-up); else the sign-up next step (+ one left) */}
      {left === "none" ? (
        <p className="vx-try-voice__next" data-vx-try-voice-last="">
          {t.rich("lastTry", { link })}
        </p>
      ) : face.face === "ended" ? (
        <p className="vx-try-voice__next">{t.rich("ended.next", { link })}</p>
      ) : null}
      {left === "one" ? <p className="vx-try-voice__next">{t("remainingOne")}</p> : null}
      {/* the last seconds: ONE polite announcement (the text is set once and stays until the end) */}
      <p className="vx-sr" aria-live="polite" data-vx-try-voice-warn="">
        {warning ? t("warn", { seconds: VOICE_TRY_WARN_SECONDS }) : null}
      </p>
    </div>
  );
}
