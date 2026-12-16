// The Linux-font width check's arithmetic and report (scripts/tests/browser/width-fit.ts),
// without a browser. Presence first: a select 10 px over its text is RED, one
// FIT_HEADROOM + 6 px over is GREEN (the sensor both ways). No DB. Run with:
//   npx tsx scripts/tests/browser-width-fit.test.ts
import assert, { assertCount } from "./lib/counting-assert";

import { CONTROL_SELECTOR, FIT_HEADROOM, FIT_SELECTOR, FIT_SELECTOR_WIDE, FitReport, fitLine, judge, judgeSelect, judgeSpacer, type FitMeasure } from "./browser/width-fit";

// ── The select's headroom arithmetic ──
assert.equal(FIT_HEADROOM, 24, "the headroom is 24 px as in suites 92 / 95");
assert.equal(judgeSelect(200, 210, FIT_HEADROOM).ok, false, "presence: a box 10 px over its text is RED");
assert.equal(judgeSelect(200, 200 + FIT_HEADROOM + 6, FIT_HEADROOM).ok, true, "presence: a box headroom + 6 px over its text is GREEN");
assert.equal(judgeSelect(200, 200 + FIT_HEADROOM, FIT_HEADROOM).ok, true, "exactly the headroom is GREEN (<=)");
assert.equal(judgeSelect(200, 199 + FIT_HEADROOM, FIT_HEADROOM).ok, false, "one px short of the headroom is RED");
assert.equal(judgeSelect(120, 300, 24).why, "120 px text + 24 in 300 px", "the select's reason text");

// ── The spacer's verdicts ──
const calm = { lines: 1, clip: 0, right: -40, over: 0 };
assert.deepEqual(judgeSpacer({ lines: 1 }, calm), { ok: true, why: "1 line(s), no clip" });
assert.equal(judgeSpacer({ lines: 1 }, { ...calm, lines: 2 }).why, "wraps to 2 lines", "one line → two with the spacer");
assert.equal(judgeSpacer({ lines: 2 }, { ...calm, lines: 3 }).ok, true, "a label already on two lines is not blamed for staying wrapped");
assert.equal(judgeSpacer({ lines: 1 }, { ...calm, clip: 3 }).why, "clipped by 3 px");
assert.equal(judgeSpacer({ lines: 1 }, { ...calm, clip: 0.5 }).ok, true, "0.5 px of clip is rounding");
assert.equal(judgeSpacer({ lines: 1 }, { ...calm, right: 2.25 }).why, "2.3 px past the viewport");
assert.equal(judgeSpacer({ lines: 1 }, { ...calm, over: 8 }).why, "page overflows by 8 px");
assert.equal(
  judgeSpacer({ lines: 1 }, { lines: 2, clip: 4, right: 1, over: 2 }).why,
  "wraps to 2 lines, clipped by 4 px, 1.0 px past the viewport, page overflows by 2 px",
  "every reason, in order",
);

// ── Static badges may wrap, never clip; controls may not wrap ──
assert.equal(judgeSpacer({ lines: 1 }, { ...calm, lines: 2 }, false).ok, true, "a badge that wraps is GREEN");
assert.equal(judgeSpacer({ lines: 1 }, { ...calm, lines: 2, clip: 5 }, false).why, "clipped by 5 px", "a badge that clips is RED");
assert.equal(judgeSpacer({ lines: 1 }, { ...calm, lines: 2 }, true).ok, false, "a control that wraps is RED");
assert.ok(CONTROL_SELECTOR.includes("button") && CONTROL_SELECTOR.includes("a,") && CONTROL_SELECTOR.includes("select") && !CONTROL_SELECTOR.includes("rounded-full"), "badges are not controls");

// ── judge() picks the rule by kind and keeps the row's fields ──
const sel: FitMeasure = { kind: "select", what: "select.vx-input", text: "Exemple", textW: 100, room: 110 };
assert.deepEqual(judge(sel, FIT_HEADROOM), { what: "select.vx-input", text: "Exemple", ok: false, why: "100 px text + 24 in 110 px" });
const sp: FitMeasure = { kind: "spacer", what: "button.x", text: "Go", control: true, before: { lines: 1, clip: 0, right: -9, over: 0 }, after: { lines: 1, clip: 0, right: -9, over: 0 } };
assert.deepEqual(judge(sp, FIT_HEADROOM), { what: "button.x", text: "Go", ok: true, why: "1 line(s), no clip" });

// ── The selector lists ──
assert.ok(FIT_SELECTOR.includes("select") && FIT_SELECTOR.includes(".vx-btn") && FIT_SELECTOR.includes(".vx-pill"), "suite 95's list is unchanged");
assert.ok(FIT_SELECTOR_WIDE.startsWith(FIT_SELECTOR), "the wide list extends suite 95's");
for (const extra of ['[role="tab"]', '[role="radio"]', 'span[class*="rounded-full"]']) assert.ok(FIT_SELECTOR_WIDE.includes(extra), `the wide list has ${extra}`);

// ── The collected report: ONE message lists every offender of every page ──
const rep = new FitReport();
const row = (what: string, text: string, ok: boolean, why: string) => ({ what, text, ok, why });
assert.deepEqual(rep.add("fr 390 calls", [row("a.pill", "Manqué", true, "ok"), row("span.rounded-full", "Transféré vers", false, "wraps to 2 lines")], 1), { total: 2, bad: 1, iconOnly: 1 });
assert.deepEqual(rep.add("he 390 billing", [row("button.x", "שדרג", false, "clipped by 3 px"), row("select.y", "Pro", false, "100 px text + 24 in 110 px")]), { total: 2, bad: 2, iconOnly: 0 });
assert.deepEqual(rep.lines, [
  "fr 390 calls: span.rounded-full « Transféré vers »: wraps to 2 lines",
  "he 390 billing: button.x « שדרג »: clipped by 3 px",
  "he 390 billing: select.y « Pro »: 100 px text + 24 in 110 px",
], "offenders of two pages, in order, one per line");
assert.equal(fitLine("390 Appels", row("a.b", "t", false, "w")), "390 Appels: a.b « t »: w", "suite 95's line format is kept");
assert.ok(rep.message().startsWith("labels without 24 px to spare at 390 (Linux fonts render wider), 3 offender(s) of 4 checked:\n"), "the message counts offenders and checked controls");
assert.equal(new FitReport().lines.length, 0, "presence: a clean run reports nothing (the assert passes)");
assert.match(rep.timingLine("tile-open"), /^timing: tile-open · width fit \d+\.\d{2}s \(4 controls\)$/, "the timing line");

console.log(`browser-width-fit: ${assertCount()} checks passed (headroom arithmetic both ways, spacer reasons, selector lists, collected report)`);
