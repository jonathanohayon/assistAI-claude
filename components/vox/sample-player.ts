// « Écouter » in « Voix et style »: ONE sample plays at a time; a second click
// on the playing voice stops it; a click on another voice stops the first.
// Pure over an injected audio maker so the suite drives it; client-safe.

/** The part of HTMLAudioElement the player uses. */
export type AudioLike = { play: () => Promise<void>; pause: () => void; onended: ((ev: Event) => unknown) | null };

export type SamplePlayer = {
  /** Plays `url` for `key`, or stops it when `key` is the one playing. */
  toggle: (key: string, url: string) => void;
  stop: () => void;
};

/** The block's player for its lifetime: stops on pagehide (the page is left) and on dispose (unmount). */
export type ListenSession = SamplePlayer & { dispose: () => void };

export function createListenSession(
  win: Pick<Window, "addEventListener" | "removeEventListener">,
  make: (url: string) => AudioLike,
  onChange: (playing: string | null) => void,
): ListenSession {
  const player = createSamplePlayer(make, onChange);
  const onHide = () => player.stop();
  win.addEventListener("pagehide", onHide);
  return {
    ...player,
    dispose: () => {
      win.removeEventListener("pagehide", onHide);
      player.stop();
    },
  };
}

export function createSamplePlayer(make: (url: string) => AudioLike, onChange: (playing: string | null) => void): SamplePlayer {
  let current: { key: string; audio: AudioLike } | null = null;
  const end = (audio: AudioLike) => {
    if (current?.audio !== audio) return;
    current = null;
    onChange(null);
  };
  const stop = () => {
    if (!current) return;
    current.audio.pause();
    end(current.audio);
  };
  return {
    stop,
    toggle: (key, url) => {
      const was = current?.key ?? null;
      stop();
      if (was === key) return;
      const audio = make(url);
      current = { key, audio };
      audio.onended = () => end(audio);
      onChange(key);
      audio.play().catch(() => end(audio));
    },
  };
}
