"use client";

// B4: the headless « Tester au micro » hook. tamara-voice's ui-core state
// machine (micReduce) holds the phases; this hook only feeds it events:
//   - the click: askMicrophone() THEN connect() (the microphone is asked at
//     the click, never at load: nothing here runs on mount);
//   - a clock the hook OWNS while live: setInterval → { tick, now }, so the
//     machine auto-ends at its limit (2:00) and the session is stopped;
//   - « Terminer », leaving the page (pagehide) and unmounting all disconnect
//     at once (micSessionOpen says when a session may be open).
// Late transport callbacks from an earlier session are dropped (a run counter),
// and the machine ignores events that make no sense in its phase.
import { useEffect, useRef, useState } from "react";
import { createMicState, micCanStart, micReduce, micSessionOpen, type MicEvent, type MicState } from "tamara-voice/ui-core";

import { micFailureKind, type MicSession, type MicTransport } from "./mic-transport";

/** The timer's source: the browser's by default; a test passes a fake one. */
export type MicClock = {
  now: () => number;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
};

export const BROWSER_MIC_CLOCK: MicClock = {
  now: () => Date.now(),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (id) => window.clearInterval(id as number),
};

/** How often the live timer reads the clock. */
export const MIC_TICK_MS = 250;

export type UseMicTest = {
  state: MicState;
  start: () => Promise<void>;
  stop: () => void;
  /** Back to idle from ended / error (the machine's own "reset"); nothing else. */
  reset: () => void;
  /** Why the last session could not START (the machine reads it as a lost
   *  connection; the screen words it apart): null otherwise. */
  startFailure: MicStartFailure | null;
};

/** A start the server or the room refused (the 429 has its own state). */
export type MicStartFailure = "connector_off" | "start_failed";

/**
 * The event a dropped session feeds the machine. Without a tolerance it is the
 * plain "disconnected" (the machine: before the limit = connection_lost). With
 * one (the voice try, #669: the worker stops the session at ITS clock, which
 * starts before ours), a drop at or after (limit − tolerance) on OUR countdown
 * is the normal end: the event is moved to the limit, so the machine reads
 * "ended (time_limit)" with the timer snapped to the limit.
 */
export function toleratedDisconnect(state: MicState, now: number, toleranceMs = 0): MicEvent {
  if (toleranceMs > 0 && state.phase === "live" && Number.isFinite(now) && now - state.startedAt >= state.limitMs - toleranceMs) {
    return { type: "disconnected", now: Math.max(now, state.startedAt + state.limitMs) };
  }
  return { type: "disconnected", now };
}

export function useMicTest<P>({
  transport,
  profile,
  limitMs,
  clock = BROWSER_MIC_CLOCK,
  endToleranceMs = 0,
}: {
  transport: MicTransport<P>;
  profile: P;
  limitMs?: number;
  clock?: MicClock;
  /** A drop this close to the limit (ms) is the normal end (toleratedDisconnect). Default 0: none. */
  endToleranceMs?: number;
}): UseMicTest {
  const [state, setState] = useState<MicState>(() => createMicState(limitMs));
  const [startFailure, setStartFailure] = useState<MicStartFailure | null>(null);
  // The machine's current state, ahead of the render (two quick clicks see it).
  const current = useRef<MicState>(state);
  const session = useRef<MicSession | null>(null);
  const run = useRef(0);
  // The clock is read once (a page never swaps it).
  const clockRef = useRef(clock);

  const dispatch = (event: MicEvent) => {
    const next = micReduce(current.current, event);
    if (next === current.current) return;
    current.current = next;
    setState(next);
  };
  const disconnect = () => {
    const s = session.current;
    session.current = null;
    s?.stop();
  };
  const stop = () => {
    run.current++;
    disconnect();
    dispatch({ type: "stop", now: clockRef.current.now() });
  };

  const start = async () => {
    if (!micCanStart(current.current)) return;
    const mine = ++run.current;
    const alive = () => mine === run.current;
    dispatch({ type: "start" });
    setStartFailure(null);
    try {
      await transport.askMicrophone();
    } catch (e) {
      if (!alive()) return;
      const f = micFailureKind(e, "permission");
      dispatch({ type: "permission_failed", reason: f.kind === "no_microphone" ? "no_microphone" : "refused" });
      return;
    }
    if (!alive()) return;
    dispatch({ type: "permission_granted" });
    let opened: MicSession;
    try {
      opened = await transport.connect(profile, {
        level: (value) => {
          if (alive()) dispatch({ type: "level", value });
        },
        dropped: () => {
          if (!alive()) return;
          session.current = null;
          dispatch(toleratedDisconnect(current.current, clockRef.current.now(), endToleranceMs));
        },
      });
    } catch (e) {
      if (!alive()) return;
      const f = micFailureKind(e, "connect");
      if (f.kind === "limited") {
        dispatch({ type: "limited", retryAfterMinutes: f.retryAfterMinutes });
        return;
      }
      setStartFailure(f.kind === "connector_off" ? "connector_off" : "start_failed");
      dispatch({ type: "connect_failed" });
      return;
    }
    if (!alive()) {
      // « Terminer » or leaving the page while it connected: close it now.
      opened.stop();
      return;
    }
    session.current = opened;
    dispatch({ type: "connected", now: clockRef.current.now() });
  };

  // The live clock: ticks feed the machine, which AUTO-ENDS at its limit.
  const phase = state.phase;
  useEffect(() => {
    if (phase !== "live") return;
    const c = clockRef.current;
    const id = c.setInterval(() => dispatch({ type: "tick", now: c.now() }), MIC_TICK_MS);
    return () => c.clearInterval(id);
  }, [phase]);

  // Out of a session-holding phase (the auto-end, an error): close the session.
  useEffect(() => {
    if (!micSessionOpen(current.current)) disconnect();
  }, [phase]);

  // Leaving the page or unmounting disconnects at once.
  useEffect(() => {
    const leave = () => {
      if (micSessionOpen(current.current)) stop();
    };
    window.addEventListener("pagehide", leave);
    // The run counter is not a DOM ref: bumping it at unmount drops any late
    // transport callback, which is the point.
    const runs = run;
    return () => {
      window.removeEventListener("pagehide", leave);
      runs.current++;
      disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount / unmount only
  }, []);

  const reset = () => dispatch({ type: "reset" });

  return { state, start, stop, reset, startFailure };
}
