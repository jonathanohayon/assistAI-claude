// The reception dashboard's side of the voice label (lib/voice/voice-label.ts):
// a STORED voice (the legacy columns hold a legacy voice name) mapped to our
// catalogue id, and the one summary the « Voix » tile AND the status card
// show. Tenant code only (it reads the legacy voice table, lib/voice/public.ts):
// never imported by a vox or public page.
import { VOICE_GENDER, VOICE_IDS, VOICE_SLUG_GENDER, type VoiceGender } from "./public";
import { catalogueIdOfSlug, voiceLabel, voiceSlug } from "./voice-label";

type T = (key: string, values?: Record<string, string | number>) => string;

/**
 * Our catalogue id of a LEGACY stored voice (what the legacy columns hold):
 * voice-101 + its place in VOICE_IDS, which IS the catalogue's first block
 * (lib/voice/catalogue.ts builds it from VOICE_IDS; scripts/tests/voice-choice.test.ts
 * checks they agree). null for anything else. Moved out of lib/voice/public.ts,
 * which must stay supplier-free (scripts/tests/voice-samples.test.ts).
 */
export function legacyVoiceCatalogueId(name: string): string | null {
  const i = VOICE_IDS.indexOf(name);
  return i < 0 ? null : `voice-${101 + i}`;
}

/** Our catalogue id for a voice: a catalogue id as is, a slug (what a browser holds, #666) or a legacy voice mapped; else null. */
export function voiceCatalogueId(id: string): string | null {
  if (/^voice-\d+$/.test(id)) return id;
  return catalogueIdOfSlug(id) ?? legacyVoiceCatalogueId(id);
}

/** « Liat · féminine » for a voice (a slug, a stored voice or one of our ids); the gender defaults to the first block's table (none for the other engines' ids). */
export function storedVoiceLabel(t: T, id: string, gender: VoiceGender | undefined, rtl: boolean): string {
  return voiceLabel(t, voiceCatalogueId(id), gender ?? VOICE_SLUG_GENDER[id] ?? VOICE_GENDER[id] ?? "other", rtl);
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
