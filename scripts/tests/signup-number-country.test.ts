// Sign-up numbers: a country is required, and the number must be from it.
// The refusals come before any purchase (order pinned from the route's source).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { countryOpen, numberIsFrom, requestedCountry } from "../../lib/phone/number-country";

for (const bad of [undefined, null, "", " ", "ZZ", "France", 33, {}, ["FR"], "constructor", "toString"]) assert.equal(requestedCountry(bad), null, String(bad));
assert.equal(requestedCountry("il"), "IL");
assert.equal(requestedCountry(" FR "), "FR");

assert.equal(countryOpen("FR"), false);
assert.equal(countryOpen("IL"), true);

assert.ok(numberIsFrom("IL", "+972500000001"));
assert.ok(numberIsFrom("FR", "+33100000000"));
assert.ok(numberIsFrom("US", "+15550199001"));
for (const [c, n] of [["IL", "+33100000000"], ["FR", "+972500000001"], ["FR", "0100000000"], ["FR", "33100000000"], ["FR", " +33100000000"], ["FR", "+33 1 00 00 00 00"], ["FR", ["+33100000000"]], ["IL", undefined]] as const) {
  assert.equal(numberIsFrom(c, n), false, `${c} ${String(n)}`);
}

const src = (p: string) => readFileSync(new URL(`../../app/api/onboarding/${p}/route.ts`, import.meta.url), "utf8");
for (const p of ["provision", "search"]) {
  const s = src(p);
  assert.doesNotMatch(s, /\?\? "US"/, `${p}: no default country`);
  for (const code of ["country_required", "country_not_open"]) {
    const refusal = s.indexOf(`"${code}"`);
    assert.ok(refusal > 0 && refusal < s.indexOf("await searchAvailableNumbers("), `${p}: ${code} before the search`);
  }
}
const prov = src("provision");
assert.ok(prov.indexOf('"number_country_mismatch"') > 0 && prov.indexOf('"number_country_mismatch"') < prov.indexOf("await provisionNumber("), "refused before the purchase");
console.log("signup-number-country: OK");
