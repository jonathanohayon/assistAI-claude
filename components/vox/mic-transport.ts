// B4: the transport behind « Tester au micro ». The component talks to THIS
// interface only; it never imports a room SDK. Two steps, so the screen can
// show « asking » and « connecting » apart:
//   1. askMicrophone(): the browser's microphone prompt. Called AT THE CLICK
//      (never at load). Rejects with a MicTransportError "refused" or
//      "no_microphone".
//   2. connect(profile, listeners): the session token + the room. Resolves to
//      a session (stop() disconnects at once); rejects with "connection"
//      or "limited" (the rate limit, with its Retry-After in minutes).
// While live, the transport reports the input level (0..1) and a dropped
// session through the listeners.
// The mock (./mic-transport-mock.ts) drives every state in tests; the real
// transport (the room SDK behind a dynamic import, like
// components/live-test/connect-test-room.ts) is a later step (M2).

export type MicTransportFailure = "refused" | "no_microphone" | "connection" | "limited";

export class MicTransportError extends Error {
  readonly kind: MicTransportFailure;
  readonly retryAfterMinutes: number | null;
  constructor(kind: MicTransportFailure, retryAfterMinutes: number | null = null) {
    super(kind);
    this.name = "MicTransportError";
    this.kind = kind;
    this.retryAfterMinutes = retryAfterMinutes;
  }
}

export type MicListeners = {
  /** The microphone's input level while live (any number; the state machine clamps it to 0..1). */
  level: (value: number) => void;
  /** The session dropped (the server ended it, or the network). */
  dropped: () => void;
};

export type MicSession = {
  /** Disconnects at once: the counted time stops. Safe to call twice. */
  stop: () => void;
};

export interface MicTransport<P = unknown> {
  askMicrophone(): Promise<void>;
  connect(profile: P, listeners: MicListeners): Promise<MicSession>;
}

/** How a failure reads for the state machine. Anything that is not a
 *  MicTransportError (an SDK's own error, a browser DOMException) maps to a
 *  fixed kind: its text never reaches the screen. */
export function micFailureKind(error: unknown, step: "permission" | "connect"): { kind: MicTransportFailure; retryAfterMinutes: number | null } {
  if (error instanceof MicTransportError) return { kind: error.kind, retryAfterMinutes: error.retryAfterMinutes };
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  if (step === "permission") {
    return { kind: name === "NotFoundError" || name === "OverconstrainedError" ? "no_microphone" : "refused", retryAfterMinutes: null };
  }
  return { kind: "connection", retryAfterMinutes: null };
}
