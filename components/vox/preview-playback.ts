// The « Écouter » preview's playback, CLIENT-SAFE: numbers only (no engine,
// no supplier name). The server computes the rate (lib/voice/preview-rate.ts
// previewPlaybackRate, server-only); both previews (the reception voice brick
// and the vox « Voix et style » block) play through these two functions.

/** A served rate the audio element may take: a finite number > 0, else 1. */
export function playableRate(rate: unknown): number {
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? rate : 1;
}

/** The tempo change keeps the voice's pitch (explicit: never a chipmunk / slowed-down voice). */
export function applyPreviewRate(a: HTMLAudioElement, rate: number): void {
  a.preservesPitch = true;
  (a as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
  // The default too: a media load resets playbackRate to defaultPlaybackRate.
  a.defaultPlaybackRate = rate;
  a.playbackRate = rate;
}
