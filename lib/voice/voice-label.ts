// THE one way a voice is named to a customer, on every site (VP 14/12): its
// NAME from lib/voice/display-names.ts (the ONE map), never a number. Each
// site keeps its own wording around the name (reception « Liat · féminine »,
// namespace Voices; vox « Liat, voix féminine », components/vox/voice-label.ts),
// but both read the name here. Keyed by OUR catalogue id (voice-1xx/2xx/3xx);
// a stored legacy voice is mapped first (lib/voice/reception-voice-label.ts).
// Client-safe and SUPPLIER-FREE: it imports the name map only, so the vox
// and public bundles never carry a supplier voice name through it
// (scripts/tests/reception-voice-names.test.ts checks the import).
//
// Hebrew (VP 14/12): the names stay in Latin letters, the gender word is
// Hebrew. On a right-to-left page the name is ISOLATED (U+2066 LEFT-TO-RIGHT
// ISOLATE … U+2069 POP DIRECTIONAL ISOLATE, the plain-text form of
// <bdi dir="ltr">), so it reads first and the « · » never jumps sides.
import { VOICE_DISPLAY_NAMES, voiceDisplayName } from "./display-names";

/** U+2066 LEFT-TO-RIGHT ISOLATE / U+2069 POP DIRECTIONAL ISOLATE. */
export const LRI = "⁦";
export const PDI = "⁩";

/** The default voice, as our catalogue id (lib/voice/public.ts DEFAULT_VOICE_ID's; a unit checks they agree). */
export const DEFAULT_VOICE_CATALOGUE_ID = "voice-101";

/**
 * The ORDER the pickers list the first block (voice-1xx) in: today's order, kept when the
 * « Voix N » numbers went (VP 14/12). An ORDERING ONLY, by our ids: never
 * turned into a figure shown to anyone (the scan in
 * scripts/tests/reception-voice-names.test.ts: a label built from a place in
 * it is RED). Read it through voiceDisplayRank.
 */
export const VOICE_DISPLAY_ORDER = [
  "voice-101", "voice-102", "voice-112", "voice-104", "voice-107", "voice-111", "voice-103",
  "voice-105", "voice-106", "voice-108", "voice-113", "voice-109", "voice-110",
] as const;

/**
 * A SORT KEY (ascending), never shown: the first block (voice-1xx) by VOICE_DISPLAY_ORDER,
 * the other engines by their id (their catalogue order), each engine's block
 * apart; anything else sorts last.
 */
export function voiceDisplayRank(id: string): number {
  const m = /^voice-(\d)\d\d$/.exec(id);
  if (!m) return Number.MAX_SAFE_INTEGER;
  if (m[1] !== "1") return Number(id.slice("voice-".length)) + 1000;
  const i = (VOICE_DISPLAY_ORDER as readonly string[]).indexOf(id);
  return i < 0 ? Number.MAX_SAFE_INTEGER : 1000 + i;
}

/** The display name of one of our catalogue ids (« Liat »), or null. */
export function voiceName(catalogueId: string): string | null {
  return voiceDisplayName(catalogueId);
}

/**
 * A picker's stable VALUE for a voice (the radio's value, data-voice,
 * data-listen, data-id): its name's slug, « liat » (lower-case ASCII). Stable
 * (a name is never reused), unique (no two names alike), and it carries no
 * engine: never our id (its block says the engine) nor a supplier voice name,
 * nor a row's place. An id without a name: "unnamed" (none today). The save
 * still uses the in-memory id.
 */
export const UNNAMED_SLUG = "unnamed";
export function voiceSlug(catalogueId: string | null): string {
  const name = catalogueId ? voiceName(catalogueId) : null;
  if (!name) return UNNAMED_SLUG;
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]/g, "");
}

/** Our catalogue id of a slug (the inverse of voiceSlug over the name map), or null. Client-safe: names only. */
export function catalogueIdOfSlug(slug: string): string | null {
  for (const id of Object.keys(VOICE_DISPLAY_NAMES)) if (voiceSlug(id) === slug) return id;
  return null;
}

/** The name as it sits in a sentence: isolated left-to-right on a right-to-left page. */
export function isolatedName(name: string, rtl: boolean): string {
  return rtl ? `${LRI}${name}${PDI}` : name;
}

type T = (key: string, values?: Record<string, string | number>) => string;

/**
 * The reception label (namespace Voices) of one of our ids: « Liat · féminine »
 * (gender "other": the name alone); an id without a name: « Voix personnalisée ».
 */
export function voiceLabel(t: T, catalogueId: string | null, gender: "f" | "m" | "other", rtl: boolean): string {
  const name = catalogueId ? voiceName(catalogueId) : null;
  if (!name) return t("custom");
  return t("display", { name: isolatedName(name, rtl), gender });
}
