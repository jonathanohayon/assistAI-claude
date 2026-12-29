// Reception's side of the voice module's mic test: startTest() over the EXISTING live-test transport
// (components/live-test/connect-test-room: POST /api/live-test/token, then the room). Body: today's, byte for byte,
// unless the reception section is dirty (#765): then + `profile` (receptionTestProfile of the draft); never with an
// agentId. The draft refusals (409 not_testable, 400 invalid_voice_config, 403 admin_only) → their own sentences.
//   - limitMs: the token route's top-level `maxSeconds` × 1000; absent → null (the card shows no countdown);
//   - lines: the worker's transcript data messages (role user → caller, assistant → agent);
//   - state: resolves once connected (= live); the room's Disconnected → "ended" { reason: "limit" } when it lands
//     within endToleranceMs of the server's limit, "ended" { reason: "remote" } when the server side closed it
//     (room deleted / closed, participant removed), else "error" connection_lost (Q1: ended always says why);
//   - phases (Q1): onPhase("connecting") before the token / room, onPhase("mic") right before the microphone is
//     published (the browser's prompt); a refused microphone → mic_refused, none → no_microphone;
//   - who speaks (Q1): the room's active speakers (received only) → session.onSpeaking;
//   - mute: setMuted(m) → the room's local microphone (setMicrophoneEnabled(!m)), as LiveTestPanelLK does;
//   - failures: LiveTestError codes → the module's reason keys (no server text).
// The room SDK stays out of the page's chunks: connect-test-room is loaded with a dynamic import at the click.

import type { connectTestRoom as ConnectTestRoom, TestRoom, TestRoomEnd } from "../live-test/connect-test-room";
import { voicePatch } from "../bricks/voice/voice-ui";
import type { ClientVoice } from "../bricks/voice/voice-client";
import { LiveTestError, type LiveTestErrorCode } from "../live-test/live-test-error";
import { VoiceTestError, type VoiceTestReason } from "../voice-module/test-messages";
import type { VoiceModuleDraft, VoiceTestSession, VoiceTestStartOptions } from "../voice-module/types";
import { createSessionHub, limitMsFromBody } from "./session-hub";
import { withTestFake } from "./test-fake-gate";

export type ReceptionTestDeps = {
  /** connectTestRoom, loaded at the click. */
  load: () => Promise<typeof ConnectTestRoom>;
  /** The agent's audio sink (not in the DOM: an audio element plays detached). */
  createAudio: () => HTMLAudioElement | null;
  /** The clock the « dropped at the limit » rule reads (default Date.now). */
  now?: () => number;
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
  not_testable: "not_testable",
  invalid_voice_config: "invalid_voice_config",
  admin_only: "admin_only",
  agent_cannot_call: "agent_cannot_call",
  trial_ended: "trial_ended",
  trial_not_started: "trial_not_started",
  subscription_expired: "subscription_expired",
};

export function receptionTestFailure(e: unknown): VoiceTestError {
  // Reception's route has one account limit, per hour, and one for all accounts (lib/live-test/policy.ts LIVE_TEST_*).
  if (e instanceof LiveTestError && e.code === "rate_limited" && e.scope && e.minutes !== null)
    return new VoiceTestError("rate_limited", e.minutes, { limit: e.scope === "global" ? "busy" : "hour" });
  if (e instanceof LiveTestError) return new VoiceTestError(REASON[e.code] ?? "failed", e.code === "rate_limited" ? e.minutes : null);
  return new VoiceTestError("failed");
}

/**
 * The profile reception's token route takes (#765: vox's mic-session shape, honouring ONLY voiceId + style.speed;
 * warmth / emotion / language → 400). Sent only when the reception section is DIRTY and never with an agentId
 * (createReceptionStartTest); untouched → today's body, byte for byte. The pace notch IS the speed stop: reception's notch indexes VOICE_PACES, and tamara-voice's
 * PACE_TO_SPEED_STOP maps VOICE_PACES[i] → i (asserted by scripts/tests/voice-module-test-card.test.ts).
 */
/**
 * The reception VOICE is dirty: the save's own voicePatch(saved, current) is non-empty. A voice edited then put back
 * to its saved value is clean again (voicePatch compares values). Other form fields (hours, persona…) never count.
 */
export function receptionVoiceDirty(saved: ClientVoice, current: ClientVoice): boolean {
  return voicePatch(saved, current) !== null;
}

export type ReceptionTestProfile = { voiceId?: string; style?: { speed: 0 | 1 | 2 | 3 | 4 } };

export function receptionTestProfile(draft: VoiceModuleDraft): ReceptionTestProfile {
  const out: ReceptionTestProfile = {};
  if (typeof draft.voiceId === "string" && draft.voiceId) out.voiceId = draft.voiceId;
  const p = draft.pace;
  if (p === 0 || p === 1 || p === 2 || p === 3 || p === 4) out.style = { speed: p };
  return out;
}

/**
 * The site passes what LiveTestPanelLK passed (asUserId for an admin's view, agentId for an outbound agent), and
 * `dirty` (#765, « test what you see »): the reception section has unsaved changes → the draft's
 * receptionTestProfile rides in the token body; clean → no profile (today's body). NEVER with an agentId.
 */
export function createReceptionStartTest(
  opts: {
    asUserId?: string;
    agentId?: string;
    dirty?: boolean;
    /** A drop this close to the limit (ms) is the normal end. Default 2000. */ endToleranceMs?: number;
  },
  deps: ReceptionTestDeps = browserReceptionDeps(),
): (draft?: VoiceModuleDraft, options?: VoiceTestStartOptions) => Promise<VoiceTestSession> {
  const now = deps.now ?? (() => Date.now());
  const tolerance = opts.endToleranceMs ?? 2000;
  // withTestFake: the real transport, always in this tree (the harness's fake build alone flips its door).
  return withTestFake("reception", async (draft, options) => {
    const profile = opts.dirty && !opts.agentId && draft ? receptionTestProfile(draft) : undefined;
    let room: TestRoom | null = null;
    let micFailure: "refused" | "no_microphone" | null = null;
    let startedAt: number | null = null;
    let audio: HTMLAudioElement | null = null;
    const hub = createSessionHub(() => {
      const r = room;
      room = null;
      if (r) void r.disconnect().catch(() => {});
      if (audio) audio.srcObject = null;
    }, { metered: true }); // Metered: a live / draft test writes a calls row every minute counter sums (app/api/calls/end/route.ts).
    let connect: typeof ConnectTestRoom;
    try {
      connect = await deps.load();
    } catch {
      throw new VoiceTestError("failed");
    }
    const ended = (how?: TestRoomEnd) => {
      const limit = hub.session.limitMs;
      if (startedAt !== null && limit !== null && now() - startedAt >= limit - tolerance) hub.state("ended", { reason: "limit" });
      else if (how === "lost") hub.state("error", { reason: "connection_lost" });
      else hub.state("ended", { reason: "remote" });
    };
    options?.onPhase?.("connecting");
    try {
      await connect({
        asUserId: opts.asUserId,
        agentId: opts.agentId,
        ...(profile ? { profile } : {}),
        audioEl: () => (audio ??= deps.createAudio()),
        onTranscript: (line) => hub.line({ who: line.role === "user" ? "caller" : "agent", text: line.text }),
        onDisconnected: ended,
        onCreated: (r) => {
          room = r;
        },
        onTokenBody: (body) => hub.setLimitMs(limitMsFromBody(body)),
        onMicPrompt: () => options?.onPhase?.("mic"),
        onMicFailure: (kind) => {
          micFailure = kind;
        },
        onActiveSpeaker: (who) => hub.speaking(who),
      });
    } catch (e) {
      hub.session.stop();
      if (micFailure) throw new VoiceTestError(micFailure === "refused" ? "mic_refused" : "no_microphone");
      throw receptionTestFailure(e);
    }
    startedAt = now();
    hub.state("live");
    return {
      get limitMs() {
        return hub.session.limitMs;
      },
      onLine: hub.session.onLine,
      onState: hub.session.onState,
      onSpeaking: hub.session.onSpeaking,
      stop: hub.session.stop,
      setMuted: (muted: boolean) => {
        if (room && !hub.stopped) void room.setMicrophoneEnabled(!muted).catch(() => {});
      },
    };
  });
}
