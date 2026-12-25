// What broke on a narrow phone (walk-through 25/12, measured at 320 / 390 / 768 / 1280): the rules that hold it, read from
// the style sheet and the components. The widths themselves are measured in a browser.
// Mock data only.   npx tsx scripts/tests/vox-narrow-screens.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { FineScale } from "../../components/voice-module/FineScale";
import { VOX_MESSAGES } from "../../components/vox/i18n";

const ROOT = path.resolve(__dirname, "..", "..");
const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
/** The declarations of the first rule with exactly this selector. */
const rule = (sel: string) => {
  const i = css.indexOf(`\n${sel} {`);
  assert.ok(i >= 0, `${sel.trim()}: a rule`);
  return css.slice(i, css.indexOf("}", i));
};

// 1. A page's title: its longest word fits a 320 px screen (9.5vw = 30.4 px there), unchanged from 354 px up.
assert.match(css, /--vx-text-h1: min\(9\.5vw, clamp\(2\.1rem, 6vw, 5rem\)\);/);
// 2. A long address in a call wraps.
for (const s of ["  .vx-calls__text", "  .vx-calls__transcript p"]) assert.match(rule(s), /overflow-wrap: anywhere;/, s);
// 3. « Pendant l'essai » and « Après l'essai » are two cards.
assert.match(rule("  .vx-billing [data-after-trial]"), /margin-block-start: var\(--vx-space-4\);/);
// 4. A help or error line keeps its distance from the field above.
assert.match(rule("  .vx-editor .vx-panel__row dd > * + :is(.vx-field__help, .vx-field__error)"), /margin-block-start: 6px;/);
// 5. The prices ladder keeps its first and last headings on a phone.
assert.match(rule("    .vx-pricing__r .vx-spec thead"), /position: static;[\s\S]*clip-path: none;/);

// An agent's name is the customer's own: it wraps, and no dash is ever added to it.
assert.match(rule("  .vx-agent-head__name"), /overflow-wrap: anywhere;/);
assert.doesNotMatch(rule("  .vx-agent-head__name"), /hyphens/);
// On a phone it has the whole width, under the picture, and a size that follows it: « Montparnasse » is not cut (25/12).
assert.match(css, /@container \(max-width: 24rem\) \{\s*\.vx-agent-head__who \{\s*flex-direction: column;[\s\S]{0,120}\.vx-agent-head__name \{\s*font-size: var\(--vx-agent-name-size\);/);

// 6. A fine scale: its two words above it when five 44 px stops and the words don't fit on one line.
const h = createElement as unknown as (type: unknown, props: object) => ReactElement;
const scale = renderToStaticMarkup(h(FineScale, { scaleKey: "warmth", label: "Chaleur", low: "neutre", high: "chaleureuse", defaultWord: "par défaut", stopDefaultLabel: "Par défaut", stopLabel: (n: number) => `Cran ${n}`, value: 2, rtl: false, onPick() {} }));
assert.match(scale, /flex flex-wrap items-center justify-between[^"]*@\[24rem\]:flex-nowrap/);
assert.match(scale, /vm-scale[^"]*order-last[^"]*basis-full[^"]*@\[24rem\]:order-none/);

// 7. The role list: short enough for a 320 px phone, and the help page's picture shows the list's own words.
for (const l of ["fr", "en"] as const) {
  const V = VOX_MESSAGES[l].Vox as unknown as { roleOption: Record<"lead" | "voice", string> };
  assert.deepEqual(V.roleOption, l === "fr" ? { lead: "Mène la conversation", voice: "Prête sa voix" } : { lead: "Leads the conversation", voice: "Lends her voice" });
  assert.ok(JSON.stringify(VOX_MESSAGES[l]).includes(`"roleValue":"${V.roleOption.lead}"`), `${l}: the help's picture`);
}
console.log("vox-narrow-screens: all passed");
