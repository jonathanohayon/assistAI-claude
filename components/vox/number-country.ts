// The wizard's number step says WHERE the number comes from BEFORE the
// purchase: built from the configured countries (lib/connectors/numbers-switch.ts
// CONNECTOR_NUMBER_COUNTRIES + COUNTRY_E164_PREFIX, zero-import), never typed
// in the component. One country with its phrase below → « Choisissez un numéro
// israélien (+972) parmi ceux proposés. » (VP 14/12: said where the list is
// shown, numbers open); several countries, or one without a phrase →
// the list, each named by Intl.DisplayNames in the page's language.
// Pure and client-safe.
import { CONNECTOR_NUMBER_COUNTRIES, COUNTRY_E164_PREFIX } from "@/lib/connectors/numbers-switch";

import type { VoxLocale } from "./locales";

/** The sentence's object per country and language, mid-sentence (lower case; the adjective agrees with « numéro »). */
export const NUMBER_COUNTRY_PHRASE: Readonly<Record<string, Readonly<Record<VoxLocale, string>>>> = {
  IL: { fr: "un numéro israélien", en: "an Israeli number" },
};

export type NumberCountryLine =
  | { key: "account.wizard.number.country"; values: { phrase: string; prefix: string } }
  | { key: "account.wizard.number.countries"; values: { count: number; list: string } };

/** The country's name in the page's language, with its prefix when configured: « Israël (+972) ». */
function countryLabel(code: string, locale: VoxLocale, prefixes: Readonly<Record<string, string>>): string {
  let name = code;
  try {
    name = new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    // An unknown code: the code itself, never a blank.
  }
  const prefix = prefixes[code];
  return prefix ? `${name} (${prefix})` : name;
}

/** null = no country configured: no sentence. */
export function numberCountryLine(
  locale: VoxLocale,
  countries: readonly string[] = CONNECTOR_NUMBER_COUNTRIES,
  prefixes: Readonly<Record<string, string>> = COUNTRY_E164_PREFIX,
): NumberCountryLine | null {
  if (countries.length === 0) return null;
  if (countries.length === 1) {
    const code = countries[0];
    const phrase = NUMBER_COUNTRY_PHRASE[code]?.[locale];
    const prefix = prefixes[code];
    if (phrase && prefix) return { key: "account.wizard.number.country", values: { phrase, prefix } };
  }
  const labels = countries.map((c) => countryLabel(c, locale, prefixes));
  let list = labels.join(", ");
  try {
    list = new Intl.ListFormat(locale, { style: "long", type: "disjunction" }).format(labels);
  } catch {
    // Keep the comma list.
  }
  return { key: "account.wizard.number.countries", values: { count: countries.length, list } };
}
