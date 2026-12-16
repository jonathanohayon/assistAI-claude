// ONE owner-facing refusal builder for every voice save (vox PATCH + /save,
// reception PUTs, connector / outbound-agent writes, the draft test).
// CLIENT-SAFE: no server import, so the screens' sentence map can import the
// id list (REFUSAL_FIELD_IDS) and a test can pin the two against each other.
//
// Audience:
//   "tenant" → neutralised: `error` is a LISTED neutral code; `fields` are
//              ALLOW-LISTED neutral ids (never a schema path that names a
//              supplier, never validator text); anything not on the list is DROPPED.
//   "admin"  → full detail as before (an admin may see supplier names): `fields`
//              is returned exactly as given.

import { fieldIdOf, PROFILE_WIRE_ID, VOICE_FIELD_IDS, VOICE_FIELD_WIRE_PREFIX } from "@/lib/voice/field-ids";

export type Audience = "tenant" | "admin";

/** The refusal codes an owner-facing voice save may answer (anything else becomes invalid_voice_config). */
export const REFUSAL_CODES = ["invalid_voice_config", "admin_only", "not_testable", "invalid_profile", "invalid_body", "voice_config_conflict"] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];

/** What a tenant refusal's `fields` may carry: « voice.<id> » for each VOICE_FIELD_IDS, and "profile". */
export const REFUSAL_FIELD_IDS: readonly string[] = [...VOICE_FIELD_IDS.map((i) => VOICE_FIELD_WIRE_PREFIX + i), PROFILE_WIRE_ID];

/** « voice.advanced.openaiTurnMode: text » → "voice.advanced.turnMode"; unlisted → null. */
export function neutralFieldId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.split(":")[0].trim() === PROFILE_WIRE_ID) return PROFILE_WIRE_ID;
  const id = fieldIdOf(raw);
  return id ? VOICE_FIELD_WIRE_PREFIX + id : null;
}

/** Tenant: allow-listed neutral ids, deduped, the rest dropped. Admin: as given. */
export function refusalFields(fields: unknown, audience: Audience): string[] {
  if (audience === "admin") return Array.isArray(fields) ? (fields as string[]) : [];
  if (!Array.isArray(fields)) return [];
  return [...new Set(fields.map(neutralFieldId).filter((f): f is string => f !== null))];
}

/** The refusal body for an audience: a listed code (tenant) + neutral ids (tenant) / the full detail (admin). */
export function ownerRefusal(error: unknown, fields: unknown, audience: Audience): { error: string; fields: string[] } {
  if (audience === "admin") return { error: String(error), fields: refusalFields(fields, "admin") };
  const code = (REFUSAL_CODES as readonly unknown[]).includes(error) ? (error as RefusalCode) : "invalid_voice_config";
  return { error: code, fields: refusalFields(fields, "tenant") };
}
