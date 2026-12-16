// The NEUTRAL field ids a refused company-sheet save may name to an owner
// (client-safe: pure, no import; same shape as lib/voice/field-ids.ts).
// The server sends them as « companySheet.<id> » (the prefix the screens
// expect), or the bare « companySheet » when the refusal is about the whole
// sheet (an unknown top-level key, a body that is not an object). Ids = the
// contract's real paths (lib/knowledge/contract.ts companySheetSchema) with
// array indexes collapsed; the sanitizer checks (lib/knowledge/store.ts
// silentDrops) name the same paths. Anything unlisted never reaches a tenant
// (sheetFieldIdOf → null); no reflected value (an id, a name) ever does.

/** The wire prefix of a company-sheet field id. */
export const COMPANY_SHEET_FIELD_WIRE_PREFIX = "companySheet.";

/** The wire id of a refusal about the sheet itself. */
export const COMPANY_SHEET_ROOT_WIRE_ID = "companySheet";

export const COMPANY_SHEET_FIELD_IDS = [
  "version",
  "identity",
  "identity.name",
  "identity.tagline",
  "identity.email",
  "locations",
  "locations.id",
  "locations.name",
  "locations.address",
  "locations.hours",
  "locations.hours.sun",
  "locations.hours.sun.open",
  "locations.hours.sun.openTime",
  "locations.hours.sun.closeTime",
  "locations.hours.mon",
  "locations.hours.mon.open",
  "locations.hours.mon.openTime",
  "locations.hours.mon.closeTime",
  "locations.hours.tue",
  "locations.hours.tue.open",
  "locations.hours.tue.openTime",
  "locations.hours.tue.closeTime",
  "locations.hours.wed",
  "locations.hours.wed.open",
  "locations.hours.wed.openTime",
  "locations.hours.wed.closeTime",
  "locations.hours.thu",
  "locations.hours.thu.open",
  "locations.hours.thu.openTime",
  "locations.hours.thu.closeTime",
  "locations.hours.fri",
  "locations.hours.fri.open",
  "locations.hours.fri.openTime",
  "locations.hours.fri.closeTime",
  "locations.hours.sat",
  "locations.hours.sat.open",
  "locations.hours.sat.openTime",
  "locations.hours.sat.closeTime",
  "services",
  "services.id",
  "services.name",
  "services.durationMinutes",
  "services.priceILS",
  "services.locationIds",
  "services.description",
  "locationRules",
  "notes",
  "faq",
  "faq.q",
  "faq.a",
  "sources",
  "sources.url",
  "sources.learnedAt",
] as const;
export type CompanySheetFieldId = (typeof COMPANY_SHEET_FIELD_IDS)[number];

/**
 * « companySheet.services.3.locationIds: unknown location "x" » → "services.locationIds".
 * Strips a leading « companySheet. », keeps the part before « : », collapses
 * array indexes; the longest listed prefix wins. Accepts the wire form
 * « companySheet.<id> » and a bare path. Unlisted (or the bare sheet) → null.
 */
export function sheetFieldIdOf(path: string): CompanySheetFieldId | null {
  if (typeof path !== "string") return null;
  const head = path.split(":")[0].trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/.test(head)) return null;
  const segs = head.split(".").filter((s) => !/^\d+$/.test(s));
  if (segs[0] === "companySheet") segs.shift();
  for (let n = segs.length; n > 0; n--) {
    const id = segs.slice(0, n).join(".");
    if ((COMPANY_SHEET_FIELD_IDS as readonly string[]).includes(id)) return id as CompanySheetFieldId;
  }
  return null;
}
