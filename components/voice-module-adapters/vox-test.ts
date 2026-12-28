// Vox's side of the voice module's mic test: startTest() over the EXISTING vox transport
// (components/vox/mic-transport createLiveMicTransport: the microphone prompt, then POST /api/vox/mic-session with
// { connectorId, profile } unchanged, then the room through mic-room).
//   - limitMs: the route's top-level `maxSeconds` × 1000, read from the 200 the transport receives (a pass-through
//     fetch); absent → null (no countdown). Never MIC_SESSION_LIMIT_MS.
//   - profile (Q1, VP « test what you see »): the CURRENT draft's (opts.profile: a value, or a function of the
//     module's draft called at each start). The agent page passes micProfileFor(state) of the state on screen
//     (renewed with it): the edited keys of the view shown, + the draft engine option under M3. A key whose control
//     the view does not show is never in it.
//   - lines (Q1): the worker's transcript turns, RECEIVED on the room's data channel (mic-room-core
//     parseMicTranscript): user → caller, assistant → agent. The browser publishes nothing.
//   - state: resolves once connected (= live); a drop → "error" connection_lost, unless it lands within
//     endToleranceMs of the server's limit (the worker stops at ITS clock: the normal end) → "ended".
//   - mute (Q1): setMuted → the vox session's setMuted (localParticipant.setMicrophoneEnabled(!muted) on the
//     microphone already published); a no-op after stop.
//   - phases (Q1): onPhase("mic") right before the browser's microphone prompt, onPhase("connecting") right before
//     the token / room; a drop at the limit is "ended" { reason: "limit" };
//   - who speaks (Q1): the room's active speakers (mic-room-core, received only) → session.onSpeaking;
//   - another engine: the worker's codes (mic-room-core parseMicEngine) → the names of the route's own `engineNames`;
//     the same engine, no message, no names or an unknown code → nothing shown;
//   - the customer's agent: the worker's totals (mic-room-core parseMicAgentCount) → session.onAgentCount;
//   - failures: MicTransportError kinds → the module's reason keys. The 429 says which limit was reached
//     and when a new test can start (./test-wait.ts), a day's limit in the ACCOUNT's zone (opts.timeZone).

import { browserDeps, createLiveMicTransport, isMicAccountFailure, micFailureKind, MIC_SESSION_PATH, MicTransportError, type LiveMicDeps, type MicSession } from "../vox/mic-transport";
import { VoiceTestError } from "../voice-module/test-messages";
import type { VoiceModuleDraft, VoiceTestSession, VoiceTestStartOptions } from "../voice-module/types";
import { createSessionHub, limitMsFromBody } from "./session-hub";
import { withTestFake } from "./test-fake-gate";
import { testWait } from "./test-wait";

export type VoxTestOptions<P extends object> = {
  connectorId: string;
  /** What the transport sends as `profile`: a fixed one, or built from the module's draft at each start. */
  profile: P | ((draft: VoiceModuleDraft | undefined) => P);
  /** A drop this close to the limit (ms) is the normal end. Default 0. */
  endToleranceMs?: number;
  /** The account's display zone (IANA): the clock time of a day's limit. Absent = the browser's. */
  timeZone?: string;
  now?: () => number;
};

/** The 200's `engineNames` (code → display name): the non-blank strings only; anything else → none. */
export function engineNamesFromBody(body: unknown): ReadonlyMap<string, string> {
  const v = body && typeof body === "object" ? (body as Record<string, unknown>).engineNames : null;
  if (!v || typeof v !== "object" || Array.isArray(v)) return new Map();
  return new Map(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== ""));
}

/** The pass-through: the transport's own fetch, plus a read of its 200's maxSeconds (the body sent is untouched). */
export function withLimitRead(base: LiveMicDeps, onLimit: (limitMs: number | null) => void, onBody?: (body: unknown) => void): LiveMicDeps {
  return {
    ...base,
    fetch: async (input, init) => {
      const res = await base.fetch(input, init);
      // The token's answer only: the second step's has no body.
      if (res.ok && input === MIC_SESSION_PATH) {
        try {
          const body: unknown = await res.clone().json();
          onLimit(limitMsFromBody(body));
          onBody?.(body);
        } catch {
          onLimit(null);
        }
      }
      return res;
    },
  };
}

export function createVoxStartTest<P extends object>(
  opts: VoxTestOptions<P>,
  deps: LiveMicDeps = browserDeps(),
): (draft?: VoiceModuleDraft, options?: VoiceTestStartOptions) => Promise<VoiceTestSession> {
  const now = opts.now ?? (() => Date.now());
  const tolerance = opts.endToleranceMs ?? 0;
  // withTestFake: the real transport, always in this tree (the harness's fake build alone flips its door).
  return withTestFake("vox", async (draft, options) => {
    const profile = typeof opts.profile === "function" ? opts.profile(draft) : opts.profile;
    let limitMs: number | null = null;
    let names: ReadonlyMap<string, string> = new Map();
    const transport = createLiveMicTransport<P>(
      opts.connectorId,
      withLimitRead(
        deps,
        (v) => {
          limitMs = v;
        },
        (body) => {
          names = engineNamesFromBody(body);
        },
      ),
    );
    options?.onPhase?.("mic");
    try {
      await transport.askMicrophone();
    } catch (e) {
      throw new VoiceTestError(micFailureKind(e, "permission").kind === "no_microphone" ? "no_microphone" : "mic_refused");
    }
    let mic: MicSession | null = null;
    let startedAt = 0;
    // Metered: the vox mic test writes a calls row (worker postVoiceTestEnd) that every minute counter sums.
    const hub = createSessionHub(() => mic?.stop(), { metered: true });
    options?.onPhase?.("connecting");
    try {
      mic = await transport.connect(profile, {
        level: () => {},
        transcript: (line) => hub.line({ who: line.role === "user" ? "caller" : "agent", text: line.text }),
        speaking: (who) => hub.speaking(who),
        engine: (codes) => {
          const requested = names.get(codes.requested);
          const used = names.get(codes.engine);
          if (codes.requested !== codes.engine && requested && used) hub.otherEngine({ requested, used });
        },
        agentCount: (count) => hub.agentCount(count),
        dropped: () => {
          const limit = hub.session.limitMs;
          if (limit !== null && now() - startedAt >= limit - tolerance) hub.state("ended", { reason: "limit" });
          else hub.state("error", { reason: "connection_lost" });
        },
      });
    } catch (e) {
      const f = micFailureKind(e, "connect");
      if (f.kind === "limited") {
        const l = e instanceof MicTransportError ? e.limited : null;
        throw new VoiceTestError("rate_limited", f.retryAfterMinutes, l ? testWait(l.limit, l.retryAfterSec, now(), opts.timeZone) : null);
      }
      if (f.kind === "connector_off") throw new VoiceTestError("connector_off");
      if (isMicAccountFailure(f.kind)) throw new VoiceTestError(f.kind);
      throw new VoiceTestError("failed");
    }
    hub.setLimitMs(limitMs);
    startedAt = now();
    hub.state("live");
    const opened = mic;
    if (!opened.setMuted) return hub.session;
    return {
      get limitMs() {
        return hub.session.limitMs;
      },
      onLine: hub.session.onLine,
      onState: hub.session.onState,
      onSpeaking: hub.session.onSpeaking,
      onOtherEngine: hub.session.onOtherEngine,
      onAgentCount: hub.session.onAgentCount,
      stop: hub.session.stop,
      setMuted: (muted: boolean) => {
        if (!hub.stopped) opened.setMuted?.(muted);
      },
    };
  });
}
