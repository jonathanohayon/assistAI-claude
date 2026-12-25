// The set-up's « Écouter » buttons: one voice at a time. A press stops the sample still playing, whichever button started
// it. (The agent page's voice cards have their own player: components/voice-module/sample-player.ts.)
type Sound = Pick<HTMLAudioElement, "play" | "pause">;

let playing: Sound | null = null;

export function listenOne(url: string, make: (url: string) => Sound = (u) => new Audio(u)): void {
  playing?.pause();
  const mine = make(url);
  playing = mine;
  // Refused, or stopped by the next press before it began: silence, as before.
  void mine.play().catch(() => undefined);
}
