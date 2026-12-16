// Reception's side of the voice module's mic test: startTest() over the EXISTING live-test transport
// (components/live-test/connect-test-room: POST /api/live-test/token, body unchanged, then the room).
//   - limitMs: the token route's top-level `maxSeconds` × 1000; absent → null (the card shows no countdown);
//   - lines: the worker's transcript data messages (role user → caller, assistant → agent);
//   - state: resolves once connected (= live); the room's Disconnected → "ended" (reception went back to idle);
//   - mute: setMuted(m) → the room's local microphone (setMicrophoneEnabled(!m)), as LiveTestPanelLK does;
//   - failures: LiveTestError codes → the module's reason keys (no server text).
// The room SDK stays out of the page's chunks: connect-test-room is loaded with a dynamic import at the click.

import type { connectTestRoom as ConnectTestRoom, TestRoom } from "../live-test/connect-test-room";
import { LiveTestError, type LiveTestErrorCode } from "../live-test/live-test-error";
import { VoiceTestError, type VoiceTestReason } from "../voice-module/test-messages";
import type { VoiceModuleDraft, VoiceTestSession } from "../voice-module/types";
import { createSessionHub, limitMsFromBody } from "./session-hub";

export type ReceptionTestDeps = {
  /** connectTestRoom, loaded at the click. */
  load: () => Promise<typeof ConnectTestRoom>;
  /** The agent's audio sink (not in the DOM: an audio element plays detached). */
  createAudio: () => HTMLAudioElement | null;
};

const browserReceptionDeps = (): ReceptionTestDeps => ({
  load: () => import("../live-test/connect-test-room").then((m) => m.connectTestRoom),
  createAudio: () => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("audio");
    el.autoplay = true;
    el.setAttribute("playsinline", "");
    return el;
  },
});

const REASON: Record<LiveTestErrorCode, VoiceTestReason> = {
  not_configured: "not_configured",
  rate_limited: "rate_limited",
  unavailable: "unavailable",
  unauthorized: "unauthorized",
  forbidden: "failed",
  plan_required: "plan_required",
  connect_failed: "connect_failed",
  failed: "failed",
};

export function receptionTestFailure(e: unknown): VoiceTestError {
  if (e instanceof LiveTestError) return new VoiceTestError(REASON[e.code] ?? "failed", e.code === "rate_limited" ? e.minutes : null);
  return new VoiceTestError("failed");
}

/**
 * The profile reception's token route WILL take (tamaraVlad: vox's mic-session shape, honouring ONLY voiceId +
 * style.speed; warmth / emotion / language → 400). NOT SENT YET: the request body stays today's until the route
 * lands. The pace notch IS the speed stop: reception's notch indexes VOICE_PACES, and tamara-voice's
 * PACE_TO_SPEED_STOP maps VOICE_PACES[i] → i (asserted by scripts/tests/voice-module-test-card.test.ts).
 */
export type ReceptionTestProfile = { voiceId?: string; style?: { speed: 0 | 1 | 2 | 3 | 4 } };

export function receptionTestProfile(draft: VoiceModuleDraft): ReceptionTestProfile {
  const out: ReceptionTestProfile = {};
  if (typeof draft.voiceId === "string" && draft.voiceId) out.voiceId = draft.voiceId;
  const p = draft.pace;
  if (p === 0 || p === 1 || p === 2 || p === 3 || p === 4) out.style = { speed: p };
  return out;
}

/** The site passes what LiveTestPanelLK passed (asUserId for an admin's view, agentId for an outbound agent). */
export function createReceptionStartTest(
  opts: { asUserId?: string; agentId?: string },
  deps: ReceptionTestDeps = browserReceptionDeps(),
): () => Promise<VoiceTestSession> {
  return async () => {
    let room: TestRoom | null = null;
    let audio: HTMLAudioElement | null = null;
    const hub = createSessionHub(() => {
      const r = room;
      room = null;
      if (r) void r.disconnect().catch(() => {});
      if (audio) audio.srcObject = null;
    });
    let connect: typeof ConnectTestRoom;
    try {
      connect = await deps.load();
    } catch {
      throw new VoiceTestError("failed");
    }
    try {
      await connect({
        asUserId: opts.asUserId,
        agentId: opts.agentId,
        audioEl: () => (audio ??= deps.createAudio()),
        onTranscript: (line) => hub.line({ who: line.role === "user" ? "caller" : "agent", text: line.text }),
        onDisconnected: () => hub.state("ended"),
        onCreated: (r) => {
          room = r;
        },
        onTokenBody: (body) => hub.setLimitMs(limitMsFromBody(body)),
      });
    } catch (e) {
      hub.session.stop();
      throw receptionTestFailure(e);
    }
    hub.state("live");
    return {
      get limitMs() {
        return hub.session.limitMs;
      },
      onLine: hub.session.onLine,
      onState: hub.session.onState,
      stop: hub.session.stop,
      setMuted: (muted: boolean) => {
        if (room && !hub.stopped) void room.setMicrophoneEnabled(!muted).catch(() => {});
      },
    };
  };
}
