// The countries of the number step, as the server hands them to the page.
// Client-safe, import-free. No price and no supplier in it.

/**
 * Why a listed country can't be chosen yet; each has its sentence
 * (Vox.account.wizard.number.countryPick.reasons). documents = an address or
 * papers are asked for; price = its number costs too much for the plan;
 * unavailable = anything else (no number that takes calls). A code the page does not know reads "unavailable".
 */
export const NUMBER_COUNTRY_REASONS = ["documents", "price", "unavailable"] as const;
export type NumberCountryReason = (typeof NUMBER_COUNTRY_REASONS)[number];

/** `code`: ISO 3166-1 alpha-2, upper case. `dialCode`: digits only ("33"); several countries can share one ("1"). */
export type NumberCountry = { code: string; dialCode: string } & ({ available: true } | { available: false; reason: NumberCountryReason });

export type NumberCountries = {
  countries: NumberCountry[];
  /** An available country: the account's time zone's, else today's. */
  defaultCountry: string;
};
