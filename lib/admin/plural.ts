// French plural for admin copy (the admin renders French only: /admin pins fr).
// Uses Intl.PluralRules("fr") so 0 and 1 (and 1.5) are singular, as French
// wants: « 0 résultat », « 1 résultat », « 2 résultats ». Every other category
// (fr "other", and "many" that ICU returns for 1 000 000) takes the plural.
const FR_RULES = new Intl.PluralRules("fr");

export function frPlural(n: number, one: string, other: string): string {
  return FR_RULES.select(n) === "one" ? one : other;
}

// "<n> <word>" with the right French form.
export function frCount(n: number, one: string, other: string): string {
  return `${n} ${frPlural(n, one, other)}`;
}
