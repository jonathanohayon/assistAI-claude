// Issue #675 (VP 15/12): the ADMIN engine dropdowns read a MEASURED server
// `cost` (lib/finance/rates.ts PerMinuteDisplay, source "measured") through
// the ONE formatter, lib/admin-engine-cost.ts:
//   1. LABEL (fr / en / he): full « ≈ {prix} / min · mesuré sur vos appels
//      ({windowDays} j) · aux tarifs publics », the price through the same
//      number formatter, the days FROM THE PAYLOAD (a 7-day payload → « (7 j) »);
//      short (the select's option) → the price only; compact (the list) →
//      « ≈ {prix} / min · mesuré » (#691, VP 15/12). NEVER « prix
//      inconnu » for a well-formed one; a malformed one (calls / windowDays not
//      positive integers, minutes not a finite number ≥ 0) → « prix inconnu ».
//   2. DETAIL: measuredDetail « 12 appels, 41,5 min » (the locale's decimal
//      separator; « 1 appel » for one); null for every other cost.
//   3. RENDER: EngineChoiceRow's selected line and the « Moteur vocal » line
//      under the select carry the detail for a measured choice only; the
//      compact list: each measured row « · mesuré » + ITS sample under it
//      (#691); none in the paragraph.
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
import { shownProductCosts } from "../../app/admin/users/[userId]/EngineOverrideLine";
import { DEFAULT_VOICE } from "../../lib/voice/contract";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messagesFor = (l: string) => JSON.parse(read(`messages/${l}.json`));
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const text = (html: string) => unescape(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");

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

// #691 (VP 15/12): the select's OPTION (short) stays the price only; the compact LIST names it « mesuré ».
const COMPACT_WORD = { fr: "mesuré", en: "measured", he: "נמדד" } as const;
for (const l of LOCALES) {
  const short = engineCostLabel(MEASURED, l, "short")!;
  assert.match(short, /≈/, `${l} short: approximate`);
  assert.doesNotMatch(short, /mesuré|measured|נמדד|appels|calls/, `${l} short: price only`);
  const compact = engineCostLabel(MEASURED, l, "compact")!;
  assert.ok(compact.startsWith("≈ ") && compact.endsWith(` · ${COMPACT_WORD[l]}`), `${l} compact: « ≈ … · ${COMPACT_WORD[l]} » (${compact})`);
  assert.doesNotMatch(compact, /appels|calls|שיחות/, `${l} compact: no sample in the label (it is on the row)`);
  // Presence: the other kinds' compact labels never say « mesuré ».
  for (const c of [FLOOR, PUBLISHED, STORED]) assert.doesNotMatch(engineCostLabel(c, l, "compact")!, /mesuré|measured|נמדד/);
}
assert.equal(engineCostLabel(MEASURED, "fr", "short"), `≈ ${formatUsdPerMinute(0.061234, "fr")} / min`);
assert.equal(engineCostLabel(MEASURED, "fr", "compact"), `≈ ${formatUsdPerMinute(0.061234, "fr")} / min · mesuré`);
ok("short (the option): « ≈ {prix} / min »; compact (the list): « ≈ {prix} / min · mesuré »; no other kind says « mesuré »");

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
  // Two measured engines + a floor: EACH measured row carries ITS OWN sample; the paragraph carries none.
  const OTHER: EngineCost = { usdPerMinute: 0.09, source: "measured", calls: 1, minutes: 30, windowDays: 30 };
  const html = render({ "openai-default": MEASURED, "openai-2.1": FLOOR, gemini: FLOOR, xai: OTHER });
  const rowOf = (id: string) => {
    const i = html.indexOf(`data-engine-price="${id}"`);
    return i < 0 ? "" : text(html.slice(i, html.indexOf("</li>", i)));
  };
  assert.ok(rowOf("openai-default").includes("· mesuré") && rowOf("openai-default").includes("12 appels, 41,5 min"), `OpenAI: « mesuré » + its sample (${rowOf("openai-default")})`);
  assert.ok(rowOf("xai").includes("· mesuré") && rowOf("xai").includes("1 appel, 30 min"), `Grok: its OWN sample (${rowOf("xai")})`);
  assert.ok(!rowOf("xai").includes("12 appels"), "never another engine's sample");
  assert.ok(rowOf("gemini").length > 0 && !/mesuré|appel/.test(rowOf("gemini")), "a floor row: no « mesuré », no sample");
  const note = html.slice(html.indexOf("data-prices-note"), html.indexOf("</p>", html.indexOf("data-prices-note")));
  assert.ok(note.length > 0, "presence: the line rendered");
  assert.doesNotMatch(note, /data-measured-detail|\d+ appels?,/, "no sample in the paragraph");
  assert.match(text(note), /"mesuré" = vos appels réels/, "the paragraph still explains « mesuré »");
  // The select's options stay short (no « mesuré » in an <option>).
  const options = [...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]!);
  assert.ok(options.some((o) => o.includes("≈")) && !options.some((o) => /mesuré|appels/.test(o)), `options short: ${options.join(" | ")}`);
  ok("« Moteur vocal »: each measured row « · mesuré » + ITS sample; floor rows none; no sample in the paragraph; options short");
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

// ── 5. The banner: the line explains the product lines' costs too (#691 regression, PM 15/12) ──
{
  type P = Parameters<typeof shownProductCosts>[0][number];
  const row = (cost: unknown, language = "fr") => ({ language, resolved: { engine: "openai", model: "gpt-realtime-2.1", source: "product" }, costPerMinUsd: null, cost });
  const products = [
    { entry: "reception", product: "reception", ...row(MEASURED) },
    { entry: "sales", product: "sales", ...row(FLOOR), byLanguage: [row(FLOOR, "fr"), row(PUBLISHED, "he")] },
    { entry: "connect", product: "connect", resolved: null, costPerMinUsd: null },
  ] as unknown as P[];
  assert.deepEqual(shownProductCosts(products), [MEASURED, FLOOR, PUBLISHED], "each resolved row, per language; connect none");
  // The banner's options carry no cost (null) while its product lines show a floor: the line keeps « dès ≈ » + Finance.
  const note = pricesNote([null, null, ...shownProductCosts(products)], "fr");
  assert.equal(note.before, PRICES_NOTE.fr.before);
  assert.equal(note.finance, "Finance");
  assert.match(note.after, /"mesuré"/, "the measured product line is explained too");
  // Presence: without the product lines' costs the same options explain nothing (the regression).
  assert.equal(pricesNote([null, null], "fr").finance, null);
  ok("banner: the line explains every cost on screen (the product lines' too, per language); without them it would lose « dès ≈ »");
}

console.log(`admin-engine-measured: all assertions passed (${passed} groups)`);
