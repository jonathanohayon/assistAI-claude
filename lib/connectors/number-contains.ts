// The « contient » filter of the number proposal (#722), CLIENT-SAFE
// (import-free): the wizard checks the field with it before sending, the
// propose route checks it again (the server is the authority).
//
// Digits only, CONTAINS_MIN..CONTAINS_MAX of them. Twilio's Contains pattern is
// 2–16 characters; 8 is the length of an Israeli landline number without its
// trunk 0, so a longer string could never match today's Local numbers.
// Spaces and dashes are stripped first (a pasted "03-555" reads as "03555");
// anything else (letters, wildcards, "+") is refused: the pattern sent to the
// provider is always built here, never taken from the request.

export const CONTAINS_MIN = 2;
export const CONTAINS_MAX = 8;

/** The longest raw value read at all (a longer one is refused before any work). */
const RAW_MAX = 64;

export type ContainsParse = { ok: true; digits: string | null } | { ok: false };

/**
 * The raw query value → { digits } (null = no filter: absent or blank), or
 * { ok: false } (refused: the route answers 400 invalid_query, fields
 * ["contains"]). Pure, never throws.
 */
export function parseContains(raw: unknown): ContainsParse {
  if (raw === null || raw === undefined) return { ok: true, digits: null };
  if (typeof raw !== "string" || raw.length > RAW_MAX) return { ok: false };
  const s = raw.replace(/[\s-]/g, "");
  if (s === "") return { ok: true, digits: null };
  if (!/^[0-9]+$/.test(s) || s.length < CONTAINS_MIN || s.length > CONTAINS_MAX) return { ok: false };
  return { ok: true, digits: s };
}

/**
 * Twilio's Contains pattern for "these digits anywhere in the number": `%`
 * matches a sequence, as in the docs' sample "Find available local phone
 * numbers that contain a pattern" (contains: "%979%", curl Contains=%25979%25),
 * https://www.twilio.com/docs/phone-numbers/api/availablephonenumberlocal-resource
 */
export const containsPattern = (digits: string): string => `%${digits}%`;

/**
 * Whether this E.164 really carries the digits AFTER its country prefix (the
 * server's re-check of every search result: "97" must never match every
 * +972 number through the country code). No filter → true.
 */
export function e164Contains(e164: string, digits: string | null, prefix: string): boolean {
  if (digits === null) return true;
  return e164.startsWith(prefix) && e164.slice(prefix.length).includes(digits);
}
