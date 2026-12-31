// The country field's rows and its search. Pure.
//
// The names come from the SERVER (countryRows, called by the page's render):
// Intl.DisplayNames knows every country in both languages there, and one
// source means the page and the browser can never disagree on a name.
import { WIZARD_COUNTRY } from "@/lib/connectors/client/wizard-requests";
import { NUMBER_COUNTRY_REASONS, type NumberCountries, type NumberCountryReason } from "@/lib/connectors/number-country-kind";

import type { VoxLocale } from "./locales";

/** `name` in the page's language; `en` = the English one, searched too. reason null = it can be chosen. */
export type CountryRow = { code: string; dialCode: string; name: string; en: string; reason: NumberCountryReason | null };
export type CountryRows = { rows: CountryRow[]; defaultCountry: string; ownCountryMissing?: true };

const nameIn = (locale: string): ((code: string) => string) => {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  return (code) => {
    try {
      return names.of(code) ?? code;
    } catch {
      return code; // not a country code: itself, never a blank
    }
  };
};

/** The rows to draw, by name. No country to choose → null (no field). */
export function countryRows({ countries, defaultCountry, ownCountryMissing }: NumberCountries, locale: VoxLocale): CountryRows | null {
  const own = nameIn(locale);
  const en = nameIn("en");
  const rows = countries.map((c) => ({ code: c.code, dialCode: c.dialCode, name: own(c.code), en: en(c.code), reason: c.available ? null : (NUMBER_COUNTRY_REASONS.find((x) => x === c.reason) ?? "unavailable") }));
  const open = rows.filter((r) => r.reason === null);
  if (!open.length) return null;
  const order = new Intl.Collator(locale);
  rows.sort((a, b) => order.compare(a.name, b.name));
  // A default that can't be chosen → the launch country, wherever it sits.
  const first = [defaultCountry, WIZARD_COUNTRY].find((code) => open.some((r) => r.code === code));
  return { rows, defaultCountry: first ?? open[0].code, ...(ownCountryMissing ? { ownCountryMissing } : {}) };
}

/** « +972 », and « +1 340 »: a country inside the +1 plan has its area code apart. */
export const dialText = (dialCode: string): string => `+${dialCode.replace(/^1(?=\d)/, "1 ")}`;

/** Lower case, no accents, every mark a space: « Côte d’Ivoire » → "cote d ivoire". */
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** What people type for a country whose code or name says something else. */
const ALSO: Readonly<Record<string, readonly string[]>> = { US: ["usa"], GB: ["uk", "angleterre", "england"], AE: ["uae"] };

/** 0 = the best match, null = none. */
function rank(r: CountryRow, q: string): number | null {
  if (r.code.toLowerCase() === q || ALSO[r.code]?.includes(q)) return 0;
  const names = [words(r.name), words(r.en)];
  if (names.some((n) => n.startsWith(q))) return 1;
  if (names.some((n) => ` ${n}`.includes(` ${q}`))) return 2;
  return names.some((n) => n.includes(q)) ? 3 : null;
}

/**
 * The rows matching what was typed: a dialling code ("33", "+33", "0033") by
 * its first digits, else a country's code or name (page language and English).
 * Empty → every row. The ones that can be chosen always come first.
 */
export function filterCountries(rows: readonly CountryRow[], query: string): CountryRow[] {
  const found = matches(rows, query);
  return [...found.filter((r) => r.reason === null), ...found.filter((r) => r.reason !== null)];
}

function matches(rows: readonly CountryRow[], query: string): CountryRow[] {
  const dial = /^\s*(\+|00)?([\d\s]+)$/.exec(query)?.[2].replace(/\s/g, "");
  if (dial) return rows.filter((r) => r.dialCode.startsWith(dial)).sort((a, b) => a.dialCode.length - b.dialCode.length);
  const q = words(query);
  // "" or a lone « + »: nothing to search for yet.
  if (!q) return /^\s*\+?\s*$/.test(query) ? [...rows] : [];
  return rows
    .flatMap((r) => {
      const at = rank(r, q);
      return at === null ? [] : [{ r, at }];
    })
    .sort((a, b) => a.at - b.at)
    .map((x) => x.r);
}
