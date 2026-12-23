// The reception sign-up's number step (app/[locale]/onboarding/wizard.tsx): confirming BUYS the
// selected number, so in French and English the owner picks it; in Hebrew the first is ready.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { safeErrorKey } from "../../lib/safe-error-codes";

const src = readFileSync("app/[locale]/onboarding/wizard.tsx", "utf8");
const search = src.slice(src.indexOf("const search = useCallback("), src.indexOf("const submitActivity"));

assert.match(search, /setSelected\(locale === "he" \? \(data\.numbers\[0\]\?\.phoneNumber \?\? null\) : null\);/, "no number selected in advance, except in Hebrew");
// A new search first takes away the numbers of the country before: a failed one would leave them on sale.
assert.match(search, /setNumbers\(\[\]\);\s*setSelected\(null\);\s*setNumberState\("loading"\);[\s\S]*fetch\(/);
// « Confirmer » needs a selection, on the button and in the action.
assert.match(src, /const purchase = \(\) => \{\s*if \(!selected\) return;/);
assert.match(src, /onClick=\{purchase\}\s*disabled=\{!selected \|\| isPending\}/);


// France is shown and cannot be chosen: Israel is the only code the screen can search or buy in.
assert.match(src, /type Country = "IL";/);
assert.match(src, /useState<Country>\("IL"\)/, "no default from the page's language");
assert.doesNotMatch(src, /"FR"/, "no French code anywhere in the wizard");
assert.match(src, /<option value="" disabled>\s*\{`\$\{t\("countryFrance"\)\} · \$\{t\("countryNeedsDocuments"\)\}`\}/);
for (const f of ["page.tsx", "door-welcome.tsx", "wizard-card.tsx"]) assert.doesNotMatch(readFileSync(`app/[locale]/onboarding/${f}`, "utf8"), /"FR"|defaultCountry/, f);
// A server that refuses the country is said in the same words as the line under the list, never "try again".
assert.equal(safeErrorKey({ error: "country_not_open" }, "number_search_failed"), "country_not_open");
for (const l of ["fr", "en", "he"]) {
  const m = JSON.parse(readFileSync(`messages/${l}.json`, "utf8"));
  assert.equal(m.SafeErrors.country_not_open, m.Onboarding.noFrenchNumbersYet, l);
  assert.ok(m.Onboarding.noFrenchNumbersYet.includes(m.Onboarding.skipPhone), `${l}: the line names the button as it is written`);
}

console.log("onboarding-number-pick: OK");
