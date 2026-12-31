// The country list the number step receives. CLIENT-SAFE, no import.

/**
 * Why a country is closed: "documents" = an address or papers are asked for
 * (said first, whatever the price); "price" = above our ceiling;
 * "unavailable" = no number that takes calls, or nothing we could read.
 */
export const NUMBER_COUNTRY_REASONS = ["documents", "price", "unavailable"] as const;
export type NumberCountryReason = (typeof NUMBER_COUNTRY_REASONS)[number];

/** `code`: ISO 3166-1 alpha-2. `dialCode`: digits, no "+" ("33"). */
export type NumberCountry =
  | { code: string; dialCode: string; available: true }
  | { code: string; dialCode: string; available: false; reason: NumberCountryReason };

/** `ownCountryMissing`: the account's own country is known and none of its numbers can be taken. Absent = offered, or not known. */
export type NumberCountries = { countries: NumberCountry[]; defaultCountry: string; ownCountryMissing?: true };
