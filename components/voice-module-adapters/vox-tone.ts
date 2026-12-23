// Vox's tone (« Ton », in « Plus de réglages »): everything about how the server names it is in THIS file.
//   READ   the browser view: `tones`, once at its top (the tones offered, on every engine), and `profile.tone` (the
//          stored one). No `tones` = the server keeps the tone closed: nothing shows, nothing is sent, and the page
//          is what it was.
//   WRITE  a tone chosen by hand, « Par défaut » included, goes with both scales emptied, in the same save. A save
//          that is not about the tone never mentions it, nor the scales.
//   SOUND  the speed is never touched. An agent with an older warmth / expressiveness setting reads « Réglage
//          personnalisé » and keeps its sound until its owner chooses a tone.
import { TONE_ORDER } from "@/components/voice-module/tone-messages";
import type { ToneId, ToneValue } from "@/components/voice-module/types";

/** Our id → the server's. Never "warm" there: stored, that word means « Par défaut » (an empty text). */
const WIRE: Record<ToneId, string> = {
  default: "default",
  warm: "welcoming",
  professional: "professional",
  dynamic: "dynamic",
  calm: "calm",
};

/** The live test plays the tone on screen before it is saved. false = the test card says to save first. */
export const TONE_IN_TEST = false;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The tones the view offers, in the page's order; null = the server keeps the tone closed. */
export function offeredTones(view: unknown): ToneId[] | null {
  if (!isObj(view) || !Array.isArray(view.tones)) return null;
  const names = new Set<unknown>(view.tones);
  return TONE_ORDER.filter((id) => names.has(WIRE[id]));
}

/** The stored tone as the page says it. An unknown name reads « Par défaut ». */
export function storedTone(profile: unknown): ToneValue {
  if (!isObj(profile)) return "default";
  const id = TONE_ORDER.find((t) => WIRE[t] === profile.tone);
  if (id && id !== "default") return id;
  const style = isObj(profile.style) ? profile.style : {};
  const moved = (k: string) => typeof style[k] === "number" && style[k] !== 2;
  return moved("warmth") || moved("emotion") ? "custom" : "default";
}

/** What a save carries for a tone chosen by hand. */
export const tonePatch = (tone: ToneId) => ({ tone: WIRE[tone], style: { warmth: null, emotion: null } });
