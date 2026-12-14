// Issue #675 (VP 15/12): the ADMIN engine dropdowns read a MEASURED server
// `cost` (lib/finance/rates.ts PerMinuteDisplay, source "measured") through
// the ONE formatter, lib/admin-engine-cost.ts:
//   1. LABEL (fr / en / he): full « ≈ {prix} / min · mesuré sur vos appels
//      ({windowDays} j) · aux tarifs publics », the price through the same
//      number formatter, the days FROM THE PAYLOAD (a 7-day payload → « (7 j) »);
//      short and compact → the price only, no « mesuré ». NEVER « prix
//      inconnu » for a well-formed one; a malformed one (calls / windowDays not
//      positive integers, minutes not a finite number ≥ 0) → « prix inconnu ».
//   2. DETAIL: measuredDetail « 12 appels, 41,5 min » (the locale's decimal
//      separator; « 1 appel » for one); null for every other cost.
//   3. RENDER: EngineChoiceRow's selected line and the « Moteur vocal » line
//      under the select carry the detail for a measured choice only; the
//      compact price list never shows « mesuré » nor the detail.
// Mock data only, no network, no DB.
// Run with:  npx tsx scripts/tests/admin-engine-measured.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { EngineChoiceRow } from "../../app/admin/engine-override/EngineChoiceRow";
import {
  costKind,
  engineCostLabel,
  formatUsdPerMinute,
  measuredDetail,
  pricesNote,
  PRICES_NOTE,
  type AdminLocale,
  type EngineCost,
  type EngineOption,
} from "../../app/admin/engine-override/engine-ui";
import { VoiceAdminFields } from "../../components/bricks/voice/VoiceAdminFields";
import { DEFAULT_VOICE } from "../../lib/voice/contract";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messagesFor = (l: string) => JSON.parse(read(`messages/${l}.json`));
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

// usdPerMinute is UNROUNDED from the server (Σ cost / Σ minutes).
const MEASURED: EngineCost = { usdPerMinute: 0.061234, source: "measured", calls: 12, minutes: 41.5, windowDays: 30 };
const ONE: EngineCost = { usdPerMinute: 0.07, source: "measured", calls: 1, minutes: 30, windowDays: 30 };
const FLOOR: EngineCost = { usdPerMinute: 0.048, source: "code", kind: "floor" };
const PUBLISHED: EngineCost = { usdPerMinute: 0.08, source: "code", kind: "published" };
const STORED: EngineCost = { usdPerMinute: 0.09, source: "stored" };

const FULL: Record<AdminLocale, (x: string, d: number) => string> = {
  fr: (x, d) => `≈ ${x} / min · mesuré sur vos appels (${d} j) · aux tarifs publics`,
  en: (x, d) => `≈ ${x} / min · measured on your calls (${d} d) · at public prices`,
  he: (x, d) => `≈ ${x} לדקה · נמדד בשיחות שלכם (${d} ימים) · לפי מחירים ציבוריים`,
};
const UNKNOWN: Record<AdminLocale, string> = { fr: "prix inconnu", en: "price unknown", he: "מחיר לא ידוע" };
const LOCALES: readonly AdminLocale[] = ["fr", "en", "he"];

// ── 1. Label ─────────────────────────────────────────────────────────────
for (const l of LOCALES) {
  const x = formatUsdPerMinute(0.061234, l);
  assert.equal(costKind(MEASURED).kind, "measured");
  assert.equal(engineCostLabel(MEASURED, l), FULL[l](x, 30), `${l}: full`);
  assert.notEqual(engineCostLabel(MEASURED, l), UNKNOWN[l], `${l}: a measured cost is NOT « prix inconnu »`);
  assert.equal(engineCostLabel({ ...MEASURED, windowDays: 7 }, l), FULL[l](x, 7), `${l}: the days come from the payload`);
}
assert.equal(formatUsdPerMinute(0.061234, "fr"), formatUsdPerMinute(0.06, "fr"), "the same formatter (2 decimals)");
assert.match(engineCostLabel(MEASURED, "fr")!, /\(30 j\)/);
assert.match(engineCostLabel({ ...MEASURED, windowDays: 7 }, "fr")!, /\(7 j\)/);
assert.doesNotMatch(engineCostLabel({ ...MEASURED, windowDays: 7 }, "fr")!, /30 j/, "mutant: a typed 30 would show here");
ok("full label in fr / en / he; the price via the shared formatter; « (N j) » from windowDays (7 → « (7 j) »)");

for (const l of LOCALES) {
  for (const style of ["short", "compact"] as const) {
    const s = engineCostLabel(MEASURED, l, style)!;
    assert.match(s, /≈/, `${l} ${style}: approximate`);
    assert.doesNotMatch(s, /mesuré|measured|נמדד|appels|calls/, `${l} ${style}: price only`);
  }
}
assert.equal(engineCostLabel(MEASURED, "fr", "compact"), `≈ ${formatUsdPerMinute(0.061234, "fr")} / min`);
ok("short / compact: « ≈ {prix} / min » only (fits the compact list at 390)");

const BAD: unknown[] = [
  { ...MEASURED, calls: 0 },
  { ...MEASURED, calls: 2.5 },
  { ...MEASURED, calls: "12" },
  { ...MEASURED, windowDays: 0 },
  { ...MEASURED, windowDays: undefined },
  { ...MEASURED, minutes: -1 },
  { ...MEASURED, minutes: Number.NaN },
  { ...MEASURED, minutes: null },
  { ...MEASURED, usdPerMinute: -0.1 },
  { usdPerMinute: 0.06, source: "measured" },
];
for (const b of BAD) {
  assert.equal(costKind(b).kind, "unknown", JSON.stringify(b));
  assert.equal(engineCostLabel(b, "fr"), UNKNOWN.fr);
  assert.equal(measuredDetail(b, "fr"), null);
}
ok(`${BAD.length} malformed measured payloads → « prix inconnu », no detail`);

// Precedence on the reader side: the server decides; the reader labels each source as sent.
assert.equal(costKind(STORED).kind, "stored");
assert.equal(costKind(PUBLISHED).kind, "published");
assert.equal(costKind(FLOOR).kind, "floor");
assert.equal(engineCostLabel(null, "fr"), UNKNOWN.fr);
assert.equal(engineCostLabel(undefined, "fr"), null);
ok("other sources unchanged: stored / published / floor / null / absent");

// ── 2. Detail ────────────────────────────────────────────────────────────
assert.equal(measuredDetail(MEASURED, "fr"), "12 appels, 41,5 min");
assert.equal(measuredDetail(MEASURED, "en"), "12 calls, 41.5 min");
assert.equal(measuredDetail(MEASURED, "he"), "12 שיחות, 41.5 דק׳");
assert.equal(measuredDetail(ONE, "fr"), "1 appel, 30 min");
assert.equal(measuredDetail(ONE, "en"), "1 call, 30 min");
assert.equal(measuredDetail(ONE, "he"), "שיחה אחת, 30 דק׳");
for (const c of [STORED, PUBLISHED, FLOOR, null, undefined]) assert.equal(measuredDetail(c, "fr"), null);
ok("detail: plural, the locale's decimal separator (fr « 41,5 »); null for every other cost");

// ── 3. Render ────────────────────────────────────────────────────────────
{
  const options: EngineOption[] = [
    { engine: "openai", model: null, honoured: true, languages: ["fr", "en", "he"], cost: MEASURED },
    { engine: "gemini", model: null, honoured: true, languages: ["fr", "en"], cost: FLOOR },
    { engine: "xai", model: null, honoured: true, languages: ["fr", "en"], cost: PUBLISHED },
  ];
  const row = (choice: { engine: "openai" | "gemini" | "xai"; model: string | null }) =>
    unescape(renderToStaticMarkup(h(EngineChoiceRow, { label: "R", options, choice, onChange() {}, warning: null, financeHref: null })));
  const measuredRow = row({ engine: "openai", model: null });
  const line = measuredRow.slice(measuredRow.indexOf("data-cost"));
  assert.match(line, /mesuré sur vos appels \(30 j\)/);
  assert.match(measuredRow, /data-measured-detail[^>]*> · 12 appels, 41,5 min/);
  const floorRow = row({ engine: "gemini", model: null });
  const floorLine = floorRow.slice(floorRow.indexOf("data-cost"), floorRow.indexOf("</p>", floorRow.indexOf("data-cost")));
  assert.ok(floorRow.includes("data-cost"), "presence: the floor row still shows its cost line");
  assert.match(floorLine, /dès ≈/, "presence: that line is the floor's");
  assert.doesNotMatch(floorRow, /data-measured-detail/, "a non-measured choice: no detail");
  assert.doesNotMatch(floorLine, /appels/, "a non-measured choice: no sample in its line");
  ok("EngineChoiceRow: the selected line carries the label + « 12 appels, 41,5 min » for a measured choice only");
}
{
  const Intl_ = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
  const render = (engineCosts: Record<string, EngineCost | null>) =>
    unescape(
      renderToStaticMarkup(
        h(
          Intl_,
          { locale: "fr", messages: messagesFor("fr"), timeZone: "UTC" },
          h(VoiceAdminFields, { value: DEFAULT_VOICE, onPatch() {}, primaryLanguage: "fr", engineCosts }),
        ),
      ),
    );
  const chosenMeasured = render({ "openai-default": MEASURED, "openai-2.1": FLOOR, gemini: FLOOR, xai: PUBLISHED });
  const note = chosenMeasured.slice(chosenMeasured.indexOf("data-prices-note"), chosenMeasured.indexOf("</p>", chosenMeasured.indexOf("data-prices-note")));
  assert.match(note, /data-measured-detail[^>]*> · 12 appels, 41,5 min/, "the chosen option's sample ends the line");
  const list = chosenMeasured.slice(chosenMeasured.indexOf("data-engine-price-list"), chosenMeasured.indexOf("</ul>", chosenMeasured.indexOf("data-engine-price-list")));
  assert.ok(list.length > 0, "the compact list rendered");
  assert.match(list, new RegExp(`≈ ${formatUsdPerMinute(0.061234, "fr").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} / min`), "the compact list prices the measured option");
  assert.doesNotMatch(list, /mesuré|appels/, "the compact list: price only, no « mesuré », no detail");
  const chosenFloor = render({ "openai-default": FLOOR, "openai-2.1": MEASURED, gemini: FLOOR, xai: PUBLISHED });
  const note2 = chosenFloor.slice(chosenFloor.indexOf("data-prices-note"), chosenFloor.indexOf("</p>", chosenFloor.indexOf("data-prices-note")));
  assert.ok(note2.length > 0, "presence: the line rendered");
  // « \d+ appels »: the sample; the line's own « vos appels réels » sentence (#691) is not one.
  assert.doesNotMatch(note2, /data-measured-detail|\d+ appels?,/, "the CHOSEN option is not measured: no detail, even if another is");
  ok("« Moteur vocal »: the line ends with the chosen option's sample; the compact list shows the price only");
}

// ── 4. The line under the selects explains only the labels on screen (#691, VP 15/12) ──
{
  const MEASURED_FR = (d: number) => `"mesuré" = vos appels réels des ${d} derniers jours, consignes comprises, aux tarifs publics.`;
  const join = (n: { before: string; finance: string | null; after: string }) => `${n.before}${n.finance ?? ""}${n.after}`;
  for (const l of ["fr", "en", "he"] as const) {
    // floor only: TODAY's line, byte for byte (no measured row → nothing added).
    assert.deepEqual(pricesNote([FLOOR, PUBLISHED, STORED, null], l), PRICES_NOTE[l], `${l}: floor only = today's line`);
    // neither: the head only, no Finance part, no « dès ≈ », no « mesuré ».
    const neither = pricesNote([PUBLISHED, STORED, null, undefined], l);
    assert.equal(neither.finance, null, `${l}: neither → no Finance part`);
    assert.doesNotMatch(join(neither), /≈|mesuré|measured|נמדד/, `${l}: neither explains nothing absent`);
    // measured only: the head + the measured sentence; the floor part DROPPED.
    const mOnly = pricesNote([MEASURED, PUBLISHED], l);
    assert.equal(mOnly.finance, null);
    assert.doesNotMatch(join(mOnly), /≈/, `${l}: no floor row → no « dès ≈ » part`);
    assert.match(join(mOnly), /mesuré|measured|נמדד/);
    // both: today's floor line, then the measured sentence.
    const both = pricesNote([FLOOR, MEASURED], l);
    assert.equal(both.before, PRICES_NOTE[l].before);
    assert.equal(both.finance, PRICES_NOTE[l].finance);
    assert.match(both.after, /mesuré|measured|נמדד/);
  }
  assert.equal(join(pricesNote([MEASURED, PUBLISHED], "fr")), `Prix du moteur seul, hors téléphonie. ${MEASURED_FR(30)}`);
  assert.equal(pricesNote([FLOOR, MEASURED], "fr").after, ` ; ${MEASURED_FR(30)}`);
  assert.equal(join(pricesNote([PUBLISHED], "fr")), "Prix du moteur seul, hors téléphonie.");
  assert.match(join(pricesNote([{ ...MEASURED, windowDays: 7 }], "fr")), /des 7 derniers jours/, "the days from the payload");
  // A malformed measured cost is « prix inconnu », not « mesuré »: no sentence for it.
  assert.doesNotMatch(join(pricesNote([{ ...MEASURED, calls: 0 }, PUBLISHED], "fr")), /mesuré/);
  ok("the line: floor only = today's (byte for byte) / measured only (no « dès ≈ ») / both / neither (head only); days from the payload");

  // Rendered: the « Moteur vocal » line with ONE measured row and ONE floor row (the VP's capture case), and with no floor.
  const Intl2 = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
  const noteOf = (engineCosts: Record<string, EngineCost | null>) => {
    const html = unescape(
      renderToStaticMarkup(h(Intl2, { locale: "fr", messages: messagesFor("fr"), timeZone: "UTC" }, h(VoiceAdminFields, { value: DEFAULT_VOICE, onPatch() {}, primaryLanguage: "fr", engineCosts }))),
    );
    const i = html.indexOf("data-prices-note");
    return html.slice(i, html.indexOf("</p>", i)).replace(/<[^>]+>/g, "");
  };
  const mixed = noteOf({ "openai-default": MEASURED, "openai-2.1": MEASURED, gemini: FLOOR, xai: PUBLISHED });
  assert.ok(mixed.includes('"dès ≈" = audio seul') && mixed.includes(MEASURED_FR(30)), "measured + floor on screen: both parts");
  const noFloor = noteOf({ "openai-default": MEASURED, "openai-2.1": MEASURED, gemini: PUBLISHED, xai: PUBLISHED });
  assert.ok(!noFloor.includes("dès ≈") && noFloor.includes(MEASURED_FR(30)), "no floor on screen: the « dès ≈ » part dropped");
  assert.ok(!noFloor.includes("Finance"), "…and its Finance part with it");
  ok("rendered « Moteur vocal » line: measured + floor → both parts; no floor → the measured part only");
}

console.log(`admin-engine-measured: all assertions passed (${passed} groups)`);
