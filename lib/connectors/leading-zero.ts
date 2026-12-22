// Client-safe, import-free.

/**
 * Countries whose national numbers are written with a leading 0 that the
 * international form drops (+972 3… = 03…). Only the sure ones: for any other
 * the digits filter's help says nothing about a zero.
 */
const LEADING_ZERO: ReadonlySet<string> = new Set("IL FR GB DE NL BE CH AT SE FI IE AU NZ JP KR TH ZA KE MA TR RO BG HR SI SK".split(" "));
export const dropsLeadingZero = (code: string): boolean => LEADING_ZERO.has(code);
