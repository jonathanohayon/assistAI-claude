// The reception dashboard's side of the voice label (lib/voice/voice-label.ts):
// a voice as the browser holds it (its slug, or one of our ids) named, and the
// one summary the « Voix » tile AND the status card show. Client-safe: no
// supplier voice name (the stored names are mapped server-side, #666).
import { VOICE_SLUG_GENDER, type VoiceGender } from "./public";
import { catalogueIdOfSlug, voiceLabel, voiceSlug } from "./voice-label";

type T = (key: string, values?: Record<string, string | number>) => string;

/**
 * Our catalogue id for a voice as a browser holds it: one of our ids as is, or
 * a slug (#666); else null. A stored supplier name is mapped on the SERVER
 * (lib/voice/stored-voice-names.ts, lib/voice/voice-slugs.ts): never here.
 */
export function voiceCatalogueId(id: string): string | null {
  if (/^voice-\d+$/.test(id)) return id;
  return catalogueIdOfSlug(id);
}

/** « Liat · féminine » for a voice (a slug, a stored voice or one of our ids); the gender defaults to the first block's table (none for the other engines' ids). */
export function storedVoiceLabel(t: T, id: string, gender: VoiceGender | undefined, rtl: boolean): string {
  return voiceLabel(t, voiceCatalogueId(id), gender ?? VOICE_SLUG_GENDER[id] ?? "other", rtl);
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
    // voiceId: the voice on screen (a slug; an id or a stored name from an older caller).
    const id = choice.options.find((o) => o.id === voiceId || voiceSlug(o.id) === voiceId)?.id ?? choice.current;
    const chosen = choice.options.find((o) => o.id === id);
    if (chosen) return voiceLabel(t, chosen.id, chosen.gender, rtl);
  }
  return storedVoiceLabel(t, voiceId, undefined, rtl);
}
