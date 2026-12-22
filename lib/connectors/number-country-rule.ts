// WHICH COUNTRIES SELL US A NUMBER: the rule, pure (the supplier's answers come
// through NumberCountryReader).
//
// Open = a number that takes calls exists, it asks for no address and no
// document, and it costs at most MAX_MONTHLY_USD a month. Local numbers decide
// when the country has them; else national, else mobile. Never toll-free.
// Anything that can't be read throws: the caller keeps the country closed.

import type { NumberCountryReason } from "./number-country-kind";

export const MAX_MONTHLY_USD = 6;

/** The one written exception to the rule: we buy there today without sending an address, though the supplier's public list says one is required. */
export const ALWAYS_OPEN_COUNTRY = "IL";

export type NumberType = "local" | "national" | "mobile";
/** In the order the rule prefers them. */
export const NUMBER_TYPES: readonly NumberType[] = ["local", "national", "mobile"];

export type SupplierNumber = { e164: string; country: string; voice: boolean; needsAddress: boolean; label?: string };

export interface NumberCountryReader {
  /** The ISO codes of every country the supplier has numbers in. */
  countries(): Promise<string[]>;
  /** Our price per month in USD, by type (toll-free left out). {} = nothing for sale. */
  prices(country: string): Promise<Partial<Record<NumberType, number>>>;
  /** Numbers that take calls. `noAddress`: only those that need no address. `contains`: only those with these digits. */
  numbers(country: string, type: NumberType, opts: { noAddress: boolean; limit: number; contains?: string }): Promise<SupplierNumber[]>;
  /** The supplier's rules for this type, by what they ask of the buyer. */
  documentRules(country: string, type: NumberType): Promise<DocumentRules>;
}

/** `free` = the rule says it asks for nothing; `unclear` = we can't tell. Only `free` ones let a country open. */
export type DocumentRules = { asking: number; free: number; unclear: number };

/** Which test closed a country (admin only; the customer reads NumberCountryReason). "unread" = the supplier didn't answer. */
export const CLOSING_TESTS = ["address", "regulation", "price", "no_number", "no_price", "unread"] as const;
export type ClosingTest = (typeof CLOSING_TESTS)[number];
/** The number type it was closed on, and the rules found when they closed it. */
export type Closing = { test: ClosingTest; type?: NumberType; rules?: DocumentRules };

export type CountryVerdict = { open: true; type: NumberType; monthlyUsd: number } | ({ open: false; reason: NumberCountryReason } & Closing);

const closed = (reason: NumberCountryReason, why: Closing): CountryVerdict => ({ open: false, reason, ...why });

/** Whether this number can be sold as one of `country`: +1 is shared, so the supplier's own country decides. */
export const usableNumber = (n: SupplierNumber, country: string): boolean => n.country === country && n.voice && !n.needsAddress;

export async function checkCountry(reader: NumberCountryReader, country: string): Promise<CountryVerdict> {
  const prices = await reader.prices(country);
  const type = NUMBER_TYPES.find((t) => prices[t] !== undefined);
  if (!type) return closed("unavailable", { test: "no_price" });
  // The supplier lists national numbers among the local ones: both must pass.
  const kinds: NumberType[] = type === "local" && prices.national !== undefined ? ["local", "national"] : [type];
  const free = await reader.numbers(country, type, { noAddress: true, limit: 20 });
  if (!free.some((n) => usableNumber(n, country))) {
    const any = await reader.numbers(country, type, { noAddress: false, limit: 20 });
    return any.some((n) => n.country === country && n.voice)
      ? closed("documents", { test: "address", type })
      : closed("unavailable", { test: "no_number", type });
  }
  for (const k of kinds) {
    const rules = await reader.documentRules(country, k);
    if (rules.asking + rules.unclear > 0) return closed("documents", { test: "regulation", type: k, rules });
  }
  const monthlyUsd = Math.max(...kinds.map((k) => prices[k]!));
  if (monthlyUsd > MAX_MONTHLY_USD) return closed("price", { test: "price", type });
  return { open: true, type, monthlyUsd };
}

/**
 * Dialling codes, from the supplier's public price list of 16/12/2026. This
 * opens nothing: a country the supplier adds without a line here is only left
 * out of the list (and named in the log).
 */
export const DIAL_CODES: Readonly<Record<string, string>> = {
  AR: "54", AT: "43", AU: "61", BB: "1", BE: "32", BJ: "229", BR: "55", CA: "1", CH: "41", CL: "56", CO: "57", CZ: "420",
  DE: "49", DK: "45", DZ: "213", EC: "593", EE: "372", FI: "358", FR: "33", GB: "44", GD: "1473", GE: "995", GN: "224",
  GR: "30", GT: "502", HK: "852", HR: "385", HU: "36", ID: "62", IE: "353", IL: "972", IT: "39", JP: "81", LT: "370",
  LU: "352", MX: "52", MY: "60", NA: "264", NL: "31", NZ: "64", PA: "507", PE: "51", PH: "63", PL: "48", PR: "1", RO: "40",
  SD: "249", SE: "46", SK: "421", TH: "66", TN: "216", UG: "256", US: "1", VE: "58", VI: "1340", ZA: "27",
};
