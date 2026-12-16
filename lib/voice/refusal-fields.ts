// The RAW schema paths of a validator message (« voice.x: text » → "voice.x").
// Internal only: an owner-facing body goes through lib/api/refusal.ts, which
// neutralises them (a path itself can name a supplier).

const FIELD_PATH = /^(voice|profile)(\.[A-Za-z][A-Za-z0-9_]*)*$/;

/** « voice.voiceId: not supported by this model » → "voice.voiceId"; anything not a path → dropped. */
export function draftFieldPaths(fields: unknown): string[] {
  if (!Array.isArray(fields)) return [];
  const paths = fields
    .filter((f): f is string => typeof f === "string")
    .map((f) => f.split(":")[0].trim())
    .filter((f) => FIELD_PATH.test(f));
  return [...new Set(paths)];
}

/** One refusal message (« voice.x: text ») → its raw paths ([] when unknown). */
export const refusalPaths = (message: unknown): string[] => draftFieldPaths([message]);
