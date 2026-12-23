// The country a sign-up asks its number in. PURE: read by
// /api/onboarding/search and /api/onboarding/provision before any supplier call.
import { DIAL_CODES } from "@/lib/connectors/number-country-rule";

/** Closed at sign-up: the supplier asks for a registration first. Remove a code to reopen its country. */
const CLOSED: ReadonlySet<string> = new Set(["FR"]);

export const countryOpen = (country: string): boolean => !CLOSED.has(country);

/** The country asked for, or null: missing or unknown is refused, never guessed. */
export function requestedCountry(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return Object.hasOwn(DIAL_CODES, code) ? code : null;
}

/**
 * Whether an E.164 number carries this country's dialling code. +1 is shared
 * (US, Canada, Puerto Rico…): it can't tell those countries apart.
 */
export const numberIsFrom = (country: string, phoneNumber: unknown): phoneNumber is string =>
  typeof phoneNumber === "string" && /^\+[1-9]\d{6,14}$/.test(phoneNumber) && phoneNumber.startsWith(`+${DIAL_CODES[country]}`);
