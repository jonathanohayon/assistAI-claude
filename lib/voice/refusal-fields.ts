// A refused voice save names the failing field as a schema PATH only
// (e.g. "voice.style.speed"), never the message text: a zod / package message
// can list engine or model names, and these bodies reach the owner's browser.
// Pure, no I/O. One helper for every voice refusal body (vox PATCH, /save,
// reception PUTs, the draft test).

/** A field path: our schema keys only (e.g. "voice.voiceId", "profile"). */
const FIELD_PATH = /^(voice|profile)(\.[A-Za-z][A-Za-z0-9_]*)*$/;

/** « voice.voiceId: not supported by this model » → "voice.voiceId"; anything not a path → dropped. */
export function draftFieldPaths(fields: unknown): string[] {
  if (!Array.isArray(fields)) return [];
  const paths = fields
    .filter((f): f is string => typeof f === "string")
    .map((f) => f.split(":")[0].trim())
    .filter((f) => FIELD_PATH.test(f));
  // The module names the tenant key `model`; the schema path is advanced.model.
  return [...new Set(paths.map((f) => (f === "voice.model" ? "voice.advanced.model" : f)))];
}

/** One refusal message (« voice.x: text ») → its paths ([] when unknown). */
export const refusalPaths = (message: unknown): string[] => draftFieldPaths([message]);
