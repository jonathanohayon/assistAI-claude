// Voice SLUGS on the wire (issue #666): a browser names a voice by its name
// slug (« liat », lib/voice/voice-label.ts voiceSlug), never by our catalogue
// id (voice-1xx/2xx/3xx: its block says the engine) nor by a supplier voice
// name. SERVER-ONLY: the mapping reads the catalogue (supplier names); a
// page or a client module never imports it.
//
//   - outward: slugForVoice(stored) — a stored voice (our catalogue id, or a
//     supplier voice name a legacy column / an engine voice holds) → its slug;
//   - inward:  voiceIdFromWire(wire, stored?) — what a save / a test / a sample
//     URL received → what the server code took before #666: a known slug →
//     its catalogue id; with `stored` (the receptionist's save, whose picker
//     sent the stored voice back unchanged), the STORED value itself when the
//     slug names it (the stored bytes keep their form); anything else is
//     returned unchanged, so the server's own checks refuse an unknown value
//     exactly as they refused an unknown id (400). The outbound agents' save
//     maps a slug to the OpenAI name their list sent (outboundVoiceFromWire).
//
// COMPATIBILITY (one release, issue #666): a wire value that is not a slug
// (an old open tab sending our id or a stored voice name) is still taken as
// before. Remove that path (and say so in #666) once the release is out.
import { catalogueIdFor, catalogueVoice } from "./catalogue";
import { legacyVoiceCatalogueId } from "./stored-voice-names";
import { catalogueIdOfSlug, UNNAMED_SLUG, voiceDisplayRank, voiceName, voiceSlug } from "./voice-label";

/** Our catalogue id of a slug, or null (not a slug of ours). */
export function catalogueIdForSlug(slug: unknown): string | null {
  return typeof slug === "string" ? catalogueIdOfSlug(slug) : null;
}

/** Our catalogue id of a STORED voice: a catalogue id, or a supplier voice name of any engine; else null. */
export function catalogueIdOfStored(stored: string | null | undefined): string | null {
  if (!stored) return null;
  if (catalogueVoice(stored)) return stored;
  return legacyVoiceCatalogueId(stored) ?? catalogueIdFor("gemini", stored) ?? catalogueIdFor("xai", stored);
}

/** The slug a browser gets for a stored voice (or one of our ids); UNNAMED_SLUG for a voice we cannot name; null for none. */
export function slugForVoice(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const id = catalogueIdOfStored(stored);
  return id ? voiceSlug(id) : UNNAMED_SLUG;
}

/** A voice option's browser fields: its slug and its name (« Liat »; "" when it has none). */
export function slugOption(id: string): { slug: string; label: string } {
  return { slug: voiceSlug(id), label: voiceName(id) ?? "" };
}

/** Sorts catalogue-id-keyed options in the pickers' order (the browser lists them as received: it has no id to sort by). */
export function byDisplayOrder<T extends { id: string }>(options: readonly T[]): T[] {
  return [...options].sort((a, b) => voiceDisplayRank(a.id) - voiceDisplayRank(b.id));
}

/**
 * What the server takes for a voice the browser sent: see the header.
 * `stored` = the voice stored now (when the save writes over one): a slug
 * naming it (or UNNAMED_SLUG for a stored voice we cannot name) gives it back
 * as stored, so an unchanged voice is written as it was.
 */
export function voiceIdFromWire(wire: string, stored?: string | null): string {
  if (wire === UNNAMED_SLUG && stored && !catalogueIdOfStored(stored)) return stored;
  const id = catalogueIdForSlug(wire);
  if (!id) return wire;
  if (stored && catalogueIdOfStored(stored) === id) return stored;
  return id;
}

/** A body's profile / voiceConfig with its voiceId read through voiceIdFromWire (other keys untouched; a non-string voiceId left as is). */
export function withWireVoiceId<T>(value: T, stored?: string | null): T {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const v = (value as Record<string, unknown>).voiceId;
  if (typeof v !== "string") return value;
  return { ...(value as Record<string, unknown>), voiceId: voiceIdFromWire(v, stored) } as T;
}

/** The sample store's key of a slug's voice (OpenAI recordings by the voice name, the other engines by our id), or null. */
export function sampleStoreKeyForSlug(slug: string): string | null {
  const id = catalogueIdForSlug(slug);
  const v = id ? catalogueVoice(id) : null;
  if (!v) return null;
  return v.engine === "openai" ? v.name : v.id;
}

/** The slug of a sample store key (an OpenAI voice name or our id), or null. */
export function slugForSampleKey(key: string): string | null {
  const id = catalogueIdOfStored(key);
  return id ? voiceSlug(id) : null;
}

/**
 * The OUTBOUND agents' stored form (the legacy `voice` column: an OpenAI voice
 * name) of what the browser sent: a slug of the first block → that name; the
 * stored name itself (an old tab, one release) → unchanged; anything else →
 * null (the routes answer 400 invalid_voice_config).
 */
export function outboundVoiceFromWire(wire: string): string | null {
  const id = catalogueIdForSlug(wire);
  const v = id ? catalogueVoice(id) : null;
  if (v) return v.engine === "openai" ? v.name : null;
  return legacyVoiceCatalogueId(wire) ? wire : null;
}

/** A served voice (the brick's ClientVoice) as a browser gets it: voiceId as its slug. Other keys untouched. */
export function browserVoice<T>(served: T): T {
  if (!served || typeof served !== "object") return served;
  const v = (served as Record<string, unknown>).voiceId;
  return typeof v === "string" ? ({ ...(served as Record<string, unknown>), voiceId: slugForVoice(v) ?? v } as T) : served;
}

/** An outbound agent as a browser gets it: the legacy `voice` column and voiceConfig.voiceId as slugs. */
export function browserOutboundAgent<T extends { voice?: unknown; voiceConfig?: unknown }>(agent: T): T {
  const voice = typeof agent.voice === "string" ? (slugForVoice(agent.voice) ?? agent.voice) : agent.voice;
  return { ...agent, voice, ...("voiceConfig" in agent ? { voiceConfig: browserVoice(agent.voiceConfig) } : {}) };
}

/** A failed sample as the admin's browser gets it: the voice by slug + OUR name (null = no catalogue voice), never the store key. */
export type BrowserSampleFailure = { voiceId: string; label: string | null; style: string; language: string; error: string };

/**
 * The generate route's failures for the browser (VP, #666): each stored key (an
 * OpenAI voice name, or our id) → its slug and OUR name (« Noam »); a key that
 * maps to no catalogue voice → UNNAMED_SLUG and label null (the screen then
 * reads « Voix personnalisée »). Built HERE, on the server: the client never
 * holds a store key nor the map.
 */
export function failuresForBrowser(failed: ReadonlyArray<{ voiceId: string; style: string; language: string; error: string }>): BrowserSampleFailure[] {
  return failed.map((f) => {
    const id = catalogueIdOfStored(f.voiceId);
    return { voiceId: id ? voiceSlug(id) : UNNAMED_SLUG, label: id ? voiceName(id) : null, style: f.style, language: f.language, error: f.error };
  });
}
