// #669: the vox home's capped REAL-voice try, client side (the try card's
// voice row, ./VoiceTry.tsx). Pure and client-safe: no environment, no SDK.
//   - the transport: the same two steps as « Tester au micro »
//     (./mic-transport.ts): askMicrophone() at the click (the microphone is
//     asked BEFORE any server request: a refused microphone costs no try),
//     then connect(): POST /api/public/voice-try { locale } and the room
//     joined through the SAME room step (./mic-room, a click-time import);
//   - the route's answers (lib/voice-try/handler.ts) read into what the card
//     shows: a 200 → the session (+ `remaining`); a 429 → capped (visitor /
//     active / global); 400 / 403 / 404 / 503 / anything else → "off" (the
//     written demo stays);
//   - the face: the machine's state (tamara-voice ui-core, through
//     ./use-mic-test) + the route's refusal → one of the seven states.
// Every number is read from lib/voice-try/policy.ts (client-safe), never typed.
import type { MicState } from "tamara-voice/ui-core";

import { VOICE_TRY_MAX_SECONDS, VOICE_TRY_SCOPES, VOICE_TRY_START_WAIT_MS, type VoiceTryLocale, type VoiceTryScope } from "@/lib/voice-try/policy";

import { MicTransportError, type LiveMicDeps, type MicSession, type MicSessionToken, type MicTransport } from "./mic-transport";
import { VOICE_TRY_ACTIVE_MARGIN_SECONDS, VOICE_TRY_PLACE_SECONDS } from "@/lib/voice-try/policy";
import type { MicStartFailure } from "./use-mic-test";

export const VOICE_TRY_PATH = "/api/public/voice-try";
/** The second step, once in the room: the agent is asked for (lib/voice-try/start.ts). */
export const VOICE_TRY_START_PATH = "/api/public/voice-try/start";

/** The session's length on the card's countdown (ms): the route's own constant. */
export const VOICE_TRY_LIMIT_MS = VOICE_TRY_MAX_SECONDS * 1000;

/**
 * tamaraVlad's rule (14/12): the worker stops the try 60–62 s after ITS join,
 * which is earlier than our `connected`. A drop at or after (maxSeconds − this)
 * on our countdown is the normal end (« ended (time limit) »); earlier, a lost
 * connection.
 */
export const VOICE_TRY_END_TOLERANCE_S = 5;

/** The last seconds: the timer turns bold + accent, and ONE polite announcement (VP 14/12). */
export const VOICE_TRY_WARN_SECONDS = 10;

/** What the route refused, as the card words it. */
export type VoiceTryRefusal = { kind: "capped"; scope: VoiceTryScope; retryAfterS: number | null } | { kind: "off" };

/**
 * A non-200 answer of POST /api/public/voice-try. Only the status, the
 * `error` / `scope` codes and Retry-After are read; no server text is kept.
 * 429 + a known scope → capped (an unknown or missing scope reads as
 * "global", the safest wording); everything else (400 invalid_body, the
 * empty 403 / 404, 503 unavailable, any other status) → "off".
 */
export function voiceTryRefusal(status: number, body: unknown, retryAfter: string | null): VoiceTryRefusal {
  if (status !== 429) return { kind: "off" };
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (b.error !== "try_rate_limited") return { kind: "off" };
  const scope = (VOICE_TRY_SCOPES as readonly unknown[]).includes(b.scope) ? (b.scope as VoiceTryScope) : "global";
  const sec = Number(retryAfter);
  return { kind: "capped", scope, retryAfterS: retryAfter !== null && Number.isFinite(sec) && sec > 0 ? Math.ceil(sec) : null };
}

/** When the button comes back by itself (seconds), or null: a running try of this visitor, or a short « full » (a place frees within VOICE_TRY_PLACE_SECONDS). */
export function voiceTryRearmAfter(r: VoiceTryRefusal | null): number | null {
  if (r?.kind !== "capped") return null;
  if (r.scope === "active") return r.retryAfterS ?? VOICE_TRY_MAX_SECONDS + VOICE_TRY_ACTIVE_MARGIN_SECONDS;
  return r.scope === "global" && r.retryAfterS !== null && r.retryAfterS <= VOICE_TRY_PLACE_SECONDS ? r.retryAfterS : null;
}

/** The 200, checked: { url, token, roomName, identity, maxSeconds, remaining, start }. Malformed → null (the card says « off »). */
export function readVoiceTryToken(body: unknown): { token: MicSessionToken; remaining: number | null; start: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.url !== "string" || typeof b.token !== "string" || !b.url || !b.token) return null;
  if (typeof b.start !== "string" || !b.start) return null;
  const remaining = typeof b.remaining === "number" && Number.isInteger(b.remaining) && b.remaining >= 0 ? b.remaining : null;
  return {
    token: {
      url: b.url,
      token: b.token,
      roomName: typeof b.roomName === "string" ? b.roomName : "",
      identity: typeof b.identity === "string" ? b.identity : "",
      maxSeconds: typeof b.maxSeconds === "number" ? b.maxSeconds : 0,
    },
    remaining,
    start: b.start,
  };
}

/** What the transport tells the card beside the machine: the route's refusal, or the try's `remaining`. */
export type VoiceTryReport = {
  refused: (r: VoiceTryRefusal) => void;
  minted: (remaining: number | null) => void;
};

const browserDeps = (): LiveMicDeps => ({
  fetch: (...a) => fetch(...a),
  getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
  loadRoom: () => import("./mic-room").then((m) => m.joinMicRoomWithSdk),
});

/**
 * The voice try's transport (the sample agent only: the server picks the
 * account, the agent and the length; the browser sends its page language).
 * A refusal is reported to the card, then thrown as a failed start (the
 * machine leaves "connecting"; the card shows the refusal's face).
 */
export function createVoiceTryTransport(locale: VoiceTryLocale, report: VoiceTryReport, deps: LiveMicDeps = browserDeps()): MicTransport<null> {
  return {
    async askMicrophone() {
      // The prompt only: the stream is released at once; the room opens its own.
      const stream = await deps.getUserMedia({ audio: true });
      for (const t of stream.getTracks()) t.stop();
    },
    async connect(_profile, listeners) {
      let res: Response;
      try {
        res = await deps.fetch(VOICE_TRY_PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale }) });
      } catch {
        report.refused({ kind: "off" });
        throw new MicTransportError("start_failed");
      }
      const body: unknown = await res.json().catch(() => null);
      if (res.status !== 200) {
        report.refused(voiceTryRefusal(res.status, body, res.headers.get("Retry-After")));
        throw new MicTransportError("start_failed");
      }
      const read = readVoiceTryToken(body);
      if (!read) {
        report.refused({ kind: "off" });
        throw new MicTransportError("start_failed");
      }
      // The try is spent (the route counted it at the mint): `remaining` is now known.
      report.minted(read.remaining);
      let session: MicSession;
      let lost = false;
      try {
        const join = await deps.loadRoom();
        session = await join(read.token, {
          ...listeners,
          dropped: () => {
            lost = true;
            listeners.dropped();
          },
        });
      } catch {
        throw new MicTransportError("start_failed");
      }
      // In the room: ask for the agent. Anything but the route's 204 → leave at once, the card says « off ».
      // (A timer, not AbortSignal.timeout: older browsers don't have it.)
      let started = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const wait = new AbortController();
        timer = setTimeout(() => wait.abort(), VOICE_TRY_START_WAIT_MS);
        const answer = await deps.fetch(VOICE_TRY_START_PATH, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ start: read.start }),
          signal: wait.signal,
        });
        started = answer.status === 204;
      } catch {
        started = false;
      } finally {
        clearTimeout(timer);
      }
      if (!started || lost) {
        session.stop();
        report.refused({ kind: "off" });
        throw new MicTransportError("start_failed");
      }
      return session;
    },
  };
}

/** The card's seven states (+ the two errors the sketch maps outside them). */
export type VoiceTryFace =
  | { face: "idle" }
  | { face: "asking" }
  | { face: "connecting" }
  | { face: "live"; elapsedMs: number; limitMs: number; level: number }
  | { face: "ended"; reason: "user" | "time_limit"; elapsedMs: number }
  | { face: "capped"; scope: VoiceTryScope }
  | { face: "off" }
  | { face: "micRefused"; reason: "refused" | "no_microphone" }
  | { face: "error"; code: "lost" | "start_failed" };

/** The machine's state + the route's refusal (null = none for this try) → the face. */
export function voiceTryFace(state: MicState, startFailure: MicStartFailure | null, refusal: VoiceTryRefusal | null): VoiceTryFace {
  switch (state.phase) {
    case "idle":
      return { face: "idle" };
    case "asking":
      return { face: "asking" };
    case "connecting":
      return { face: "connecting" };
    case "live":
      return { face: "live", elapsedMs: state.elapsedMs, limitMs: state.limitMs, level: state.level };
    case "ended":
      return { face: "ended", reason: state.reason, elapsedMs: state.elapsedMs };
    case "error":
      if (state.code === "refused" || state.code === "no_microphone") return { face: "micRefused", reason: state.code };
      if (refusal?.kind === "capped") return { face: "capped", scope: refusal.scope };
      if (refusal?.kind === "off") return { face: "off" };
      // The machine's own 429 never comes from this transport; read it as off (fail closed).
      if (state.code === "limit") return { face: "off" };
      return { face: "error", code: startFailure ? "start_failed" : "lost" };
  }
}

/** The faces during which a try holds the card (the written chips wait). */
export function voiceTryBusy(f: VoiceTryFace): boolean {
  return f.face === "asking" || f.face === "connecting" || f.face === "live";
}

/** The visitor's last try of the window is spent (the route said remaining 0 after a try of this page view). */
export function voiceTryLastTryDone(remaining: number | null | undefined, f: VoiceTryFace): boolean {
  return remaining === 0 && (f.face === "ended" || f.face === "idle" || f.face === "error");
}

/** The button can't start a try in this face (aria-disabled, focus kept); VP 15/12: also after the last try. */
export function voiceTryButtonOff(f: VoiceTryFace, writtenRunning: boolean, remaining: number | null = null): boolean {
  return writtenRunning || f.face === "asking" || f.face === "connecting" || f.face === "capped" || voiceTryLastTryDone(remaining, f);
}

/**
 * Whether the voice row shows the sign-up link in this face (VP 15/12: at most
 * ONE « créez un compte » link on the card: the card hides its « Pour entendre
 * votre propre agent » line whenever this is true). Capped visitor / global,
 * every ended face, and the last-try line carry it.
 */
export function voiceTrySignupLink(f: VoiceTryFace, remaining: number | null = null): boolean {
  return (f.face === "capped" && f.scope !== "active") || f.face === "ended" || voiceTryLastTryDone(remaining, f);
}

/** In the last VOICE_TRY_WARN_SECONDS of a live try. */
export function voiceTryWarning(f: VoiceTryFace): boolean {
  return f.face === "live" && f.limitMs - f.elapsedMs <= VOICE_TRY_WARN_SECONDS * 1000;
}

/**
 * After a first try of this page view (the route said `remaining`): 1 →
 * « Il vous reste un essai »; 0 → « C'était votre dernier essai à la voix
 * pour le moment » (VP 15/12); unknown → nothing; never before the first try,
 * never a count.
 */
export function voiceTryRemainingLine(remaining: number | null | undefined, f: VoiceTryFace): "one" | "none" | null {
  // `remaining` exists only once a try of this page view was minted (null before: never a line).
  if (remaining === null || remaining === undefined) return null;
  if (f.face !== "ended" && f.face !== "idle" && f.face !== "error") return null;
  // VP 15/12: right after the last try, « C'était votre dernier essai à la voix pour le moment. Posez
  // une question écrite ci-dessus, ou créez un compte… » (a rolling window: never « aujourd'hui »).
  return remaining === 1 ? "one" : remaining === 0 ? "none" : null;
}
