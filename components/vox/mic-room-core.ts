// B4: the room step of « Tester au micro », over an INJECTED room SDK (the
// real one is bound in ./mic-room, loaded with a dynamic import at the click;
// tests pass a fake). What it does, and nothing else:
//   - room.connect(url, token);
//   - localParticipant.setMicrophoneEnabled(true): the microphone ONLY;
//   - room.on(TrackSubscribed): the agent's audio plays; room.on(Disconnected):
//     a drop the user did not ask for is reported;
//   - room.on(DataReceived) (Q1, VP): RECEIVES the worker's transcript turns
//     ({"type":"transcript","role":"user"|"assistant","text"}), parsed
//     defensively (parseMicTranscript), and the engine the test runs on
//     (parseMicEngine), and how many questions the customer's agent answered
//     (parseMicAgentCount); anything else is ignored silently;
//   - room.on(ActiveSpeakersChanged) (Q1, VP): RECEIVES the room's active speakers → listeners.speaking
//     (a remote participant speaking = the agent; only the local one = the caller; none = null);
//   - setMuted(m): localParticipant.setMicrophoneEnabled(!m) on the microphone
//     already published (as reception's LiveTestPanelLK); a no-op after stop;
//   - the level meter reads the LOCAL microphone track;
//   - stop(): room.disconnect(), the meter and the agent's audio released.
// It publishes no data of any kind (no data sent on the channel, no text
// stream, no RPC, no metadata / attributes, no track beyond the microphone).

import type { MicAgentCount, MicEngineCodes, MicListeners, MicSession, MicSessionToken, MicTranscriptLine } from "./mic-transport";

/** The subset of a remote track the step touches. */
export type MicRemoteTrack = { kind: string; attach: () => HTMLMediaElement; detach: () => unknown };

export interface MicRoomLike {
  on(event: string, fn: (...args: never[]) => void): unknown;
  connect(url: string, token: string): Promise<void>;
  disconnect(): Promise<void>;
  localParticipant: {
    setMicrophoneEnabled(enabled: boolean): Promise<{ track?: { mediaStreamTrack?: MediaStreamTrack } } | undefined>;
  };
}

export type MicRoomSdk = {
  Room: new (options?: object) => MicRoomLike;
  /** DataReceived: absent → no transcript handler (an SDK fake without it). */
  RoomEvent: { TrackSubscribed: string; Disconnected: string; DataReceived?: string; ActiveSpeakersChanged?: string };
  Track: { Kind: { Audio: string } };
};

/** Reads the local microphone's level (0..1). */
export type MicLevelMeter = { level: () => number; stop: () => void };
export type MicMeterFactory = (track: MediaStreamTrack) => MicLevelMeter;

export type MicRoomEnv = {
  meter: MicMeterFactory;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
};

/** A transcript turn's text is cut to this many characters (defensive; reception keeps no cap). */
export const MIC_TRANSCRIPT_MAX_CHARS = 2000;
/** A data payload larger than this is not even decoded. */
export const MIC_TRANSCRIPT_MAX_BYTES = 16_384;

/**
 * One data payload → a transcript turn, or null. ONLY {"type":"transcript","role":"user"|"assistant","text":string}
 * with a non-blank text; malformed JSON, another type, an unknown role, a non-string text → null (ignored silently).
 */
export function parseMicTranscript(payload: unknown): MicTranscriptLine | null {
  if (!(payload instanceof Uint8Array) || payload.byteLength > MIC_TRANSCRIPT_MAX_BYTES) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return null;
  }
  if (!msg || typeof msg !== "object") return null;
  const m = msg as { type?: unknown; role?: unknown; text?: unknown };
  if (m.type !== "transcript" || (m.role !== "user" && m.role !== "assistant") || typeof m.text !== "string") return null;
  const text = m.text.trim().slice(0, MIC_TRANSCRIPT_MAX_CHARS);
  return text ? { role: m.role, text } : null;
}

const ENGINE_CODE = /^[a-z][a-z0-9_]{0,31}$/;

/**
 * One data payload → the test's engine codes, or null. ONLY {"type":"test_engine","requested":code,"engine":code}; the
 * codes are looked up in the server's names (never shown as is), so an unknown one shows nothing.
 */
export function parseMicEngine(payload: unknown): MicEngineCodes | null {
  if (!(payload instanceof Uint8Array) || payload.byteLength > MIC_TRANSCRIPT_MAX_BYTES) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return null;
  }
  if (!msg || typeof msg !== "object") return null;
  const m = msg as { type?: unknown; requested?: unknown; engine?: unknown };
  if (m.type !== "test_engine" || typeof m.requested !== "string" || typeof m.engine !== "string") return null;
  return ENGINE_CODE.test(m.requested) && ENGINE_CODE.test(m.engine) ? { requested: m.requested, engine: m.engine } : null;
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/**
 * One data payload → the customer's agent's totals, or null. ONLY {"type":"test_agent","answered":n,"failed":n} with
 * two whole numbers; any other key is dropped here, so nothing but the two numbers can reach the screen.
 */
export function parseMicAgentCount(payload: unknown): MicAgentCount | null {
  if (!(payload instanceof Uint8Array) || payload.byteLength > MIC_TRANSCRIPT_MAX_BYTES) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return null;
  }
  if (!msg || typeof msg !== "object") return null;
  const m = msg as { type?: unknown; answered?: unknown; failed?: unknown };
  if (m.type !== "test_agent" || !isCount(m.answered) || !isCount(m.failed)) return null;
  return { answered: m.answered, failed: m.failed };
}

/** The active speakers (the SDK's Participant[]) → who speaks: a remote one = the agent; only the local = the caller. */
export function micSpeaker(speakers: unknown): "agent" | "caller" | null {
  if (!Array.isArray(speakers) || speakers.length === 0) return null;
  const local = (p: unknown) => typeof p === "object" && p !== null && (p as { isLocal?: unknown }).isLocal === true;
  return speakers.some((p) => !local(p)) ? "agent" : "caller";
}

/** How often the meter is read while live. */
export const MIC_LEVEL_MS = 100;

/** The browser's meter: an AnalyserNode over the local track, RMS of the waveform. */
export const webAudioMeter: MicMeterFactory = (track) => {
  const Ctx = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  if (!Ctx) return { level: () => 0, stop: () => {} };
  const ctx = new Ctx();
  const source = ctx.createMediaStreamSource(new MediaStream([track]));
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  return {
    level: () => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      // Speech RMS sits around 0.02–0.2: scaled so a normal voice lights most bars.
      return Math.min(1, Math.sqrt(sum / buf.length) * 5);
    },
    stop: () => {
      source.disconnect();
      void ctx.close().catch(() => {});
    },
  };
};

const browserEnv = (): MicRoomEnv => ({
  meter: webAudioMeter,
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (id) => window.clearInterval(id as number),
});

export async function joinMicRoom(sdk: MicRoomSdk, token: MicSessionToken, listeners: MicListeners, env: MicRoomEnv = browserEnv()): Promise<MicSession> {
  const room = new sdk.Room({ audioCaptureDefaults: { autoGainControl: true, echoCancellation: true, noiseSuppression: true } });
  let closing = false;
  let meter: MicLevelMeter | null = null;
  let poll: unknown = null;
  const played: MicRemoteTrack[] = [];

  const release = () => {
    if (poll !== null) env.clearInterval(poll);
    poll = null;
    meter?.stop();
    meter = null;
    for (const t of played.splice(0)) t.detach();
  };
  const stop = () => {
    if (closing) return;
    closing = true;
    release();
    void room.disconnect().catch(() => {});
  };

  room.on(sdk.RoomEvent.TrackSubscribed, ((track: MicRemoteTrack) => {
    if (closing || track.kind !== sdk.Track.Kind.Audio) return;
    const el = track.attach();
    played.push(track);
    void el.play?.().catch(() => {});
  }) as (...args: never[]) => void);
  if (sdk.RoomEvent.DataReceived && (listeners.transcript || listeners.engine || listeners.agentCount)) {
    room.on(sdk.RoomEvent.DataReceived, ((payload: unknown) => {
      if (closing) return;
      const line = parseMicTranscript(payload);
      if (line) return listeners.transcript?.(line);
      const codes = listeners.engine ? parseMicEngine(payload) : null;
      if (codes) return listeners.engine?.(codes);
      const count = listeners.agentCount ? parseMicAgentCount(payload) : null;
      if (count) listeners.agentCount?.(count);
    }) as (...args: never[]) => void);
  }
  if (sdk.RoomEvent.ActiveSpeakersChanged && listeners.speaking) {
    const onSpeaking = listeners.speaking;
    room.on(sdk.RoomEvent.ActiveSpeakersChanged, ((speakers: unknown) => {
      if (closing) return;
      onSpeaking(micSpeaker(speakers));
    }) as (...args: never[]) => void);
  }
  room.on(sdk.RoomEvent.Disconnected, (() => {
    if (closing) return;
    closing = true;
    release();
    listeners.dropped();
  }) as (...args: never[]) => void);

  try {
    await room.connect(token.url, token.token);
    const pub = await room.localParticipant.setMicrophoneEnabled(true);
    const track = pub?.track?.mediaStreamTrack;
    if (track && !closing) {
      const m = env.meter(track);
      meter = m;
      poll = env.setInterval(() => listeners.level(m.level()), MIC_LEVEL_MS);
    }
  } catch (e) {
    stop();
    throw e;
  }
  const setMuted = (muted: boolean) => {
    if (closing) return;
    void room.localParticipant.setMicrophoneEnabled(!muted).catch(() => {});
  };
  return { stop, setMuted };
}
