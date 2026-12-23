// The reception sign-up's number step (app/[locale]/onboarding/wizard.tsx): confirming BUYS the
// selected number, so in French and English the owner picks it; in Hebrew the first is ready.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync("app/[locale]/onboarding/wizard.tsx", "utf8");
const search = src.slice(src.indexOf("const search = useCallback("), src.indexOf("const submitActivity"));

assert.match(search, /setSelected\(locale === "he" \? \(data\.numbers\[0\]\?\.phoneNumber \?\? null\) : null\);/, "no number selected in advance, except in Hebrew");
// A new search first takes away the numbers of the country before: a failed one would leave them on sale.
assert.match(search, /setNumbers\(\[\]\);\s*setSelected\(null\);\s*setNumberState\("loading"\);[\s\S]*fetch\(/);
// « Confirmer » needs a selection, on the button and in the action.
assert.match(src, /const purchase = \(\) => \{\s*if \(!selected\) return;/);
assert.match(src, /onClick=\{purchase\}\s*disabled=\{!selected \|\| isPending\}/);

console.log("onboarding-number-pick: OK");
