// ONE owner-facing refusal builder for every voice save (vox PATCH + /save,
// reception PUTs, connector / outbound-agent writes, the draft test), and for
// the persona and company-sheet saves (`fields` only: their codes are fixed
// literals; idOf = personaWireId / sheetWireId).
// CLIENT-SAFE: no server import, so the screens' sentence map can import the
// id list (REFUSAL_FIELD_IDS) and a test can pin the two against each other.
//
// Audience:
//   "tenant" → neutralised: `error` is a LISTED neutral code; `fields` are
//              ALLOW-LISTED neutral ids (never a schema path that names a
//              supplier, never validator text); anything not on the list is DROPPED.
//   "admin"  → full detail as before (an admin may see supplier names): `fields`
//              is returned exactly as given.

import { COMPANY_SHEET_FIELD_IDS, COMPANY_SHEET_FIELD_WIRE_PREFIX, COMPANY_SHEET_ROOT_WIRE_ID, sheetFieldIdOf } from "@/lib/knowledge/field-ids";
import { PERSONA_FIELD_IDS, PERSONA_FIELD_WIRE_PREFIX, PERSONA_ROOT_WIRE_ID, personaFieldIdOf } from "@/lib/persona/field-ids";
import { PROFILE_WIRE_ID, VOICE_FIELD_IDS, VOICE_FIELD_WIRE_PREFIX } from "@/lib/voice/field-ids";
import { internalFieldIdOf } from "@/lib/voice/field-ids-internal";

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
  const id = internalFieldIdOf(raw);
  return id ? VOICE_FIELD_WIRE_PREFIX + id : null;
}

/** A raw `fields` entry → its neutral wire id, or null (dropped). */
export type WireIdOf = (raw: unknown) => string | null;

/** What a tenant persona refusal's `fields` may carry: « persona.<id> » for each PERSONA_FIELD_IDS, and "persona". */
export const PERSONA_REFUSAL_FIELD_IDS: readonly string[] = [PERSONA_ROOT_WIRE_ID, ...PERSONA_FIELD_IDS.map((i) => PERSONA_FIELD_WIRE_PREFIX + i)];

/** What a tenant company-sheet refusal's `fields` may carry: « companySheet.<id> » for each COMPANY_SHEET_FIELD_IDS, and "companySheet". */
export const COMPANY_SHEET_REFUSAL_FIELD_IDS: readonly string[] = [COMPANY_SHEET_ROOT_WIRE_ID, ...COMPANY_SHEET_FIELD_IDS.map((i) => COMPANY_SHEET_FIELD_WIRE_PREFIX + i)];

/** « persona.: Unrecognized key … » / « persona: invalid » → the root id; « persona.greeting.mode: … » → "persona.greeting.mode"; unlisted → null. */
export function personaWireId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const head = raw.split(":")[0].trim();
  if (head === PERSONA_ROOT_WIRE_ID || head === PERSONA_FIELD_WIRE_PREFIX) return PERSONA_ROOT_WIRE_ID;
  const id = personaFieldIdOf(raw);
  return id ? PERSONA_FIELD_WIRE_PREFIX + id : null;
}

/** « companySheet.services.3.locationIds: unknown location "x" » → "companySheet.services.locationIds"; the sheet itself → the root id; unlisted → null. */
export function sheetWireId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const head = raw.split(":")[0].trim();
  if (head === COMPANY_SHEET_ROOT_WIRE_ID || head === COMPANY_SHEET_FIELD_WIRE_PREFIX) return COMPANY_SHEET_ROOT_WIRE_ID;
  const id = sheetFieldIdOf(raw);
  return id ? COMPANY_SHEET_FIELD_WIRE_PREFIX + id : null;
}

/** Tenant: allow-listed neutral ids (voice by default; idOf for persona / sheet), deduped, the rest dropped. Admin: as given. */
export function refusalFields(fields: unknown, audience: Audience, idOf: WireIdOf = neutralFieldId): string[] {
  if (audience === "admin") return Array.isArray(fields) ? (fields as string[]) : [];
  if (!Array.isArray(fields)) return [];
  return [...new Set(fields.map((f) => idOf(f)).filter((f): f is string => f !== null))];
}

/** The refusal body for an audience: a listed code (tenant) + neutral ids (tenant) / the full detail (admin). */
export function ownerRefusal(error: unknown, fields: unknown, audience: Audience): { error: string; fields: string[] } {
  if (audience === "admin") return { error: String(error), fields: refusalFields(fields, "admin") };
  const code = (REFUSAL_CODES as readonly unknown[]).includes(error) ? (error as RefusalCode) : "invalid_voice_config";
  return { error: code, fields: refusalFields(fields, "tenant") };
}
