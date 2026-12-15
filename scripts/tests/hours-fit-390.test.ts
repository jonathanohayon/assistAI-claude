// The centre drawer's weekly hours (centres-section.tsx, WeeklyHoursGrid) at
// 390 px (VP 15/12): the times read « 09:0 », the last digit under the native
// clock icon. Rendered (renderToStaticMarkup, mock hours), then:
//   1. every time input carries the min inline-size `min-w-[6.5rem]` (no
//      `min-w-0`: that let it shrink under its text), is LTR, mono, 12 px;
//   2. the stacking rule: the two times sit in their own group that takes a
//      full row below `sm` (order-last + basis-full) and shares the row from
//      `sm` (sm:order-none + sm:flex-1); the row wraps (flex-wrap); the copy
//      button stays on the first row, at its end (ms-auto, mirrored in RTL);
//   3. the width's arithmetic: 6.5rem holds « 00:00 » in the 12 px mono font
//      + the clock icon + 24 px headroom, and two of them + the arrow fit a
//      320 px drawer's stacked row (the floor);
//   4. mutants: the same checker on markup without the min width, without
//      the stacking, without dir="ltr" → each RED.
// No DB, no browser. Run with:  npx tsx scripts/tests/hours-fit-390.test.ts
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { assert, assertCount } from "./lib/counting-assert";

import { WeeklyHoursGrid } from "../../app/[locale]/dashboard/config/centres-section";
import { DEFAULT_WEEKLY_HOURS, type Translator, type WeeklyHours } from "../../app/[locale]/dashboard/config/types";

// Mock hours: every day open, so no input is disabled (the classes are the same either way).
const hours: WeeklyHours = Object.fromEntries(
  Object.entries(DEFAULT_WEEKLY_HOURS).map(([d, h]) => [d, { ...h, open: true, openTime: "09:00", closeTime: "18:00" }]),
) as WeeklyHours;
const t = ((key: string) => key) as unknown as Translator;
const html = renderToStaticMarkup(createElement(WeeklyHoursGrid, { hours, onPatch: () => {}, onApplyToOthers: () => {}, t }));

const MIN_W = "min-w-[6.5rem]";
const classesOf = (tag: string) => new Set((/\bclass="([^"]*)"/.exec(tag)?.[1] ?? "").split(/\s+/).filter(Boolean));

/** Every problem the hours grid's markup has at 390 (empty: it fits). */
function fitProblems(markup: string): string[] {
  const out: string[] = [];
  const inputs = markup.match(/<input[^>]*type="time"[^>]*>/g) ?? [];
  if (inputs.length !== 14) out.push(`14 time inputs (7 days × 2), got ${inputs.length}`);
  inputs.forEach((tag, i) => {
    const c = classesOf(tag);
    if (!c.has(MIN_W)) out.push(`time input ${i}: no ${MIN_W}`);
    if (c.has("min-w-0")) out.push(`time input ${i}: min-w-0 lets it shrink under its text`);
    if (!c.has("flex-1")) out.push(`time input ${i}: not flex-1 (it does not take the row's room)`);
    if (!c.has("font-mono") || !c.has("text-xs")) out.push(`time input ${i}: not the 12 px mono font the width is derived from`);
    if (!/\bdir="ltr"/.test(tag)) out.push(`time input ${i}: not dir="ltr" (a time reads left to right in Hebrew too)`);
  });
  const groups = markup.match(/<div data-hours-times=""[^>]*>/g) ?? [];
  if (groups.length !== 7) out.push(`7 time groups (data-hours-times), got ${groups.length}`);
  groups.forEach((tag, i) => {
    const c = classesOf(tag);
    for (const k of ["order-last", "basis-full", "sm:order-none", "sm:flex-1", "flex", "items-center"]) {
      if (!c.has(k)) out.push(`time group ${i}: no ${k} (the stacking rule: own row below sm, shared row from sm)`);
    }
    // The group holds exactly the two times (and the arrow), nothing else interactive.
    const start = markup.indexOf(tag);
    const inner = markup.slice(start, markup.indexOf("</div>", start));
    if ((inner.match(/type="time"/g) ?? []).length !== 2) out.push(`time group ${i}: does not hold the day's two times`);
    if (/<button/.test(inner)) out.push(`time group ${i}: holds a button (the copy button belongs on the first row)`);
  });
  const rows = markup.match(/<div class="[^"]*"><span class="w-9 shrink-0/g) ?? [];
  if (rows.length !== 7) out.push(`7 day rows, got ${rows.length}`);
  rows.forEach((tag, i) => {
    if (!classesOf(tag).has("flex-wrap")) out.push(`day row ${i}: no flex-wrap (the times cannot go to a second row)`);
  });
  const copies = markup.match(/<button type="button"[^>]*aria-label="businessHoursApplyToOthersAria"[^>]*>/g) ?? [];
  if (copies.length !== 7) out.push(`7 copy buttons, got ${copies.length}`);
  copies.forEach((tag, i) => {
    const c = classesOf(tag);
    if (!c.has("ms-auto") || !c.has("sm:ms-0") || !c.has("shrink-0")) out.push(`copy button ${i}: not at the first row's end below sm (ms-auto sm:ms-0 shrink-0)`);
  });
  return out;
}

// 1 + 2. The shipped markup has no problem.
assert.deepEqual(fitProblems(html), [], "the hours grid as shipped fits at 390");
console.log("ok: 14 time inputs with min-w-[6.5rem] (no min-w-0), dir=ltr, 12 px mono; 7 time groups stack below sm and share the row from sm; 7 copy buttons on the first row");

// 3. The arithmetic behind 6.5rem (px at a 16 px root).
const FONT_PX = 12; // text-xs
const MONO_ADVANCE = 0.602; // em per glyph: DejaVu Sans Mono (Linux), the widest of the stack's fonts (SF Mono / Menlo 0.6)
const TEXT_PX = 5 * MONO_ADVANCE * FONT_PX; // « 00:00 »: 36.1 px
const ICON_PX = 26; // Chromium's clock icon + its gap: the old 55 px content box showed 4 of the 5 glyphs
const HEADROOM_PX = 24; // the browser check's margin (fonts differ across systems)
const CHROME_PX = 2 * 8 + 2 * 1; // px-2 + border
const minW = 6.5 * 16;
assert.ok(minW - CHROME_PX >= Math.floor(TEXT_PX + ICON_PX + HEADROOM_PX), `6.5rem's content box (${minW - CHROME_PX} px) holds « 00:00 » (${TEXT_PX.toFixed(1)} px) + the icon (${ICON_PX}) + ${HEADROOM_PX} px headroom`);
assert.ok(6.25 * 16 - CHROME_PX < Math.floor(TEXT_PX + ICON_PX + HEADROOM_PX), "6.25rem would not: 6.5rem is the smallest quarter-rem that holds it");
// The 320 px floor: the drawer is the viewport (w-full), px-5 + its border, the row px-3 + border.
const row320 = 320 - 2 * 20 - 2 * 12 - 2 * 1;
const arrowPx = 11; // « → » at 11 px
assert.ok(2 * minW + arrowPx + 2 * 10 <= row320, `320: the stacked times row fits (2 × ${minW} + ${arrowPx} + 2 gaps of 10 ≤ ${row320} px)`);
// …and one row does not at 390 (why it stacks): label 36 + switch 44 + copy 36 + 5 gaps + arrow + 2 inputs.
const row390 = 390 - 2 * 20 - 2 * 12 - 2 * 1;
assert.ok(36 + 44 + 36 + 5 * 10 + arrowPx + 2 * minW > row390, `390: one row would overflow (${36 + 44 + 36 + 5 * 10 + arrowPx + 2 * minW} > ${row390} px): the times stack`);
// From sm the drawer is 520 px (max-w-[520px]): one row fits, with a 15 px classic scrollbar.
const row520 = 520 - 2 * 20 - 2 * 12 - 2 * 1 - 15;
assert.ok(36 + 44 + 36 + 5 * 10 + arrowPx + 2 * minW <= row520, `sm+: one row fits the 520 px drawer (${row520} px)`);
console.log(`ok: 6.5rem = ${minW} px, content ${minW - CHROME_PX} px ≥ ${TEXT_PX.toFixed(1)} + ${ICON_PX} + ${HEADROOM_PX}; stacked at 320 fits, one row at 390 does not, one row at 520 does`);

// 4. Mutants: the checker sees each regression.
const mutants: [string, string, RegExp][] = [
  ["the min width removed", html.replaceAll(MIN_W, "min-w-0"), /no min-w-\[6\.5rem\]/],
  ["the min width dropped (no min-w at all)", html.replaceAll(` ${MIN_W}`, ""), /no min-w-\[6\.5rem\]/],
  ["the stacking removed (no basis-full)", html.replaceAll(" basis-full", ""), /no basis-full/],
  ["the stacking removed (no order-last)", html.replaceAll("order-last ", ""), /no order-last/],
  ["one row everywhere (no flex-wrap)", html.replaceAll("flex flex-wrap", "flex"), /no flex-wrap/],
  ["the times RTL (no dir=ltr)", html.replaceAll(' dir="ltr"', ""), /not dir="ltr"/],
];
for (const [what, markup, want] of mutants) {
  const p = fitProblems(markup);
  assert.ok(p.some((m) => want.test(m)), `mutant « ${what} » must be RED (got: ${p.join("; ") || "no problem"})`);
  console.log(`ok: mutant « ${what} » → RED (${p.length} problem(s), e.g. ${p[0]})`);
}

console.log(`hours-fit-390: ${assertCount()} checks passed`);
