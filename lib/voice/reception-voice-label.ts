// The reception dashboard's side of the voice label (lib/voice/voice-label.ts):
// a STORED voice (the legacy columns hold an OpenAI voice) mapped to our
// catalogue id, and the one summary the « Voix » tile AND the status card
// show. Tenant code only (it reads the OpenAI table, lib/voice/public.ts):
// never imported by a vox or public page.
import { openaiCatalogueId, VOICE_GENDER, type VoiceGender } from "./public";
import { voiceLabel } from "./voice-label";

type T = (key: string, values?: Record<string, string | number>) => string;

/** Our catalogue id for a stored voice: a catalogue id as is, an OpenAI voice mapped; else null. */
export function voiceCatalogueId(id: string): string | null {
  if (/^voice-\d+$/.test(id)) return id;
  return openaiCatalogueId(id);
}

/** « Liat · féminine » for a stored voice or one of our ids; the gender defaults to the OpenAI table (none for our ids). */
export function storedVoiceLabel(t: T, id: string, gender: VoiceGender | undefined, rtl: boolean): string {
  return voiceLabel(t, voiceCatalogueId(id), gender ?? VOICE_GENDER[id] ?? "other", rtl);
}

type ChoiceLike = { current: string | null; options: readonly { id: string; gender: VoiceGender }[] };

/**
 * The receptionist's voice as the dashboard names it, in ONE place: the
 * « Voix » tile's summary AND the reception status card (hero) both show
 * this, so they cannot disagree. With the server's choice: the option on
 * screen (an unsaved pick of ours, else what the calls use now); without
 * one: the stored voice.
 */
export function receptionVoiceSummary(t: T, rtl: boolean, choice: ChoiceLike | null | undefined, voiceId: string): string {
  if (choice) {
    const id = choice.options.some((o) => o.id === voiceId) ? voiceId : choice.current;
    const chosen = choice.options.find((o) => o.id === id);
    if (chosen) return voiceLabel(t, chosen.id, chosen.gender, rtl);
  }
  return storedVoiceLabel(t, voiceId, undefined, rtl);
}
