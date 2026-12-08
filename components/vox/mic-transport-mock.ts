// B4: a mock MicTransport for tests (and, until M2, the only transport). Each
// step stays pending until the test settles it, so every phase can be seen:
//   grant() / refuse() / noMicrophone()          the browser's prompt
//   connected() / connectFails() / connectorOff() / limited(min)  the session
//   level(v) / drop()                            while live
// It records every call (asked, connects, stops), so a test can prove the
// microphone was never asked before a click and that leaving stopped the
// session. No room, no SDK, no network.
import { MicTransportError, type MicListeners, type MicSession, type MicTransport } from "./mic-transport";

type Pending<T> = { resolve: (v: T) => void; reject: (e: unknown) => void };

export type MockMicTransport<P> = {
  transport: MicTransport<P>;
  readonly calls: { asked: number; connects: P[]; stops: number };
  grant: () => void;
  refuse: () => void;
  noMicrophone: () => void;
  connected: () => void;
  connectFails: () => void;
  connectorOff: () => void;
  limited: (retryAfterMinutes?: number | null) => void;
  /** A raw, non-transport error (an SDK's own text): must never reach the screen. */
  connectThrowsRaw: (message: string) => void;
  level: (value: number) => void;
  drop: () => void;
};

export function createMockMicTransport<P = unknown>(): MockMicTransport<P> {
  const calls = { asked: 0, connects: [] as P[], stops: 0 };
  let ask: Pending<void> | null = null;
  let connect: Pending<MicSession> | null = null;
  let listeners: MicListeners | null = null;
  const take = <T>(p: Pending<T> | null, what: string): Pending<T> => {
    if (!p) throw new Error(`mock mic: no pending ${what}`);
    return p;
  };
  const transport: MicTransport<P> = {
    askMicrophone() {
      calls.asked++;
      return new Promise<void>((resolve, reject) => {
        ask = { resolve, reject };
      });
    },
    connect(profile, l) {
      calls.connects.push(profile);
      listeners = l;
      return new Promise<MicSession>((resolve, reject) => {
        connect = { resolve, reject };
      });
    },
  };
  const settleAsk = (fn: (p: Pending<void>) => void) => {
    const p = take(ask, "permission");
    ask = null;
    fn(p);
  };
  const settleConnect = (fn: (p: Pending<MicSession>) => void) => {
    const p = take(connect, "connection");
    connect = null;
    fn(p);
  };
  return {
    transport,
    calls,
    grant: () => settleAsk((p) => p.resolve()),
    refuse: () => settleAsk((p) => p.reject(new MicTransportError("refused"))),
    noMicrophone: () => settleAsk((p) => p.reject(new MicTransportError("no_microphone"))),
    connected: () =>
      settleConnect((p) => {
        let open = true;
        p.resolve({
          stop: () => {
            if (!open) return;
            open = false;
            calls.stops++;
          },
        });
      }),
    connectFails: () => settleConnect((p) => p.reject(new MicTransportError("start_failed"))),
    connectorOff: () => settleConnect((p) => p.reject(new MicTransportError("connector_off"))),
    limited: (min = null) => settleConnect((p) => p.reject(new MicTransportError("limited", min))),
    connectThrowsRaw: (message) => settleConnect((p) => p.reject(new Error(message))),
    level: (v) => listeners?.level(v),
    drop: () => listeners?.dropped(),
  };
}
