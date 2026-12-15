/**
 * The « Écouter » sample player: at most ONE live Audio, and a click counts
 * from the moment it happens, not from when play() resolves.
 *
 *  - toggle(sample) while that sample is pending or playing → stop;
 *  - a new play first pauses and releases the previous Audio (handlers off,
 *    src cleared), so no earlier voice can keep playing out of reach;
 *  - a play() resolution for an Audio that is no longer the live one is
 *    ignored (that Audio is paused again); a refused play() → idle.
 *
 * Self-contained (no imports): scripts/tests/voice-sample-player.test.ts
 * loads mutated copies of this file.
 */

/** The slice of HTMLAudioElement the player uses (fakes in the unit test). */
export type SampleAudio = {
  src: string;
  play(): Promise<void>;
  pause(): void;
  onended: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event | string) => unknown) | null;
};

export type SamplePlayer<A extends SampleAudio> = {
  /** A click on the toggle: stops the given sample if it is pending or playing, plays it otherwise. */
  toggle(sample: string, make: () => A): void;
  /** Stops and releases the live Audio, if any. */
  stop(): void;
  /** The live Audio (pending or playing), if any. */
  current(): A | null;
};

export function createSamplePlayer<A extends SampleAudio>(opts: {
  /** The sample considered playing (from the click), or null. */
  onChange(sample: string | null): void;
  /** The Audio failed to load (e.g. a 404): the sample is gone. */
  onMissing?(sample: string): void;
}): SamplePlayer<A> {
  let live: { audio: A; sample: string } | null = null;
  // What the button shows (and what a click is judged against).
  let shown: string | null = null;
  const report = (sample: string | null) => {
    shown = sample;
    opts.onChange(sample);
  };

  const release = (a: SampleAudio) => {
    // Handlers off first: clearing src can fire an error event.
    a.onended = null;
    a.onerror = null;
    a.pause();
    a.src = "";
  };

  const stop = () => {
    if (!live) return;
    const { audio } = live;
    live = null;
    release(audio);
    report(null);
  };

  const toggle = (sample: string, make: () => A) => {
    if (shown !== null && shown === sample) {
      stop();
      return;
    }
    if (live) {
      release(live.audio);
      live = null;
    }
    const made = make();
    const a: SampleAudio = made; // handlers are written through the base slice
    const mine = () => live !== null && live.audio === made;
    a.onended = () => {
      if (!mine()) return;
      live = null;
      report(null);
    };
    a.onerror = () => {
      if (!mine()) return;
      live = null;
      report(null);
      opts.onMissing?.(sample);
    };
    live = { audio: made, sample };
    report(sample); // pending counts as playing
    void a.play().then(
      () => {
        if (!mine()) a.pause(); // superseded or stopped while pending
      },
      () => {
        if (!mine()) return;
        live = null;
        release(a);
        report(null);
      },
    );
  };

  return { toggle, stop, current: () => live?.audio ?? null };
}
