"use client";

// B4: « Tester au micro » (VP-approved mockup 07/12), drawn in the vox kit and
// driven by tamara-voice's ui-core state machine through useMicTest. The view
// words each state from its ui-core message KEY (messages/vox: account.
// voiceStyle.mic.*): a transport's or a browser's own text never reaches the
// screen. Errors are calm role="alert" lines. Nothing runs at load: the
// microphone is asked at the click.
// VP 14/12 (PR 4b): it lives in the agent page's ultramarine HEADER only (the
// header's one action, a yellow pill), mounted by ./VoiceStyleWithMic behind
// the server switch VOX_MIC_TEST=on, on the live transport, with the SAVED
// voice and style. Its voice bars move ONLY during a live session (still
// otherwise, nothing under reduced motion: engine.ts voiceBarsLoop).
import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { micClock, micMessage, type MicState } from "tamara-voice/ui-core";

import { Button } from "./Button";
import type { MicTransport } from "./mic-transport";
import { voiceBarsLoop } from "./motion/engine";
import { useMicTest, type MicClock, type MicStartFailure } from "./use-mic-test";
import { VoiceBars } from "./VoiceBars";

/** "voice": Tamara lends her voice to the customer's agent; "lead": Tamara leads (each role has its relay line). */
export type MicTestMode = "voice" | "lead";

/** The rate limit (429), with or without Retry-After: the agent test's own
 *  sentence (VP 07/12: one budget, one sentence; no minutes figure). */
export const AGENT_TEST_429 = "agent.refused.rate_limited";

/** The level meter's bars. */
export const MIC_METER_BARS = 7;

/** The header's decorative voice bars (still at rest). */
export const MIC_HEAD_BARS = 9;

export function MicTest<P>({
  transport,
  profile,
  mode,
  limitMs,
  clock,
}: {
  transport: MicTransport<P>;
  profile: P;
  mode: MicTestMode;
  limitMs?: number;
  clock?: MicClock;
}) {
  const mic = useMicTest({ transport, profile, limitMs, clock });
  return <MicTestView state={mic.state} startFailure={mic.startFailure} mode={mode} onStart={() => void mic.start()} onStop={mic.stop} />;
}

export function MicTestView({
  state,
  startFailure = null,
  mode,
  onStart,
  onStop,
}: {
  state: MicState;
  /** Why the session could not start (use-mic-test), worded apart from a drop. */
  startFailure?: MicStartFailure | null;
  mode: MicTestMode;
  onStart: () => void;
  onStop: () => void;
}) {
  const t = useTranslations("Vox.account.voiceStyle");
  const limitMinutes = Math.floor(state.limitMs / 60_000);
  const live = state.phase === "live";
  const bars = useRef<HTMLSpanElement>(null);
  // The bars move only while the session is live; at rest they are the CSS's still bars.
  useEffect(() => (live && bars.current ? voiceBarsLoop(window, bars.current) : undefined), [live]);
  return (
    <div className="vx-acct-mic vx-acct-mic--head" data-vx-mic={state.phase}>
      <div className="vx-acct-mic__stage">
        <MicStage state={state} startFailure={startFailure} onStart={onStart} onStop={onStop} />
        <VoiceBars ref={bars} n={MIC_HEAD_BARS} className="vx-acct-mic__bars" driven />
      </div>
      <p className="vx-acct-mic__hint">{t("mic.rowHint")}</p>
      <ul className="vx-acct-mic__lines">
        <li>{t("mic.lines.autoStop", { minutes: limitMinutes })}</li>
        <li>{t("mic.lines.counted")}</li>
        {/* One relay line per role (VP 14/12): what happens to what you say. */}
        <li>{t(mode === "voice" ? "mic.lines.relay" : "mic.lines.relayLead")}</li>
        <li>{t("mic.lines.notRecorded")}</li>
      </ul>
    </div>
  );
}

/** The error line's message key: the 429 = the agent test's sentence; a start the
 *  server or the room refused = its own sentence; else the machine's key. */
export function micErrorKey(state: Extract<MicState, { phase: "error" }>, startFailure: MicStartFailure | null): { ns: "account" | "voiceStyle"; key: string } {
  if (state.code === "limit") return { ns: "account", key: AGENT_TEST_429 };
  if (state.code === "connection_lost" && startFailure === "connector_off") return { ns: "voiceStyle", key: "mic.error.connectorOff" };
  if (state.code === "connection_lost" && startFailure === "start_failed") return { ns: "voiceStyle", key: "mic.error.startFailed" };
  return { ns: "voiceStyle", key: micMessage(state).key };
}

function MicStage({ state, startFailure, onStart, onStop }: { state: MicState; startFailure: MicStartFailure | null; onStart: () => void; onStop: () => void }) {
  const t = useTranslations("Vox.account.voiceStyle");
  const tAccount = useTranslations("Vox.account");
  const msg = micMessage(state);
  const minutes = Math.floor(msg.values.elapsedSeconds / 60);
  const seconds = msg.values.elapsedSeconds % 60;
  const duration =
    minutes === 0 ? t("mic.duration.seconds", { seconds }) : seconds === 0 ? t("mic.duration.minutes", { minutes }) : t("mic.duration.both", { minutes, seconds });
  switch (state.phase) {
    case "idle":
      return (
        <Button variant="signal" ground="accent" onClick={onStart}>
          {t(msg.key)}
        </Button>
      );
    case "asking":
    case "connecting":
      return (
        <p className="vx-acct-mic__line" role="status">
          {t(msg.key)}
        </p>
      );
    case "live": {
      const on = Math.round(state.level * MIC_METER_BARS);
      return (
        <>
          <div className="vx-acct-mic__live">
            <span
              className="vx-acct-mic__meter"
              role="meter"
              aria-label={t("mic.levelLabel")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(state.level * 100)}
            >
              {Array.from({ length: MIC_METER_BARS }, (_, i) => (
                <i key={i} data-on={i < on ? "" : undefined} />
              ))}
            </span>
            <span className="vx-acct-mic__timer" role="timer" aria-label={t("mic.timerLabel")}>
              {micClock(state.elapsedMs)} <span className="vx-acct-mic__max">/ {micClock(state.limitMs)}</span>
            </span>
          </div>
          <p className="vx-acct-mic__line">{t(msg.key)}</p>
          <Button variant="signal" ground="accent" size="sm" onClick={onStop}>
            {t("mic.stop")}
          </Button>
        </>
      );
    }
    case "ended":
      return (
        <>
          <p className="vx-acct-mic__line" role="status">
            {t(msg.key, { duration })}
          </p>
          <Button variant="signal" ground="accent" size="sm" onClick={onStart}>
            {t("mic.again")}
          </Button>
        </>
      );
    case "error": {
      const line = micErrorKey(state, startFailure);
      return (
        <>
          <p className="vx-acct-mic__line vx-acct-mic__line--err" role="alert">
            {line.ns === "account" ? tAccount(line.key) : t(line.key)}
          </p>
          <Button variant="signal" ground="accent" size="sm" onClick={onStart}>
            {t("mic.again")}
          </Button>
        </>
      );
    }
  }
}
