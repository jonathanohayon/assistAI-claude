// A refused voice save's `fields` → the NEUTRAL ids the voice module takes as data (VoiceModuleProps.fieldErrors),
// for both sites' adapters (VP Q2 item 1). Each wire field goes through lib/voice/field-ids.ts fieldIdOf (Vlad's
// one map; « voice.<id> », the part before « : », indexes collapsed). An unlisted one becomes UNKNOWN_FIELD: the
// module never places it, so the site's generic sentence shows (a mixed list → both). Duplicates dropped.
import { fieldIdOf } from "@/lib/voice/field-ids";

export const UNKNOWN_FIELD = "unknown";

export function neutralFieldIds(fields: unknown): string[] {
  const list = Array.isArray(fields) ? fields : [];
  return [...new Set(list.map((f) => (typeof f === "string" ? (fieldIdOf(f) ?? UNKNOWN_FIELD) : UNKNOWN_FIELD)))];
}
