// B4: the transport behind « Tester au micro ». The component talks to THIS
// interface only. Two steps, so the screen can show « asking » and
// « connecting » apart:
//   1. askMicrophone(): the browser's microphone prompt. Called AT THE CLICK
//      (never at load). Rejects with a MicTransportError "refused" or
//      "no_microphone".
//   2. connect(profile, listeners): the session token + the room. Resolves to
//      a session (stop() disconnects at once); rejects with "connector_off",
//      "limited" (the rate limit), the account's own state ("trial_ended",
//      "trial_not_started", "subscription_expired": the route's 403) or "start_failed" (anything else).
// While live, the transport reports the input level (0..1) and a dropped
// session through the listeners.
// The mock (./mic-transport-mock.ts) drives every state in tests. The live
// transport (createLiveMicTransport, below) asks the server for a token
// (POST /api/vox/mic-session) and joins the room through ./mic-room, loaded
// with a dynamic import() at the click: the room SDK (and its vendor's
// names) never sits in the page's chunks.

import { askForAgent, TEST_START_PATH } from "@/lib/live-test/ask-agent";

/** The route's 403 codes for the account's state (lib/live-test/policy.ts TEST_ACCOUNT_ERRORS), as is. */
export const MIC_ACCOUNT_FAILURES = ["trial_ended", "trial_not_started", "subscription_expired"] as const;
export type MicAccountFailure = (typeof MIC_ACCOUNT_FAILURES)[number];
export const isMicAccountFailure = (v: unknown): v is MicAccountFailure => (MIC_ACCOUNT_FAILURES as readonly unknown[]).includes(v);

export type MicTransportFailure = MicAccountFailure | "refused" | "no_microphone" | "connector_off" | "limited" | "start_failed";

export class MicTransportError extends Error {
  readonly kind: MicTransportFailure;
  readonly retryAfterMinutes: number | null;
  /** "limited" only: the route's `limit` code as received, and its Retry-After in seconds. */
  readonly limited: { limit: unknown; retryAfterSec: number | null } | null;
  constructor(kind: MicTransportFailure, retryAfterMinutes: number | null = null, limited: MicTransportError["limited"] = null) {
    super(kind);
    this.name = "MicTransportError";
    this.kind = kind;
    this.retryAfterMinutes = retryAfterMinutes;
    this.limited = limited;
  }
}

/** One turn of the test conversation, as the worker publishes it. */
export type MicTranscriptLine = { role: "user" | "assistant"; text: string };

/** Which engine speaks in the test, as the worker's codes: `requested` = the one the server chose for it. */
export type MicEngineCodes = { requested: string; engine: string };

/** How many questions the customer's agent answered, or failed to answer, so far (the worker's running totals). */
export type MicAgentCount = { answered: number; failed: number };

export type MicListeners = {
  /** The microphone's input level while live (any number; the state machine clamps it to 0..1). */
  level: (value: number) => void;
  /** The session dropped (the server ended it, or the network). */
  dropped: () => void;
  /** A conversation turn the worker sent (receive only: the browser publishes nothing). Optional. */
  transcript?: (line: MicTranscriptLine) => void;
  /** The engine the test runs on, sent once when the agent first speaks (received only). Optional. */
  engine?: (codes: MicEngineCodes) => void;
  /** The customer's agent's totals: sent when the agent first speaks, then after each finished question. Optional. */
  agentCount?: (count: MicAgentCount) => void;
  /** Q1: who speaks now, from the room's active speakers (received only): a remote participant = the agent. Optional. */
  speaking?: (who: "agent" | "caller" | null) => void;
};

export type MicSession = {
  /** Disconnects at once: the counted time stops. Safe to call twice. */
  stop: () => void;
  /** Mutes / unmutes the microphone already published (no new track). A no-op after stop. Optional. */
  setMuted?: (muted: boolean) => void;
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
  return { kind: "start_failed", retryAfterMinutes: null };
}

// ── The live transport ──────────────────────────────────────────────────────

/** The server's 200 (#581: lib/live-test/voice-test.ts). */
export type MicSessionToken = { url: string; token: string; roomName: string; identity: string; maxSeconds: number };
/** The 200's permit for the second step, beside the token. */
export type MicSessionGrant = { token: MicSessionToken; start: string };

export const MIC_SESSION_PATH = "/api/vox/mic-session";

/** A non-200 answer of POST /api/vox/mic-session → the failure shown. Only the
 *  status, the `error` and `limit` codes and Retry-After are read; no server text is kept. */
export function micSessionFailure(status: number, body: unknown, retryAfter: string | null): MicTransportError {
  const code = body && typeof body === "object" && "error" in body ? (body as { error: unknown }).error : null;
  if (status === 429) {
    const sec = Number(retryAfter);
    const known = Number.isFinite(sec) && sec > 0;
    const limit = body && typeof body === "object" && "limit" in body ? (body as { limit: unknown }).limit : null;
    return new MicTransportError("limited", known ? Math.ceil(sec / 60) : null, { limit, retryAfterSec: known ? sec : null });
  }
  if (status === 409 && code === "connector_off") return new MicTransportError("connector_off");
  if (status === 403 && isMicAccountFailure(code)) return new MicTransportError(code);
  return new MicTransportError("start_failed");
}

/** The 200's shape, checked (a malformed answer is a failed start). */
export function readMicSessionToken(body: unknown): MicSessionGrant | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.url !== "string" || typeof b.token !== "string" || !b.url || !b.token) return null;
  if (typeof b.start !== "string" || !b.start) return null;
  return {
    token: {
      url: b.url,
      token: b.token,
      roomName: typeof b.roomName === "string" ? b.roomName : "",
      identity: typeof b.identity === "string" ? b.identity : "",
      maxSeconds: typeof b.maxSeconds === "number" ? b.maxSeconds : 0,
    },
    start: b.start,
  };
}

/** The room step (./mic-room joinMicRoom): url + token in, a session out. */
export type MicRoomJoin = (token: MicSessionToken, listeners: MicListeners) => Promise<MicSession>;

export type LiveMicDeps = {
  fetch: typeof fetch;
  /** The browser's prompt (navigator.mediaDevices.getUserMedia). */
  getUserMedia: (c: MediaStreamConstraints) => Promise<MediaStream>;
  /** The room step, loaded at the click (a dynamic import of ./mic-room). */
  loadRoom: () => Promise<MicRoomJoin>;
};

export const browserDeps = (): LiveMicDeps => ({
  fetch: (...a) => fetch(...a),
  getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
  loadRoom: () => import("./mic-room").then((m) => m.joinMicRoomWithSdk),
});

/**
 * The live transport for one connector: the profile sent is what the
 * « Voix et style » save would send (the EDITED keys only; never engine or
 * model), as { connectorId, profile } exactly.
 */
export function createLiveMicTransport<P extends object>(connectorId: string, deps: LiveMicDeps = browserDeps()): MicTransport<P> {
  return {
    async askMicrophone() {
      // The prompt only: the stream is released at once; the room opens its own.
      const stream = await deps.getUserMedia({ audio: true });
      for (const t of stream.getTracks()) t.stop();
    },
    async connect(profile, listeners) {
      let res: Response;
      try {
        res = await deps.fetch(MIC_SESSION_PATH, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ connectorId, profile }),
        });
      } catch {
        throw new MicTransportError("start_failed");
      }
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) throw micSessionFailure(res.status, body, res.headers.get("Retry-After"));
      const grant = readMicSessionToken(body);
      if (!grant) throw new MicTransportError("start_failed");
      let join: MicRoomJoin;
      try {
        join = await deps.loadRoom();
      } catch {
        throw new MicTransportError("start_failed");
      }
      let session: MicSession;
      let lost = false;
      try {
        session = await join(grant.token, {
          ...listeners,
          dropped: () => {
            lost = true;
            listeners.dropped();
          },
        });
      } catch {
        throw new MicTransportError("start_failed");
      }
      // In the room: ask for the agent. Refused, failed or unanswered → leave at once.
      if (!(await askForAgent(deps.fetch, TEST_START_PATH, grant.start)) || lost) {
        session.stop();
        throw new MicTransportError("start_failed");
      }
      return session;
    },
  };
}
