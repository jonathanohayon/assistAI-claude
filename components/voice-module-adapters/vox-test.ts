// Vox's side of the voice module's mic test: startTest() over the EXISTING vox transport
// (components/vox/mic-transport createLiveMicTransport: the microphone prompt, then POST /api/vox/mic-session with
// { connectorId, profile } unchanged, then the room through mic-room).
//   - limitMs: the route's top-level `maxSeconds` × 1000, read from the 200 the transport receives (a pass-through
//     fetch); absent → null (no countdown). Never MIC_SESSION_LIMIT_MS.
//   - lines: NONE. The vox room step subscribes to no data channel (mic-room-core: « no data channel, no text
//     stream, no RPC »), so this transport has no transcript today: onLine never fires.
//   - state: resolves once connected (= live); a drop → "error" connection_lost, unless it lands within
//     endToleranceMs of the server's limit (the worker stops at ITS clock: the normal end) → "ended".
//   - mute: NONE (setMuted omitted). The vox MicSession has only stop(): muting would need a transport
//     contract change, so the card shows no mute toggle on vox.
//   - failures: MicTransportError kinds → the module's reason keys. The 429 carries no minutes figure (vox's
//     one-sentence rule, VP 07/12).

import { browserDeps, createLiveMicTransport, micFailureKind, type LiveMicDeps, type MicSession } from "../vox/mic-transport";
import { VoiceTestError } from "../voice-module/test-messages";
import type { VoiceTestSession } from "../voice-module/types";
import { createSessionHub, limitMsFromBody } from "./session-hub";

export type VoxTestOptions<P extends object> = {
  connectorId: string;
  /** What the transport sends as `profile` today (the agent page: SAVED_MIC_PROFILE, {}). */
  profile: P;
  /** A drop this close to the limit (ms) is the normal end. Default 0. */
  endToleranceMs?: number;
  now?: () => number;
};

/** The pass-through: the transport's own fetch, plus a read of its 200's maxSeconds (the body sent is untouched). */
export function withLimitRead(base: LiveMicDeps, onLimit: (limitMs: number | null) => void): LiveMicDeps {
  return {
    ...base,
    fetch: async (input, init) => {
      const res = await base.fetch(input, init);
      if (res.ok) {
        try {
          onLimit(limitMsFromBody(await res.clone().json()));
        } catch {
          onLimit(null);
        }
      }
      return res;
    },
  };
}

export function createVoxStartTest<P extends object>(opts: VoxTestOptions<P>, deps: LiveMicDeps = browserDeps()): () => Promise<VoiceTestSession> {
  const now = opts.now ?? (() => Date.now());
  const tolerance = opts.endToleranceMs ?? 0;
  return async () => {
    let limitMs: number | null = null;
    const transport = createLiveMicTransport<P>(
      opts.connectorId,
      withLimitRead(deps, (v) => {
        limitMs = v;
      }),
    );
    try {
      await transport.askMicrophone();
    } catch (e) {
      throw new VoiceTestError(micFailureKind(e, "permission").kind === "no_microphone" ? "no_microphone" : "mic_refused");
    }
    let mic: MicSession | null = null;
    let startedAt = 0;
    const hub = createSessionHub(() => mic?.stop());
    try {
      mic = await transport.connect(opts.profile, {
        level: () => {},
        dropped: () => {
          const limit = hub.session.limitMs;
          if (limit !== null && now() - startedAt >= limit - tolerance) hub.state("ended");
          else hub.state("error", { reason: "connection_lost" });
        },
      });
    } catch (e) {
      const f = micFailureKind(e, "connect");
      if (f.kind === "limited") throw new VoiceTestError("rate_limited", null);
      if (f.kind === "connector_off") throw new VoiceTestError("connector_off");
      throw new VoiceTestError("failed");
    }
    hub.setLimitMs(limitMs);
    startedAt = now();
    hub.state("live");
    return hub.session;
  };
}
