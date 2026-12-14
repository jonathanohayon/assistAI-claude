// THE one way a voice is named to a customer, on every site (VP 14/12): its
// NAME from lib/voice/display-names.ts (the ONE map), never a number. Each
// site keeps its own wording around the name (reception « Liat · féminine »,
// namespace Voices; vox « Liat, voix féminine », components/vox/voice-label.ts),
// but both read the name here.
// Client-safe: no server import, no supplier word in any string.
//
// Hebrew (VP 14/12): the names stay in Latin letters, the gender word is
// Hebrew. On a right-to-left page the name is ISOLATED (U+2066 LEFT-TO-RIGHT
// ISOLATE … U+2069 POP DIRECTIONAL ISOLATE, the plain-text form of
// <bdi dir="ltr">), so it reads first and the « · » never jumps sides.
import { voiceDisplayName } from "./display-names";
import { openaiCatalogueId, VOICE_GENDER, type VoiceGender } from "./public";

/** U+2066 LEFT-TO-RIGHT ISOLATE / U+2069 POP DIRECTIONAL ISOLATE. */
export const LRI = "\u2066";
export const PDI = "\u2069";

/** Our catalogue id for a stored voice: a catalogue id as is, an OpenAI voice (legacy columns) mapped; else null. */
export function voiceCatalogueId(id: string): string | null {
  if (/^voice-\d+$/.test(id)) return id;
  return openaiCatalogueId(id);
}

/** The voice's display name (« Liat »), or null for an id we cannot name. */
export function voiceName(id: string): string | null {
  const c = voiceCatalogueId(id);
  return c ? voiceDisplayName(c) : null;
}

/** The name as it sits in a sentence: isolated left-to-right on a right-to-left page. */
export function isolatedName(name: string, rtl: boolean): string {
  return rtl ? `${LRI}${name}${PDI}` : name;
}

type T = (key: string, values?: Record<string, string | number>) => string;

/**
 * The reception label (namespace Voices): « Liat · féminine » (gender "other":
 * the name alone); an id without a name: « Voix personnalisée ».
 */
export function voiceLabel(t: T, id: string, gender: VoiceGender | "other", rtl: boolean): string {
  const name = voiceName(id);
  if (!name) return t("custom");
  return t("display", { name: isolatedName(name, rtl), gender });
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
  return voiceLabel(t, voiceId, VOICE_GENDER[voiceId] ?? "other", rtl);
}
