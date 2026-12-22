// The two sites' adapters share this: a VoiceTestSession built around a transport's callbacks.
// Lines and the last state that arrive BEFORE the card subscribes (between the room's connect and the card's
// onLine / onState) are replayed to it, so nothing is lost in that gap.

import type { VoiceTestAgentCount, VoiceTestOtherEngine, VoiceTestSession, VoiceTestSpeaker, VoiceTestState } from "../voice-module/types";

export type TestLine = { who: "agent" | "caller"; text: string };

/** The session's 200 → limitMs: a positive, finite top-level `maxSeconds` × 1000; anything else → null (no countdown). */
export function limitMsFromBody(body: unknown): number | null {
  if (!body || typeof body !== "object") return null;
  const v = (body as Record<string, unknown>).maxSeconds;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v * 1000 : null;
}

export function createSessionHub(stopTransport: () => void, opts: { metered?: boolean } = {}) {
  const lines: TestLine[] = [];
  let last: { state: VoiceTestState; detail?: { reason?: string } } | null = null;
  const lineListeners = new Set<(l: TestLine) => void>();
  const stateListeners = new Set<(s: VoiceTestState, d?: { reason?: string }) => void>();
  const speakerListeners = new Set<(who: VoiceTestSpeaker) => void>();
  let speaker: VoiceTestSpeaker = null;
  const engineListeners = new Set<(n: VoiceTestOtherEngine) => void>();
  let otherEngine: VoiceTestOtherEngine | null = null;
  const countListeners = new Set<(c: VoiceTestAgentCount) => void>();
  let agentCount: VoiceTestAgentCount | null = null;
  let stopped = false;
  let limitMs: number | null = null;

  const session: VoiceTestSession = {
    metered: opts.metered === true,
    get limitMs() {
      return limitMs;
    },
    onLine(listener) {
      for (const l of lines) listener(l);
      lineListeners.add(listener);
      return () => void lineListeners.delete(listener);
    },
    onState(listener) {
      if (last) listener(last.state, last.detail);
      stateListeners.add(listener);
      return () => void stateListeners.delete(listener);
    },
    onSpeaking(listener) {
      if (speaker !== null) listener(speaker);
      speakerListeners.add(listener);
      return () => void speakerListeners.delete(listener);
    },
    onOtherEngine(listener) {
      if (otherEngine) listener(otherEngine);
      engineListeners.add(listener);
      return () => void engineListeners.delete(listener);
    },
    onAgentCount(listener) {
      if (agentCount) listener(agentCount);
      countListeners.add(listener);
      return () => void countListeners.delete(listener);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      stopTransport();
    },
  };

  return {
    session,
    get stopped() {
      return stopped;
    },
    setLimitMs(v: number | null) {
      limitMs = v;
    },
    line(l: TestLine) {
      if (stopped) return;
      lines.push(l);
      for (const fn of [...lineListeners]) fn(l);
    },
    /** The room's active speaker changed (received; Q1). A repeat of the same value is not news. */
    speaking(who: VoiceTestSpeaker) {
      if (stopped || who === speaker) return;
      speaker = who;
      for (const fn of [...speakerListeners]) fn(who);
    },
    /** The test runs on another engine than the one asked for (display names). */
    otherEngine(names: VoiceTestOtherEngine) {
      if (stopped) return;
      otherEngine = names;
      for (const fn of [...engineListeners]) fn(names);
    },
    /** The customer's agent's running totals (the last message wins). */
    agentCount(count: VoiceTestAgentCount) {
      if (stopped) return;
      agentCount = count;
      for (const fn of [...countListeners]) fn(count);
    },
    state(state: VoiceTestState, detail?: { reason?: string }) {
      // After a stop() the card has moved on: a late "ended" from the transport is not news.
      if (stopped && state !== "ended") return;
      last = { state, detail };
      for (const fn of [...stateListeners]) fn(state, detail);
    },
  };
}
