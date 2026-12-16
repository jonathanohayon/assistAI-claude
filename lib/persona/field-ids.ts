// The NEUTRAL field ids a refused persona save may name to an owner
// (client-safe: pure, no import; same shape as lib/voice/field-ids.ts).
// The server sends them as « persona.<id> » (the prefix the screens expect),
// or the bare « persona » when the refusal is about the whole object (an
// unknown top-level key, a body that is not an object). Ids = the contract's
// real paths (lib/persona/contract.ts personaSchema) with array indexes
// collapsed; anything unlisted never reaches a tenant (personaFieldIdOf → null).

/** The wire prefix of a persona field id. */
export const PERSONA_FIELD_WIRE_PREFIX = "persona.";

/** The wire id of a refusal about the persona object itself. */
export const PERSONA_ROOT_WIRE_ID = "persona";

export const PERSONA_FIELD_IDS = [
  "version",
  "name",
  "primaryLanguage",
  "greeting",
  "greeting.mode",
  "greeting.text",
  "languages",
  "aiDisclosure",
  "aiDisclosure.enabled",
  "aiDisclosure.text",
] as const;
export type PersonaFieldId = (typeof PERSONA_FIELD_IDS)[number];

/**
 * « persona.greeting.mode: Invalid option … » → "greeting.mode".
 * Strips a leading « persona. », keeps the part before « : », collapses array
 * indexes (languages.2 → languages); the longest listed prefix wins. Accepts
 * the wire form « persona.<id> » and a bare path. Unlisted (or the bare
 * object) → null.
 */
export function personaFieldIdOf(path: string): PersonaFieldId | null {
  if (typeof path !== "string") return null;
  const head = path.split(":")[0].trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/.test(head)) return null;
  const segs = head.split(".").filter((s) => !/^\d+$/.test(s));
  if (segs[0] === "persona") segs.shift();
  for (let n = segs.length; n > 0; n--) {
    const id = segs.slice(0, n).join(".");
    if ((PERSONA_FIELD_IDS as readonly string[]).includes(id)) return id as PersonaFieldId;
  }
  return null;
}
