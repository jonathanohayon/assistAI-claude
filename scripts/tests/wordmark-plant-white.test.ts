// isOpaqueWhite (scripts/tests/browser/wordmark-measure.ts): the check that
// suite 93's V6 contrast plant paints white BEFORE the sensor measures it.
//   1. rgb / rgba / color(srgb) forms of opaque white are white.
//   2. Near-white, translucent white, the violet wordmark and junk are not.
//   3. The Logo carries the `data-wordmark` hook the plant targets.
// Run with:  npx tsx scripts/tests/wordmark-plant-white.test.ts

import assert from "node:assert/strict";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Logo } from "../../components/ui/Logo";
import { isOpaqueWhite } from "./browser/wordmark-measure";

for (const c of ["rgb(255, 255, 255)", "rgba(255, 255, 255, 1)", "color(srgb 1 1 1)"]) {
  assert.equal(isOpaqueWhite(c), true, `${c} is opaque white`);
}
for (const c of ["rgb(254, 255, 255)", "rgba(255, 255, 255, 0.5)", "rgba(139, 92, 246, 1)", "color(srgb 1 1 0.99)", "transparent", ""]) {
  assert.equal(isOpaqueWhite(c), false, `${c} is not opaque white`);
}
console.log("ok - isOpaqueWhite: 3 white forms accepted, 6 non-white rejected");

for (const tone of ["brand", "onDark"] as const) {
  const html = renderToStaticMarkup(createElement(Logo, { tone }));
  const hooked = html.match(/<span data-wordmark=""[^>]*>Tamara<\/span>/g) ?? [];
  assert.equal(hooked.length, 1, `Logo ${tone}: exactly one data-wordmark span wraps « Tamara », got ${html}`);
}
console.log("ok - Logo: the data-wordmark hook wraps « Tamara » in both tones");
