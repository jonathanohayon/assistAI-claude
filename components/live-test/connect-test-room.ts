// The live test's call setup: token request + the room SDK. Loaded with a
// dynamic import() only when someone starts a test call, so the SDK (large,
// and full of its vendor's names) is not part of the dashboard's chunks.

import { DisconnectReason, Room, RoomEvent, Track, type Participant, type RemoteAudioTrack, type RemoteTrack } from "livekit-client";

import { askForAgent, TEST_START_PATH } from "@/lib/live-test/ask-agent";
import { LiveTestError, liveTestErrorFromResponse } from "./live-test-error";

type WebTokenResponse = {
  url: string;
  token: string;
  roomName: string;
  identity: string;
  start: string;
};

export type TranscriptLine = { role: "user" | "assistant"; text: string };

/** Who speaks now, from the room's active speakers (received; nothing is published). */
export type TestRoomSpeaker = "agent" | "caller" | null;

/** How the room ended: the other side closed it (the room deleted / closed, this participant removed), or lost. */
export type TestRoomEnd = "remote" | "lost";

/** A disconnect reason → remote (the server side ended the session on purpose) or lost (anything else). */
export function testRoomEnd(reason: DisconnectReason | undefined): TestRoomEnd {
  return reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED || reason === DisconnectReason.PARTICIPANT_REMOVED
    ? "remote"
    : "lost";
}

/** The active speakers → who speaks: a remote participant = the agent; only the local one = the caller. */
export function testRoomSpeaker(speakers: readonly Pick<Participant, "isLocal">[]): TestRoomSpeaker {
  if (speakers.some((p) => !p.isLocal)) return "agent";
  return speakers.length > 0 ? "caller" : null;
}

/** What the panel needs from a connected test room. */
export type TestRoom = {
  disconnect: () => Promise<void>;
  setMicrophoneEnabled: (on: boolean) => Promise<unknown>;
};

/**
 * Creates the room and wires its events. `onCreated` hands the room back
 * before connecting, so the panel can tear it down if connecting fails.
 */
export async function connectTestRoom(opts: {
  asUserId?: string;
  agentId?: string;
  /** #765: the reception draft to test (vox's mic shape). Absent → today's body, byte for byte. Never with agentId. */
  profile?: Record<string, unknown>;
  audioEl: () => HTMLAudioElement | null;
  onTranscript: (line: TranscriptLine) => void;
  /** The room ended; `how` (optional to read): remote (the server side ended it) or lost. */
  onDisconnected: (how?: TestRoomEnd) => void;
  onCreated: (room: TestRoom) => void;
  /** Q1: called right before the microphone is published (the browser's prompt opens then). */
  onMicPrompt?: () => void;
  /** Q1: the microphone publish failed: the browser refused it, or there is no microphone. */
  onMicFailure?: (kind: "refused" | "no_microphone") => void;
  /** Q1: the room's active speaker (RoomEvent.ActiveSpeakersChanged), received only. */
  onActiveSpeaker?: (who: TestRoomSpeaker) => void;
  /** The token route's parsed 200, as received (the voice module's adapter reads `maxSeconds` from it). */
  onTokenBody?: (body: unknown) => void;
}): Promise<TestRoom> {
  // Every failure leaves here as a LiveTestError (a code, no server text).
  let res: Response;
  try {
    res = await fetch("/api/live-test/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(opts.asUserId ? { asUserId: opts.asUserId } : {}),
        ...(opts.agentId ? { agentId: opts.agentId } : {}),
        ...(opts.profile && !opts.agentId ? { profile: opts.profile } : {}),
      }),
    });
  } catch {
    throw new LiveTestError("connect_failed");
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw liveTestErrorFromResponse(res.status, t, res.headers.get("Retry-After"));
  }
  let url: string;
  let token: string;
  let start: string;
  try {
    const body = (await res.json()) as WebTokenResponse;
    ({ url, token, start } = body);
    opts.onTokenBody?.(body);
  } catch {
    throw new LiveTestError("failed");
  }
  try {
    return await joinRoom(url, token, start, opts);
  } catch {
    throw new LiveTestError("connect_failed");
  }
}

async function joinRoom(
  url: string,
  token: string,
  start: string,
  opts: Parameters<typeof connectTestRoom>[0],
): Promise<TestRoom> {
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    audioCaptureDefaults: {
      autoGainControl: true,
      echoCancellation: true,
      noiseSuppression: true,
    },
  });
  const handle: TestRoom = {
    disconnect: () => room.disconnect(),
    setMicrophoneEnabled: (on) => room.localParticipant.setMicrophoneEnabled(on),
  };
  opts.onCreated(handle);

  room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
    if (track.kind !== Track.Kind.Audio) return;
    const audioTrack = track as RemoteAudioTrack;
    const el = opts.audioEl();
    if (!el) return;
    audioTrack.attach(el);
    void el.play().catch(() => {
      // autoplay may be silently blocked
    });
  });

  room.on(RoomEvent.DataReceived, (payload: Uint8Array) => {
    try {
      const text = new TextDecoder().decode(payload);
      const msg = JSON.parse(text) as {
        type?: string;
        role?: "user" | "assistant";
        text?: string;
      };
      if (
        msg.type === "transcript" &&
        (msg.role === "user" || msg.role === "assistant") &&
        typeof msg.text === "string" &&
        msg.text.trim()
      ) {
        opts.onTranscript({ role: msg.role, text: msg.text.trim() });
      }
    } catch {
      // non-JSON payload
    }
  });

  if (opts.onActiveSpeaker) {
    const onSpeaker = opts.onActiveSpeaker;
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => onSpeaker(testRoomSpeaker(speakers)));
  }

  let lost = false;
  room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
    lost = true;
    opts.onDisconnected(testRoomEnd(reason));
  });

  await room.connect(url, token);
  // In the room: ask for the agent. Refused, failed, unanswered, or the room lost meanwhile → leave at once.
  if (!(await askForAgent((...a) => fetch(...a), TEST_START_PATH, start)) || lost) {
    void room.disconnect().catch(() => {});
    throw new LiveTestError("connect_failed");
  }
  opts.onMicPrompt?.();
  try {
    await room.localParticipant.setMicrophoneEnabled(true);
  } catch (e) {
    const name = typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : "";
    if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") opts.onMicFailure?.("refused");
    else if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") opts.onMicFailure?.("no_microphone");
    throw e;
  }
  return handle;
}
