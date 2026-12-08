// B4: the room step of « Tester au micro », over an INJECTED room SDK (the
// real one is bound in ./mic-room, loaded with a dynamic import at the click;
// tests pass a fake). What it does, and nothing else:
//   - room.connect(url, token);
//   - localParticipant.setMicrophoneEnabled(true): the microphone ONLY;
//   - room.on(TrackSubscribed): the agent's audio plays; room.on(Disconnected):
//     a drop the user did not ask for is reported;
//   - the level meter reads the LOCAL microphone track;
//   - stop(): room.disconnect(), the meter and the agent's audio released.
// It publishes no data of any kind (no data channel, no text stream, no RPC,
// no metadata / attributes).

import type { MicListeners, MicSession, MicSessionToken } from "./mic-transport";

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
  RoomEvent: { TrackSubscribed: string; Disconnected: string };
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
  return { stop };
}
