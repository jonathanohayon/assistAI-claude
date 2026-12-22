// V2: the vox public pages (landing "/", "/fonctionnement", "/tarifs").
//   - every page renders in fr and en inside the real vox root layout, with
//     one h1, its own title/description, noindex, and 404 off the vox site;
//   - launch gate 5: the copy holds no figure but the contract's limits, no
//     percentage, no measure word; the rendered pages neither;
//   - prices come from the one source (components/vox/pricing.ts over the
//     catalogue row in force): changing the source changes the page; a failed
//     read shows the placeholder, never a default amount;
//   - the pages never name the other two sites;
//   - the contract facts on the page are the code's;
//   - each rule is shown to fail on a mutant.
// Mock data only, no DB (a read is injected or fails). Run with:
//   npx tsx scripts/tests/vox-pages.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import StartPage, { generateMetadata as startMeta } from "../../app/vox-site/[locale]/aide/demarrer/page";
import HelpPage, { generateMetadata as helpMeta } from "../../app/vox-site/[locale]/aide/page";
import TermsPage, { generateMetadata as termsMeta } from "../../app/vox-site/[locale]/conditions/page";
import PrivacyPage, { generateMetadata as privacyMeta } from "../../app/vox-site/[locale]/confidentialite/page";
import LegalNoticePage, { generateMetadata as legalNoticeMeta } from "../../app/vox-site/[locale]/mentions-legales/page";
import HowPage, { generateMetadata as howMeta } from "../../app/vox-site/[locale]/fonctionnement/page";
import VoxRootLayout from "../../app/vox-site/[locale]/layout";
import { LegalContent, legalPage } from "../../app/vox-site/[locale]/legal-page";
import HomePage, { generateMetadata as homeMeta } from "../../app/vox-site/[locale]/page";
import { PAID_EXTRA_NUMBER_BUILT } from "../../lib/connectors/paid-extra-number";
import { extraAgentOrderable, loadVoxPricing, pricingDescriptionKey, voxOrdersOn } from "../../app/vox-site/[locale]/pricing-source";
import PricingPage, { generateMetadata as pricingMeta } from "../../app/vox-site/[locale]/tarifs/page";
import { VOX_CONTRACT, voxEnginePerAgent, VOX_HOLD_MS, VOX_LIMITS } from "../../components/vox/contract-facts";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { limitPosition, LimitRule } from "../../components/vox/LimitRule";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { formatVoxMoney, voxPricing, type VoxPricingRow } from "../../components/vox/pricing";
import { HowSection, PricingSection, PricingShortSection, SettingsSection } from "../../components/vox/sections";
import { Hero } from "../../components/vox/skin";
import { voxSupportHref } from "../../components/vox/support";
import { voxSupportEmail } from "../../lib/vox-support-email";
import { VOX_LEGAL, VOX_LEGAL_PAGES, VOX_LEGAL_TEXTS, voxLegalContent, voxLegalStrings, type VoxLegalPage, type VoxLegalTemplates } from "../../content/vox-legal";
import { VOX_LEGAL_CONFIG } from "../../lib/vox-legal-config";

const esc2 = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
import { DEFAULT_CONNECTOR_LIMITS } from "../../lib/connectors/limits";
import { TRIAL_DURATION_MS, TRIAL_MINUTES_INCLUDED } from "../../lib/trial";
import { TRIAL_COPY_VALUES } from "../../lib/trial-copy";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { EXAMPLE_TEST_MS, formatTestSeconds } from "../../components/vox/test-result";
import { WORKER_VOICE_BUDGET_MS } from "../../lib/tools/client-agent-help";
import { CLIENT_AGENT_TEST_BUDGET_MS } from "../../lib/tools/client-agent-test";
import { DEFAULT_PRODUCT_CATALOGUE, defaultProductCatalogue } from "../../lib/product-catalogue";
import { serializeCatalogueRow } from "../../lib/product-catalogue-row";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";
import { voxSources } from "./lib/vox-import-guard";
import { copyFigureOffenders, EDITABLE_HOLD, ENGINE_CHOICE_ON_KEYS, perAgentEngineClaim, typedPriceOffenders, withoutEngineChoiceOnKeys } from "./lib/vox-source-rules";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const params = (locale: string) => Promise.resolve({ locale });

function flatValues(o: unknown): string[] {
  if (typeof o === "string") return [o];
  if (typeof o !== "object" || o === null) return [];
  return Object.values(o).flatMap(flatValues);
}
/** The h1–h3 texts of a page that appear more than once (VP 14/12: no two headings alike on one vox page). */
function duplicateHeadings(html: string): string[] {
  const seen = new Map<string, number>();
  for (const m of html.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/g)) {
    const t = textOf(m[2]).trim().toLowerCase();
    if (t) seen.set(t, (seen.get(t) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([t]) => t);
}
/** Visible text of a page: tags out, entities decoded, code blocks out (they are the contract's sample). */
function textOf(html: string): string {
  return html
    .replace(/<pre[\s\S]*?<\/pre>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;| | /g, " ")
    .replace(/\s+/g, " ");
}
const OTHER_SITES = /aitamara|leads\.|\bleads site|réception|reception|centre d'appels|call cent(?:er|re)|outbound|appels sortants/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Does a vox page name another site? The ONE exception (VP 07/12): on the
 * three LEGAL pages, the publisher's name (VOX_LEGAL_CONFIG.publisherName) and
 * the site's own address « vox.aitamara.com » as the drafts write it, exactly
 * as many times as the legal text carries "aitamara"; anywhere else on vox, or
 * once more on a legal page, "aitamara" is an offence.
 */
function namesOtherSites(name: string, locale: VoxLocale, html: string): boolean {
  let rest = html;
  if ((VOX_LEGAL_PAGES as readonly string[]).includes(name)) {
    const text = VOX_LEGAL[name as VoxLegalPage][locale];
    let allowed = text ? (voxLegalStrings(text).join("\n").match(/aitamara/gi) ?? []).length : 0;
    const publisher = VOX_LEGAL_CONFIG.publisherName ? `|\\b${escapeRe(VOX_LEGAL_CONFIG.publisherName)}\\b` : "";
    rest = html.replace(new RegExp(`vox\\.aitamara\\.com${publisher}`, "g"), (m) => (allowed-- > 0 ? "" : m));
  }
  return OTHER_SITES.test(rest);
}
const isNotFound = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return false;
  } catch (e) {
    return String((e as { digest?: string })?.digest ?? e).includes("NEXT_HTTP_ERROR_FALLBACK;404") || String(e).includes("NEXT_NOT_FOUND");
  }
};

type Page = (p: { params: Promise<{ locale: string }> }) => Promise<unknown>;
const PAGES: { name: string; page: Page; meta: typeof homeMeta }[] = [
  { name: "home", page: HomePage, meta: homeMeta },
  { name: "how", page: HowPage, meta: howMeta },
  { name: "pricing", page: PricingPage, meta: pricingMeta },
  // V3: the developer help is held to the same page rules.
  { name: "help", page: HelpPage, meta: helpMeta },
  // V10: the non-developer start page; V11: the three legal shells.
  { name: "start", page: StartPage, meta: startMeta },
  { name: "legal", page: LegalNoticePage, meta: legalNoticeMeta },
  { name: "privacy", page: PrivacyPage, meta: privacyMeta },
  { name: "terms", page: TermsPage, meta: termsMeta },
];
const renderPage = async (page: Page, locale: string) =>
  renderToStaticMarkup((await VoxRootLayout({ children: (await page({ params: params(locale) })) as ReactElement, params: params(locale) })) as ReactElement);
const inIntl = (locale: VoxLocale, node: ReactNode) => renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node));
/** Every amount a page shows. With no price source (no DB here) a page shows none: no page is exempt. */
const amountsWithoutSource = (text: string) => text.match(/\d+(?:[.,]\d+)?\s?€|€\s?\d+(?:[.,]\d+)?/g) ?? [];

async function main() {
  // The "aitamara" exception is the legal pages' publisher only (mutants on mock HTML, no render).
  {
    // Since 10/12 the real legal and privacy texts name the publisher by the approved
    // sentences (no "aitamara" left in them): the allowance is 0 there, and one is an offence.
    const legalFr = voxLegalStrings(VOX_LEGAL.legal.fr!).join(" ");
    assert.ok(!namesOtherSites("legal", "fr", legalFr), "the legal text itself is allowed");
    assert.ok(namesOtherSites("legal", "fr", `${legalFr} <footer>aitamara</footer>`), "mutant caught: one more aitamara on a legal page");
    assert.ok(namesOtherSites("home", "fr", "<p>Édité par aitamara.</p>"), "mutant caught: aitamara on another vox page");
    assert.ok(namesOtherSites("help", "en", "see vox.aitamara.com"), "mutant caught: the address on a non-legal page");
  }
  // The support address is the VOX_SUPPORT_EMAIL env: unset for every render below but § 5's.
  delete process.env.VOX_SUPPORT_EMAIL;
  // ── 1. Copy: launch gate 5 and no typed price ────────────────────────────
  for (const l of VOX_LOCALES) {
    assert.deepEqual(copyFigureOffenders(l, flatValues(VOX_MESSAGES[l])), [], `${l}: the only figures in the copy are the contract's limits`);
    assert.deepEqual(typedPriceOffenders([{ file: `messages/vox/${l}.json`, src: JSON.stringify(VOX_MESSAGES[l]) }]), [], `${l}: no price in the copy`);
    assert.doesNotMatch(JSON.stringify(VOX_MESSAGES[l]), OTHER_SITES, `${l}: the copy never names the other sites`);
  }
  const sources = voxSources(ROOT);
  assert.deepEqual(typedPriceOffenders(sources), [], "no price typed in a vox file");
  for (const s of sources) {
    // The amounts of the catalogue defaults never appear as literals in vox code.
    if (/\.(tsx?|css)$/.test(s.file)) assert.doesNotMatch(s.src.replace(/\/\/.*$/gm, ""), /\b(?:49|19|39|79|0\.39)\b(?!\s*(?:px|rem|em|%|ch|fr))/, `${s.file}: a catalogue amount typed in`);
  }
  // Mutants: each one is caught.
  for (const bad of ["Votre agent répond en 0,84 s.", "p50 du temps de réponse", "sous 48 heures", "85 % des appels", "en 300 ms", "1 204 tours", "médiane du tour"]) {
    assert.ok(copyFigureOffenders("fr", [bad]).length >= 1, `figure mutant caught: ${bad}`);
  }
  for (const ok of ["phrase d'attente : 1,5 s", "limite : 2 s", "sous 2,5 s", "Jusqu'à {max} agents", "un workflow n8n", "HMAC-SHA256"]) {
    assert.deepEqual(copyFigureOffenders("fr", [ok]), [], `allowed: ${ok}`);
  }
  assert.ok(copyFigureOffenders("en", ["1,5 s"]).length === 1, "a French limit in English is caught");
  for (const bad of ['const p = "49 €";', "<p>€19</p>", "x = '79 ILS'"]) {
    assert.equal(typedPriceOffenders([{ file: "components/vox/X.tsx", src: bad }]).length, 1, `typed price mutant caught: ${bad}`);
  }

  // ── 2. The contract facts on the page are the code's ─────────────────────
  assert.equal(VOX_LIMITS.leadSeconds, CLIENT_AGENT_TEST_BUDGET_MS / 1000);
  assert.equal(VOX_LIMITS.voiceSeconds, WORKER_VOICE_BUDGET_MS / 1000);
  // The worker's src/stall-gate.ts:9 STALL_AFTER_MS = 1500 (pinned here: the worker is not importable).
  assert.equal(VOX_HOLD_MS, 1500, "the holding line delay = the worker's");
  assert.equal(VOX_LIMITS.holdSeconds, VOX_HOLD_MS / 1000);
  // The holding line's TEXT is fixed per call language (worker agent-webhook.ts:38):
  // no copy may present it as a setting, and its settings row reads "fixe".
  const EDITABLE = EDITABLE_HOLD;
  for (const l of VOX_LOCALES) {
    const S = VOX_MESSAGES[l].Vox.settings;
    for (const v of [S.hold, S.holdValue, S.holdNote, VOX_MESSAGES[l].Vox.limits.hold, VOX_MESSAGES[l].Vox.help.limits.body]) assert.doesNotMatch(v, EDITABLE, `${l}: the holding line is not editable: ${v}`);
    const holdRow = inIntl(l, h(SettingsSection, { locale: l, n: 1, tabl: 1 })).match(/<tr><td class="vx-spec__ref">R5<\/td>[\s\S]*?<\/tr>/)?.[0] ?? "";
    assert.ok(holdRow.includes(S.hold.replace(/'/g, "&#x27;")), `${l}: R5 is the holding line`);
    assert.match(holdRow, new RegExp(`<td class="vx-spec__m"><span class="vx-tag" data-fixed-tag="">${S.fixed}</span></td></tr>$`), `${l}: R5 reads fixed (the kit's neutral tag)`);
  }
  // Mutants: the old copy is caught.
  for (const bad of ["votre texte", "your text", "le texte est modifiable", "réglable : le texte"]) assert.match(bad, EDITABLE, `editable mutant caught: ${bad}`);
  // No input for the holding line in any vox component (specimens included).
  for (const s of sources) assert.doesNotMatch(s.src, /hold(?:ing)?[-_ ]?(?:phrase|line)[^\n]*<(?:input|textarea|Input|Field)\b|<(?:input|textarea|Input|Field)\b[^\n]*hold/i, `${s.file}: no holding-line input`);
  const parse = (v: string) => Number(v.replace(/\s+s$/, "").replace(",", "."));
  for (const l of VOX_LOCALES) {
    const L = VOX_MESSAGES[l].Vox.limits;
    assert.deepEqual([parse(L.holdValue), parse(L.voiceValue), parse(L.leadValue)], [VOX_LIMITS.holdSeconds, VOX_LIMITS.voiceSeconds, VOX_LIMITS.leadSeconds], `${l}: copy limits = code limits`);
    const fields = VOX_MESSAGES[l].Vox.contract.fields as Record<string, unknown>;
    for (const f of VOX_CONTRACT.fields) assert.ok(f in fields, `${l}: copy for request field ${f}`);
    assert.deepEqual(Object.keys(fields).sort(), [...VOX_CONTRACT.fields, "signature"].sort(), `${l}: no copy for a field the request does not send`);
  }
  assert.equal(limitPosition(1.5, 2.5), 60);
  assert.equal(limitPosition(2, 2.5), 80);
  assert.equal(limitPosition(9, 2.5), 100);
  assert.equal(limitPosition(1, 0), 0);
  const rule = renderToStaticMarkup(
    h(LimitRule, {
      marks: [
        { kind: "start", at: 0, value: "0", label: "a" },
        { kind: "hold", at: 1.5, value: "1,5 s", label: "b" },
        { kind: "voice", at: 2, value: "2 s", label: "c" },
        { kind: "lead", at: 2.5, value: "2,5 s", label: "d" },
      ],
    }),
  );
  // J2: the motion hooks (data-vx-*), the canvas and the cursor laid over the track (invisible at rest).
  assert.match(
    rule,
    /<div class="vx-rule" data-vx-limits=""><div class="vx-rule__track" dir="ltr" aria-hidden="true"><span class="vx-rule__hold" style="inset-inline-start:60%" data-vx-hold="" data-vx-at="1.5"><\/span><span class="vx-rule__mark vx-rule__mark--hold" style="inset-inline-start:60%" data-vx-mark="hold" data-vx-at="1.5"><\/span><span class="vx-rule__mark vx-rule__mark--voice" style="inset-inline-start:80%" data-vx-mark="voice" data-vx-at="2"><\/span><span class="vx-rule__mark vx-rule__mark--lead" style="inset-inline-start:100%" data-vx-mark="lead" data-vx-at="2.5"><\/span><canvas class="vx-rule__wave" data-vx-wave=""><\/canvas><span class="vx-rule__cur" data-vx-cursor=""><\/span><\/div><dl class="vx-rule__key">/,
  );

  // ── 3. The price source ──────────────────────────────────────────────────
  const row = (over: Partial<VoxPricingRow> = {}): VoxPricingRow => ({ catalogue: defaultProductCatalogue(), ...over });
  const d = voxPricing(row())!;
  const c = DEFAULT_PRODUCT_CATALOGUE.connect.EUR;
  assert.deepEqual(
    { base: d.base, minutes: d.minutes, overage: d.overagePerMin, max: d.maxAgents, currency: d.currency },
    { base: c.monthly, minutes: c.minutes, overage: c.overagePerMin, max: 5, currency: "EUR" },
    "defaults = the connect product + the paid connector limit",
  );
  assert.equal(d.extra, 19, "extra agent = the connectors' extra price (C1b default)");
  assert.deepEqual(d.ladder.map((r) => r.total), [0, 1, 2, 3, 4].map((k) => c.monthly + k * 19));
  assert.equal(voxPricing(null), null);
  // Through the loader: absent row → defaults; a stored row → its values; a failed read → null.
  const noop = () => {};
  assert.deepEqual(await loadVoxPricing({ read: async () => null, onInvalid: noop }), d);
  const cat = defaultProductCatalogue();
  cat.connect.EUR = { ...cat.connect.EUR, monthly: 57, minutes: 120, overagePerMin: 0.45 };
  const stored = serializeCatalogueRow(cat, undefined, { trial: 1, paid: 3 }, { EUR: 23, ILS: 90 });
  const m = (await loadVoxPricing({ read: async () => stored, onInvalid: noop }))!;
  assert.deepEqual({ base: m.base, extra: m.extra, minutes: m.minutes, max: m.maxAgents, totals: m.ladder.map((r) => r.total) }, { base: 57, extra: 23, minutes: 120, max: 3, totals: [57, 80, 103] });
  assert.equal(await loadVoxPricing({ read: async () => { throw new Error("db down"); }, onInvalid: noop }), null, "a failed read → placeholder");
  let invalid = 0;
  assert.deepEqual(await loadVoxPricing({ read: async () => "{not json", onInvalid: () => invalid++ }), d, "an invalid row → the defaults, flagged");
  assert.equal(invalid, 1);

  // Mutation: the page follows the source.
  for (const locale of VOX_LOCALES) {
    const before = inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: d, ordersOn: false, extraOrderable: false, supportEmail: null, supportUrl: null }));
    const after = inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: m, ordersOn: true, extraOrderable: false, supportEmail: null, supportUrl: null }));
    assert.ok(before.includes(formatVoxMoney(d.base, locale)) && before.includes(formatVoxMoney(d.extra, locale)), `${locale}: default prices shown`);
    assert.ok(after.includes(formatVoxMoney(57, locale)) && after.includes(formatVoxMoney(23, locale)) && after.includes(formatVoxMoney(0.45, locale)), `${locale}: changed source → changed page`);
    assert.ok(!after.includes(formatVoxMoney(d.base, locale)), `${locale}: the old base is gone`);
    // Included minutes are shared per account (VP), and their figure is the source's.
    const P = VOX_MESSAGES[locale].Vox.pricing;
    assert.match(P.minutesShared + P.minutesValue, locale === "fr" ? /partagées entre tous vos agents[\s\S]*partagées/ : /shared across all your agents[\s\S]*shared/, `${locale}: minutes are shared`);
    assert.ok(after.includes(P.minutesShared.replace("{minutes}", "120")) && before.includes(P.minutesShared.replace("{minutes}", String(d.minutes))), `${locale}: shared minutes follow the source`);
    assert.equal((after.match(/<tr>/g) ?? []).length, 1 + 3, `${locale}: ladder rows = header + max agents`);
    // Overage: stated as a charge ONLY when product orders are on; never "automatic".
    const overOn = textOf(after);
    const overOff = textOf(inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: m, ordersOn: false, extraOrderable: false, supportEmail: null, supportUrl: null })));
    const priceTxt = textOf(formatVoxMoney(0.45, locale));
    assert.ok(overOn.includes(P.overage.replace("{price}", priceTxt)), `${locale}: orders on → per-minute price, billed next period`);
    assert.ok(!overOn.includes(P.overageClosed), `${locale}: orders on → no closed line`);
    assert.ok(overOff.includes(P.overageClosed), `${locale}: orders off → agents stay reachable, we contact you`);
    assert.ok(!overOff.includes(priceTxt), `${locale}: orders off → no per-minute amount anywhere on the section`);
    assert.doesNotMatch(JSON.stringify(VOX_MESSAGES[locale].Vox), /automati/i, `${locale}: never an automatic charge`);
    // The table caption carries the "base / extra" line; the section has no heading of its own.
    assert.ok(overOn.includes(textOf(P.tableCaption.replace("{base}", formatVoxMoney(57, locale)).replace("{extra}", formatVoxMoney(23, locale)))), `${locale}: price line in the table caption`);
    assert.doesNotMatch(after, /<h[1-6][\s>]/, `${locale}: no heading in the full pricing section`);
    const none = inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: null, ordersOn: false, extraOrderable: false, supportEmail: null, supportUrl: null }));
    assert.ok(none.includes(VOX_MESSAGES[locale].Vox.pricing.unavailable), `${locale}: placeholder`);
    assert.doesNotMatch(textOf(none), /\d+(?:[.,]\d+)?\s?€|€\s?\d/, `${locale}: no amount when the read failed`);
    // J1 (F4): the three steps (address, test, number) beside the hands-free photo; mock values only.
    const how = inIntl(locale, h(HowSection, { locale, n: 1 }));
    const HW = VOX_MESSAGES[locale].Vox.how;
    assert.deepEqual([...how.matchAll(/<h3>([^<]*)<\/h3>/g)].map((x) => x[1].replace(/&#x27;/g, "'")), [HW.address.title, HW.test.title, HW.call.title], `${locale}: F4's three steps`);
    assert.ok(how.includes("+33 1 00 00 00 01") && how.includes("https://agent.example.test/voix"), `${locale}: mock number and address`);
    assert.match(how, /<picture class="vx-photo"><source type="image\/avif" srcSet="\/vox\/handsfree-640\.avif 640w, \/vox\/handsfree-1280\.avif 1280w"/, `${locale}: the hands-free photo`);
  }
  assert.equal(formatVoxMoney(49, "fr").replace(/\s/g, " "), "49 €");
  assert.equal(formatVoxMoney(0.39, "en"), "€0.39");

  // ── 4. Every page, fr and en, in the real vox shell ──────────────────────
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const titles = new Set<string>();
  for (const { name, page, meta } of PAGES) {
    for (const locale of VOX_LOCALES) {
      const html = await renderPage(page, locale);
      const text = textOf(html);
      assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1, `${name} ${locale}: one h1`);
      assert.deepEqual(duplicateHeadings(html), [], `${name} ${locale}: no two headings (h1–h3) with the same text`);
      assert.match(html, new RegExp(`^<html lang="${locale}" dir="ltr" data-site="vox"`), `${name} ${locale}: vox root`);
      assert.doesNotMatch(html, /MISSING_MESSAGE|Vox\.[a-z]+\.[a-zA-Z.]+/, `${name} ${locale}: no missing message`);
      assert.ok(!namesOtherSites(name, locale, html), `${name} ${locale}: never names the other sites (legal pages: the publisher only)`);
      assert.doesNotMatch(text, /\b(?:ms|p50|p95)\b|%/, `${name} ${locale}: no measured figure`);
      const secs = [...new Set([...text.matchAll(/\d+(?:[.,]\d+)?\s?s\b/g)].map((x) => x[0]))].sort();
      // V10: /aide also shows the test's EXAMPLE time ("par exemple", help.test.pass), built by the screens' formatter.
      const example = name === "help" ? [formatTestSeconds(EXAMPLE_TEST_MS, locale)!.replace(/\s/g, " ")] : [];
      for (const s of secs) assert.ok([...(locale === "fr" ? ["1,5 s", "2 s", "2,5 s"] : ["1.5 s", "2 s", "2.5 s"]), ...example].includes(s.replace(/\s/g, " ")), `${name} ${locale}: duration ${s} is not a limit`);
      // No DB in this test: the pages show the price placeholder, never a default amount. No exception:
      // the terms read the same price source as /tarifs (their § 4 says « unavailable » here).
      assert.deepEqual(amountsWithoutSource(text), [], `${name} ${locale}: no amount without the source`);
      // CTAs: sign-up and sign-in paths (V4).
      assert.ok(html.includes(`href="/${locale}/inscription"`), `${name} ${locale}: sign-up CTA`);
      const md = await meta({ params: params(locale) });
      assert.deepEqual(md.robots, { index: false, follow: false }, `${name} ${locale}: noindex`);
      assert.ok(typeof md.title === "string" && typeof md.description === "string" && md.description.length > 40, `${name} ${locale}: title + description`);
      titles.add(`${locale}:${md.title}`);
    }
  }
  assert.equal(titles.size, PAGES.length * VOX_LOCALES.length, "every page has its own title per locale");
  // Mutants: a planted duplicate heading, and the old contract section title (= the /fonctionnement h1), are RED.
  {
    const how = await renderPage(HowPage, "fr");
    const h1 = textOf(/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(how)![1]).trim();
    assert.equal(h1, "Un POST signé, un JSON en retour", "the /fonctionnement h1 stays (VP 14/12)");
    assert.deepEqual(duplicateHeadings(how.replace("</main>", "<h3>Le contrat</h3></main>")), ["le contrat"], "mutant: a planted duplicate h3");
    const oldTitle = how.replace(/(<h2 [^>]*>)\s*Le contrat\s*(<\/h2>)/, `$1${h1}$2`);
    assert.notEqual(oldTitle, how, "the contract section's h2 is found");
    assert.deepEqual(duplicateHeadings(oldTitle), [h1.toLowerCase()], "mutant: the contract section titled like the h1");
  }
  // The terms ROUTE reads the /tarifs price source: a mock catalogue with OTHER prices (59 € / 23 €)
  // and a mock trial (9 days / 37 minutes) → its § 3 / § 4 show those; the source failing → /tarifs' sentence, no amount.
  {
    const cat = defaultProductCatalogue();
    cat.connect.EUR = { ...cat.connect.EUR, monthly: 59 };
    const stored = serializeCatalogueRow(cat, undefined, undefined, { EUR: 23, ILS: 91 });
    const fromSource = async () => {
      const p = (await loadVoxPricing({ read: async () => stored, onInvalid: () => {} }))!;
      return { ...p, trial: { ...p.trial, days: 9, minutes: 37 } };
    };
    const down = () => loadVoxPricing({ read: async () => { throw new Error("db down"); }, onInvalid: () => {} });
    for (const locale of VOX_LOCALES) {
      const ok = textOf(await renderPage(legalPage("terms", fromSource), locale)).replace(/\s/g, " ");
      const money = (n: number) => formatVoxMoney(n, locale).replace(/\s/g, " ");
      assert.deepEqual(amountsWithoutSource(ok).map((m) => m.replace(/\s/g, " ")).sort(), [money(59), money(23)].sort(), `terms ${locale}: the source's amounts`);
      assert.ok(ok.includes(locale === "fr" ? "Un essai de 9 jours ou de 37 minutes d" : "A trial of 9 days or 37 call minutes"), `terms ${locale}: the source's trial`);
      assert.ok(ok.includes(locale === "fr" ? `${money(59)} par mois pour le premier agent` : `${money(59)} per month for the first agent`), `terms ${locale}: § 4 base`);
      assert.ok(!ok.includes(VOX_MESSAGES[locale].Vox.pricing.unavailable), `terms ${locale}: no « unavailable » with a source`);
      const off = textOf(await renderPage(legalPage("terms", down), locale));
      assert.deepEqual(amountsWithoutSource(off), [], `terms ${locale}: source down → no amount`);
      assert.ok(off.includes(VOX_MESSAGES[locale].Vox.pricing.unavailable), `terms ${locale}: source down → /tarifs' « unavailable » sentence`);
      // The default route (no DB here) is that same failed read.
      assert.ok(textOf(await renderPage(TermsPage, locale)).includes(VOX_MESSAGES[locale].Vox.pricing.unavailable), `terms ${locale}: no DB → « unavailable »`);
    }
    // Mutant: a typed « 49 € » back in the terms' content → the guard (no exception any more) catches it.
    const typed: VoxLegalTemplates = {
      ...VOX_LEGAL_TEXTS,
      terms: { ...VOX_LEGAL_TEXTS.terms, fr: (f, p) => ({ sections: [...VOX_LEGAL_TEXTS.terms.fr(f, p).sections, { paragraphs: ["49 € par mois pour le premier agent et son numéro."] }] }) },
    };
    const mutant = textOf(inIntl("fr", h(LegalContent, { locale: "fr", page: "terms", content: voxLegalContent(VOX_LEGAL_CONFIG, typed, null) })));
    assert.equal(amountsWithoutSource(mutant).length, 1, "mutant caught: a typed 49 € on the terms");
  }
  // Landing (direction C, 14/12): the hero (try card + photo), the feature
  // grid, the three steps (VP 14/12); the developer material lower, each
  // section SHORT (the full ones live on the sub-pages).
  const home = await renderPage(HomePage, "fr");
  const ids = [...home.matchAll(/<section[^>]*\bid="([a-z]+)"/g)].map((x) => x[1]);
  assert.deepEqual(ids, ["inclus", "fonctionnement", "technologie", "contrat", "tarifs"], "landing sections");
  assert.match(
    home,
    /<h1 id="vx-hero-title" class="vx-hero__h1"><span class="vx-line" data-vx-line="0">Un numéro<\/span> <span class="vx-line" data-vx-line="1">et une voix humaine<\/span> <span class="vx-line vx-hero-c__accent" data-vx-line="2">pour vos agents IA\.<\/span><\/h1>/,
  );
  assert.match(home, /<p class="vx-sec__n"><b>§ 3<\/b>Pour les développeurs<\/p>/, "the developer material sits under « Pour les développeurs »");
  assert.ok(!home.includes('href="#technologie"'), "22/12: « Pour les développeurs » left the hero");
  assert.ok(home.indexOf("vx-hero") < home.indexOf('id="technologie"') && home.indexOf('id="tarifs"') < home.indexOf("vx-end"), "hero first, end band last");
  assert.ok(home.includes('href="/fr/fonctionnement#contrat"') && home.includes('href="/fr/tarifs"') && home.includes('href="/fr/fonctionnement"'), "landing links to the full sections");
  // The feature grid's POST / JSON card is a two-line picture, not the sample:
  // it carries neither the signature header nor the example address.
  const featCode = home.match(/<pre class="vx-feat__ill vx-feat__code"[\s\S]*?<\/pre>/)?.[0] ?? "";
  assert.ok(featCode, "the feature grid's code picture");
  assert.ok(!featCode.includes(VOX_CONTRACT.header) && !featCode.includes(VOX_CONTRACT.exampleUrl), "the picture is not the contract sample");
  assert.doesNotMatch(home.replace(featCode, ""), /<pre/, "the landing carries no contract sample (it is on /fonctionnement)");
  const how = await renderPage(HowPage, "en");
  assert.deepEqual([...how.matchAll(/<section[^>]*\bid="([a-z]+)"/g)].map((x) => x[1]), ["reglages", "roles", "contrat", "delais"]);
  const pricing = await renderPage(PricingPage, "en");
  assert.deepEqual([...pricing.matchAll(/<section[^>]*\bid="([a-z]+)"/g)].map((x) => x[1]), ["tarifs"]);
  for (const page of [how, pricing]) assert.doesNotMatch(page, /vx-end/, "the end band is the landing's only");
  // The request sample is the code's (field names, header, mock url).
  for (const f of [...VOX_CONTRACT.fields, VOX_CONTRACT.header, VOX_CONTRACT.exampleUrl]) assert.ok(how.includes(f), `contract sample shows ${f}`);

  // ── 5. No section body rendered verbatim on two pages ────────────────────
  // Every text block (paragraph, list item, cell, definition, code) of <main>,
  // shell and headings aside. Pages are rendered once without the price source
  // (placeholder) and once section by section WITH it (trial and price lines).
  const blocks = (html: string) => {
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    return new Set(
      [...main.matchAll(/<(p|li|td|dd|pre|figcaption)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => textOf(m[2]).trim()).filter((s) => s.length >= 40),
    );
  };
  const shared = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x));
  for (const locale of VOX_LOCALES) {
    const [hm, hw, pr, ad, st] = await Promise.all([
      renderPage(HomePage, locale),
      renderPage(HowPage, locale),
      renderPage(PricingPage, locale),
      renderPage(HelpPage, locale),
      renderPage(StartPage, locale),
    ]);
    const [H, W, P, A, S] = [blocks(hm), blocks(hw), blocks(pr), blocks(ad), blocks(st)];
    assert.ok(H.size > 10 && W.size > 10 && P.size >= 1 && A.size > 10 && S.size > 5, `${locale}: the duplication check sees the blocks`);
    assert.deepEqual(
      [...shared(H, W), ...shared(H, P), ...shared(W, P), ...shared(A, H), ...shared(A, W), ...shared(A, P), ...[H, W, P, A].flatMap((x) => shared(S, x))],
      [],
      `${locale}: no block on two pages`,
    );
    // V10, VP 13/12: the start page's only code is the two sample servers (Node, Python: /aide § 6 points
    // there, it holds no copy), and it links to the developer help.
    const stMain = st.slice(st.indexOf("<main"), st.indexOf("</main>"));
    assert.equal((stMain.match(/<pre\b/g) ?? []).length, 2, `${locale}: two code blocks on the start page`);
    assert.ok(stMain.includes('data-sample="node"') && stMain.includes('data-sample="python"'), `${locale}: they are the two sample servers`);
    assert.ok(!ad.includes('aria-label="server.mjs"'), `${locale}: /aide no longer repeats the Node server`);
    assert.ok(st.includes(`href="/${locale}/aide"`) && ad.includes(`href="/${locale}/aide/demarrer"`), `${locale}: start ↔ help links`);
    // VP 05/12: no « écrivez-nous » without an address (the VOX_SUPPORT_EMAIL env unset here; § 5 sets it).
    assert.equal(voxSupportEmail(), null, "the env is unset for these renders");
    for (const [name, html] of [["/aide/demarrer", st], ["/aide", ad]] as const) {
      const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
      assert.doesNotMatch(main, /[ée]crivez-nous|write to us/i, `${locale} ${name}: no « écrivez-nous » without an address`);
      assert.doesNotMatch(main, /mailto:/, `${locale} ${name}: no mailto without an address`);
    }
    assert.ok(!st.includes("data-ask-us"), `${locale}: the account / service clause is absent while unset`);
    const withPrice = (node: ReactNode) => blocks(`<main>${inIntl(locale, node)}</main>`);
    const landingPriced = withPrice([h(Hero, { key: 1, locale, pricing: d }), h(PricingShortSection, { key: 2, locale, n: 4, pricing: d, extraOrderable: false })]);
    const tarifsPriced = withPrice(h(PricingSection, { locale, tabl: 1, pricing: d, ordersOn: false, extraOrderable: false, supportEmail: null, supportUrl: null }));
    assert.deepEqual(shared(landingPriced, tarifsPriced), [], `${locale}: priced landing and /tarifs share no block`);
  }
  // The checker itself catches a duplicated block.
  assert.equal(shared(new Set(["a long enough paragraph that repeats itself on two pages"]), new Set(["a long enough paragraph that repeats itself on two pages"])).length, 1);

  // ── 5b. Engine: per account while VOX_ENGINE_CHOICE is off (M3); the copy flips WITH the switch ──
  const perAgentEngine = perAgentEngineClaim;
  // The ONE reader: unset / anything but "on" = off.
  assert.deepEqual(["on", " ON ", "off", "", undefined, "yes", "admin"].map((v) => voxEnginePerAgent({ VOX_ENGINE_CHOICE: v })), [true, true, false, false, false, false, false]);
  assert.equal(voxEnginePerAgent({}), false, "off by default: a connector's engine follows the account");
  const prevSwitch = process.env.VOX_ENGINE_CHOICE;
  for (const l of VOX_LOCALES) {
    // Off: no message but the switch-on keys claims a per-agent engine.
    const offenders = flatValues(withoutEngineChoiceOnKeys(VOX_MESSAGES[l])).filter(perAgentEngine);
    assert.deepEqual(offenders, [], `${l}: no per-agent engine claim outside the switch-on keys`);
    const S = VOX_MESSAGES[l].Vox.settings;
    const row4 = (html: string) => html.match(/<tr><td class="vx-spec__ref">R4<\/td>[\s\S]*?<\/tr>/)?.[0] ?? "";
    // Off (the env unset; the section reads the ONE reader at render time).
    delete process.env.VOX_ENGINE_CHOICE;
    const R4 = row4(inIntl(l, h(SettingsSection, { locale: l, n: 1, tabl: 1 })));
    assert.ok(R4.includes(`>${VOX_MESSAGES[l].Vox.settings.perAccount}</td></tr>`), `${l}: R4 engine reads per account`);
    assert.ok(R4.includes(esc2(S.engineNote)) && !R4.includes(esc2(S.engineNoteChoice)), `${l}: off → the « one engine per account » note`);
    // On: per agent, the switch-on note, never the « same for every agent » one.
    process.env.VOX_ENGINE_CHOICE = "on";
    const R4on = row4(inIntl(l, h(SettingsSection, { locale: l, n: 1, tabl: 1 })));
    assert.ok(R4on.includes(`>${S.perAgent}</td></tr>`), `${l}: on → R4 engine reads per agent`);
    assert.ok(R4on.includes(esc2(S.engineNoteChoice)) && !R4on.includes(esc2(S.engineNote)), `${l}: on → the per-agent note only`);
    // The VP's wording (08/12), verbatim.
    assert.equal(
      S.engineNoteChoice,
      l === "fr"
        ? "Le moteur vocal se choisit pour chaque agent, dans « Voix et style ». Par défaut, un agent suit le moteur du compte."
        : "The voice engine is chosen per agent, in 'Voice and style'. By default, an agent follows the account's engine.",
      `${l}: the approved settings-row wording`,
    );
    assert.ok(VOX_MESSAGES[l].Vox.tech.intro.includes(l === "fr" ? "La voix se choisit agent par agent." : "The voice is chosen agent by agent."), `${l}: the voice is per agent`);
  }
  if (prevSwitch === undefined) delete process.env.VOX_ENGINE_CHOICE;
  else process.env.VOX_ENGINE_CHOICE = prevSwitch;
  assert.equal(ENGINE_CHOICE_ON_KEYS.length, 2, "the switch-on keys: the settings note and the wizard help (the agent hint is not flipped)");
  // No VP placeholder left anywhere in the sources or the messages.
  {
    const PLACEHOLDER = /\[VP à valider\]|\[VP to approve\]/;
    const offenders: string[] = [];
    const scan = (dir: string) => {
      for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name.startsWith(".")) continue;
        const rel = path.join(dir, e.name);
        if (e.isDirectory()) scan(rel);
        else if (/\.(tsx?|json|mjs)$/.test(e.name) && PLACEHOLDER.test(readFileSync(path.join(ROOT, rel), "utf8"))) offenders.push(rel);
      }
    };
    for (const d of ["messages", "components", "app", "lib"]) scan(d);
    assert.deepEqual(offenders, [], "no « [VP à valider] » / [VP to approve] placeholder remains");
    assert.ok(PLACEHOLDER.test("x [VP à valider] y") && PLACEHOLDER.test("[VP to approve] z"), "placeholder matcher sanity");
  }
  for (const bad of ["Le moteur se choisit agent par agent, parmi plusieurs fournisseurs temps réel.", "voix à voix, au choix par agent — moteur", "The engine is chosen agent by agent.", "One engine per agent"]) {
    assert.ok(perAgentEngine(bad), `engine mutant caught: ${bad}`);
  }
  assert.ok(!perAgentEngine("La voix se choisit agent par agent.") && !perAgentEngine("moteur vocal temps réel, de voix à voix"), "the true wording passes");
  // The product-orders decision → the boolean (env name never reaches the page).
  assert.deepEqual(["on", "ON ", "off", "admin", "", undefined, "yes"].map((v) => voxOrdersOn({ PRODUCT_ORDERS: v })), [true, true, false, false, false, false, false]);
  // An extra agent WITH its number: orders open AND the paid extra number built (one condition, tag + description).
  for (const [orders, built, want] of [["on", false, false], ["on", true, true], [undefined, false, false], [undefined, true, false], ["admin", true, false]] as const) {
    const can = extraAgentOrderable({ PRODUCT_ORDERS: orders }, built);
    assert.equal(can, want, `orders ${orders}, built ${built} → orderable ${want}`);
    for (const locale of VOX_LOCALES) {
      const V = VOX_MESSAGES[locale].Vox;
      const tag = `<span class="vx-feat__badge vx-soon" data-vx-soon="">${V.home.features.meeting.badge}</span>`;
      const home = inIntl(locale, h(PricingShortSection, { locale, n: 4, pricing: d, extraOrderable: can }));
      const tarifs = inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: d, ordersOn: orders === "on", extraOrderable: can, supportEmail: null, supportUrl: null }));
      const title = home.match(/<h2[\s\S]*?<\/h2>/)![0];
      const what = `${locale}, orders ${orders}, built ${built}`;
      assert.equal(/<span class="vx-nowrap">[^\s<]+ <span class="vx-feat__badge[^>]*>[^<]+<\/span><\/span><\/h2>$/.test(title), !want, `${what}: the home title's tag, on the line of the title's last word`);
      assert.equal(home.split(tag).length - 1, want ? 0 : 2, `${what}: home = the title + the extra-agent sentence`);
      assert.equal(tarifs.split(tag).length - 1, want ? 0 : 1, `${what}: /tarifs = the ladder's sentence`);
      assert.ok(!textOf(home).includes("soon>") && textOf(home).includes(formatVoxMoney(d.extra, locale).replace(/\s/g, " ")) , `${what}: presence control: the 19 € is there`);
      const desc = (pricingDescriptionKey(can) === "pages.pricing.description" ? V.pages.pricing.description : V.pages.pricing.descriptionClosed) as string;
      assert.equal(/suppl[ée]mentaire|additional/i.test(desc), want, `${what}: the description names an extra agent only when it can be ordered`);
    }
  }
  assert.equal(PAID_EXTRA_NUMBER_BUILT, false, "not built yet: flip it only with the paid purchase itself");
  assert.match(readFileSync(path.join(ROOT, "lib/connectors/numbers.ts"), "utf8"), /if \(!PAID_EXTRA_NUMBER_BUILT && [^\n]*\n\s*throw new Stop\(no\(409, \{ error: "extra_number_unavailable" \}\)\);/, "the refusal reads the same constant");
  const tarifsSrc = readFileSync(path.join(ROOT, "app/vox-site/[locale]/tarifs/page.tsx"), "utf8") + readFileSync(path.join(ROOT, "components/vox/sections.tsx"), "utf8");
  assert.doesNotMatch(tarifsSrc, /PRODUCT_ORDERS/, "the env name stays server-side in pricing-source");

  // ── 6. Trial, activation, hosting, monthly only ──────────────────────────
  for (const locale of VOX_LOCALES) {
    const V = VOX_MESSAGES[locale].Vox;
    // Trial figures come from lib/trial.ts (via TRIAL_COPY_VALUES) and the catalogue's trial connector limit.
    assert.deepEqual(d.trial, { days: Math.round(TRIAL_DURATION_MS / 86_400_000), minutes: TRIAL_MINUTES_INCLUDED, agents: DEFAULT_CONNECTOR_LIMITS.trial });
    const heroOf = (p: typeof d) => textOf(inIntl(locale, h(Hero, { locale, pricing: p })));
    const tarifsOf = (p: typeof d) => textOf(inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: p, ordersOn: false, extraOrderable: false, supportEmail: null, supportUrl: null })));
    // Jonathan 16/12: the trial includes 2 agents (the default limit) and ONE number (never « each with its number »).
    const word =
      locale === "fr"
        ? { d: "jours", m: "minutes", two: "2 agents et un numéro", one: "1 agent avec son numéro", each: "chacun avec son numéro", card: /sans carte|pas de carte/ }
        : { d: "days", m: "minutes", two: "2 agents and one number", one: "1 agent with its number", each: "each with its number", card: /no card/ };
    const trialStated = (text: string, agents: string) =>
      text.includes(`14 ${word.d}`) && new RegExp(`(?:^|\\D)100 (?:call )?${word.m}`).test(text.replace(/[^.]*(?:included each month|incluses chaque mois)[^.]*\./g, "")) && text.includes(agents) && word.card.test(text);
    for (const text of [heroOf(d), tarifsOf(d)]) {
      assert.ok(trialStated(text, word.two), `${locale}: trial stated (2 agents, one number)`);
      assert.ok(!text.includes(word.each), `${locale}: the trial never promises a number per agent`);
    }
    // Mutant: the old literal (1 agent) in place of the limit → the « 2 agents » check goes RED.
    const old = { ...d, trial: { ...d.trial, agents: 1 } };
    for (const text of [heroOf(old), tarifsOf(old)]) {
      assert.ok(!trialStated(text, word.two), `${locale}: mutant (agents: 1) caught`);
      assert.ok(text.includes(word.one), `${locale}: a limit of 1 still reads the singular`);
    }
    // Change each source → the copy changes.
    const t2 = { ...d, trial: { days: 21, minutes: 150, agents: 3 } };
    for (const text of [heroOf(t2), tarifsOf(t2)]) assert.ok(text.includes(`21 ${word.d}`) && new RegExp(`150 (?:call )?${word.m}`).test(text) && text.includes("3 agents"), `${locale}: trial follows its source`);
    const stored2 = serializeCatalogueRow(defaultProductCatalogue(), undefined, { trial: 3, paid: 5 }, undefined);
    assert.equal((await loadVoxPricing({ read: async () => stored2, onInvalid: noop }))!.trial.agents, 3, "trial agents = the stored connectorLimits.trial");
    const saved = TRIAL_COPY_VALUES.days;
    TRIAL_COPY_VALUES.days = 30;
    assert.equal(voxPricing(row())!.trial.days, 30, "trial days = TRIAL_COPY_VALUES (lib/trial.ts)");
    TRIAL_COPY_VALUES.days = saved;
    // Activation: vox's own sentence (reception's DashboardBilling.checkoutClosed says "write to us",
    // and vox may have no contact yet); a link only once a contact is set (WhatsApp, the address or both).
    const today = locale === "fr" ? "Le paiement en ligne ouvre bientôt." : "Online payment opens soon.";
    assert.equal(V.activate.text, today, `${locale}: activation line, word for word`);
    const reception = JSON.parse(readFileSync(path.join(ROOT, `messages/${locale}.json`), "utf8")).DashboardBilling.checkoutClosed;
    assert.equal(
      reception,
      locale === "fr" ? "Le paiement en ligne ouvre bientôt. Écrivez-nous pour activer votre offre." : "Online payment opens soon. Write to us to activate your plan.",
      `${locale}: reception's checkoutClosed is unchanged`,
    );
    assert.equal(V.activate.email, locale === "fr" ? "Nous écrire par e-mail" : "Email us");
    assert.doesNotMatch(V.activate.greeting + V.activate.text, OTHER_SITES);
    assert.match(V.activate.greeting, /Vox Tamara/, `${locale}: the greeting names Vox Tamara`);
    const full = inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: d, ordersOn: false, extraOrderable: false, supportEmail: null, supportUrl: null }));
    const actOf = (html: string) => textOf(html.slice(html.indexOf("data-activate")));
    assert.ok(full.includes(esc2(V.activate.text)) && !full.includes("data-support") && !full.includes("mailto:"), `${locale}: the sentence, no link while no address`);
    assert.doesNotMatch(actOf(full), /[ée]crivez|write to us/i, `${locale}: no "écrivez-nous" while no address`);
    assert.ok(!textOf(full).includes(textOf(reception)), `${locale}: the pricing page no longer shows checkoutClosed`);
    const mailed = inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: d, ordersOn: false, extraOrderable: false, supportEmail: "help@example.test", supportUrl: null }));
    assert.ok(mailed.includes(`href="${esc2(`mailto:help@example.test?subject=${encodeURIComponent(V.activate.greeting)}`)}"`), `${locale}: an address set → the mailto`);
    assert.ok(actOf(mailed).includes(`${today} ${V.activate.ask} ${V.activate.write}`), `${locale}: an address set → « ${today} ${V.activate.ask} ${V.activate.write} »`);
    assert.ok(!mailed.includes("wa.me"), `${locale}: no WhatsApp link without a number`);
    // WhatsApp only / both (mock number): the link with the vox greeting, the sentence around it true.
    const WA = "15550000000";
    const waHref = `https://wa.me/${WA}?text=${encodeURIComponent(V.activate.waGreeting)}`;
    const waOnly = inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: d, ordersOn: false, extraOrderable: false, supportEmail: null, supportUrl: waHref }));
    assert.ok(waOnly.includes(`href="${esc2(waHref)}"`) && waOnly.includes('target="_blank"'), `${locale}: a number set → the WhatsApp link`);
    assert.ok(!waOnly.includes("mailto:"), `${locale}: WhatsApp only → no mailto`);
    assert.ok(actOf(waOnly).includes(`${today} ${V.activate.ask} ${V.activate.whatsapp}`), `${locale}: « ${today} ${V.activate.ask} ${V.activate.whatsapp} »`);
    const both = inIntl(locale, h(PricingSection, { locale, tabl: 1, pricing: d, ordersOn: false, extraOrderable: false, supportEmail: "help@example.test", supportUrl: waHref }));
    assert.ok(both.includes(`href="${esc2(waHref)}"`) && both.includes("mailto:help@example.test"), `${locale}: both links`);
    assert.ok(actOf(both).includes(`${today} ${V.activate.ask} ${V.activate.whatsapp} · ${V.activate.email}`), `${locale}: « ${V.activate.whatsapp} · ${V.activate.email} »`);
    assert.match(V.activate.waGreeting, /Vox Tamara/, `${locale}: the WhatsApp greeting names Vox Tamara`);
    assert.doesNotMatch(V.activate.waGreeting, /aitamara/i, `${locale}: never aitamara`);
    // Hosting: the exact allowed sentence, nothing stronger anywhere.
    assert.equal(V.tech.hosting, locale === "fr" ? "Nos serveurs et notre base de données sont hébergés en Europe (Pays-Bas)." : "Our servers and our database are hosted in Europe (the Netherlands).");
    const all = JSON.stringify(V);
    assert.equal(all.split(/Europe/).length - 1, 1, `${locale}: Europe is named once, in the hosting sentence`);
    assert.doesNotMatch(all, /rest(?:e|ent) en Europe|stays? in Europe|remain[s]? in Europe|données vocales|voice data|audio data|appels? (?:sont )?hébergés|calls? (?:are )?hosted|en Europe de bout en bout|end-to-end in Europe/i, `${locale}: no stronger hosting claim`);
    // Monthly only: no yearly price while online payment is closed.
    for (const text of [tarifsOf(d), heroOf(d), textOf(inIntl(locale, h(PricingShortSection, { locale, n: 4, pricing: d, extraOrderable: false })))]) {
      assert.doesNotMatch(text, /par an\b|annuel|\/an\b|per year|yearly|annual|\/yr/i, `${locale}: monthly only`);
      assert.ok(!text.includes(formatVoxMoney(DEFAULT_PRODUCT_CATALOGUE.connect.EUR.annual, locale)), `${locale}: no yearly amount`);
    }
  }
  // Mutants for the hosting rules.
  for (const bad of ["Vos appels restent en Europe.", "Calls stay in Europe.", "Vos données vocales sont hébergées en Europe."]) {
    assert.match(bad, /rest(?:e|ent) en Europe|stays? in Europe|données vocales/i, `hosting mutant caught: ${bad}`);
  }
  // The vox support link: an e-mail only, and only once an address is set.
  assert.equal(voxSupportHref("x", null), null, "null address → no link");
  assert.equal(voxSupportHref("Bonjour, j'ai une question sur Vox Tamara.", "help@example.test"), "mailto:help@example.test?subject=Bonjour%2C%20j'ai%20une%20question%20sur%20Vox%20Tamara.");
  // WhatsApp on vox (VP 07/12): ONLY the support link, built on the server by
  // lib/support-contact.ts (the one builder) and handed down by the pages. No
  // wa.me literal in vox code or copy; the word only in the support keys.
  {
    const { readdirSync } = await import("node:fs");
    const files = [
      ...["app/vox-site", "components/vox"].flatMap((d) =>
        readdirSync(path.join(ROOT, d), { recursive: true, withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => path.join(e.parentPath ?? e.path, e.name)),
      ),
      path.join(ROOT, "messages/vox/fr.json"),
      path.join(ROOT, "messages/vox/en.json"),
    ];
    for (const f of files) assert.doesNotMatch(readFileSync(f, "utf8"), /wa\.me/i, `${path.relative(ROOT, f)}: no wa.me literal on vox`);
    const builders = files.filter((f) => /\.tsx?$/.test(f) && /supportWhatsappUrl\(/.test(readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f)).sort();
    assert.deepEqual(
      builders,
      [
        "app/vox-site/[locale]/aide/demarrer/page.tsx",
        "app/vox-site/[locale]/aide/page.tsx",
        "app/vox-site/[locale]/compte/billing-source.ts",
        "app/vox-site/[locale]/compte/render.tsx",
        "app/vox-site/[locale]/legal-page.tsx",
        "app/vox-site/[locale]/tarifs/page.tsx",
      ],
      "only the server places ask lib/support-contact.ts for the link",
    );
    const WA_KEYS = /^(?:activate\.whatsapp|help\.test\.genericRepeat(?:Wa|Both)|start\.ask\.us(?:Wa|Both)|account\.wizard\.number\.wrongSiteWrite(?:Wa|Both))$/;
    const flatten = (o: unknown, p = ""): [string, string][] =>
      typeof o === "string" ? [[p, o]] : o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => flatten(v, p ? `${p}.${k}` : k)) : [];
    for (const l of VOX_LOCALES) {
      const off = flatten(VOX_MESSAGES[l].Vox).filter(([k, v]) => /whatsapp/i.test(v) && !WA_KEYS.test(k)).map(([k]) => k);
      assert.deepEqual(off, [], `${l}: WhatsApp only in the support keys`);
    }
  }
  // ── The support address is the VOX_SUPPORT_EMAIL env, read per request ──
  // Unset / invalid → exactly the unset render (no « écrivez-nous », no
  // mailto); set → the mailto on /tarifs (activation line), /aide (the
  // test's generic failure) and /aide/demarrer (the account clause).
  // The WhatsApp number (SUPPORT_WHATSAPP) is unset here; its block follows.
  const savedWa = { a: process.env.SUPPORT_WHATSAPP, b: process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP };
  delete process.env.SUPPORT_WHATSAPP;
  delete process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP;
  {
    const MAIL = "support@example.com";
    const SUPPORT_PAGES = [
      ["/tarifs", PricingPage, (l: VoxLocale) => VOX_MESSAGES[l].Vox.activate.greeting],
      ["/aide", HelpPage, (l: VoxLocale) => VOX_MESSAGES[l].Vox.start.ask.subject],
      ["/aide/demarrer", StartPage, (l: VoxLocale) => VOX_MESSAGES[l].Vox.start.ask.subject],
    ] as const;
    const mainOf = (html: string) => html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    setRequestHeaders({ [SITE_HEADER]: "vox" });
    for (const locale of VOX_LOCALES) {
      for (const [name, page, subject] of SUPPORT_PAGES) {
        delete process.env.VOX_SUPPORT_EMAIL;
        const unset = await renderPage(page, locale);
        assert.doesNotMatch(mainOf(unset), /mailto:|data-support|[ée]crivez-nous|write to us/i, `${locale} ${name}: unset → no mailto, no « écrivez-nous »`);
        for (const invalid of ["", "   ", "support", "a@b@example.com", "Support <support@example.com>", "mailto:support@example.com", "support@example.com, other@example.com"]) {
          process.env.VOX_SUPPORT_EMAIL = invalid;
          assert.equal(await renderPage(page, locale), unset, `${locale} ${name}: ${JSON.stringify(invalid)} renders exactly as unset`);
        }
        process.env.VOX_SUPPORT_EMAIL = `  ${MAIL} `;
        const set = await renderPage(page, locale);
        const href = `mailto:${MAIL}?subject=${encodeURIComponent(subject(locale))}`.replace(/'/g, "&#x27;");
        assert.ok(mainOf(set).includes(`href="${href}"`), `${locale} ${name}: set → the mailto (${href})`);
        assert.ok(!set.includes(`  ${MAIL}`), `${locale} ${name}: the address is trimmed`);
      }
    }
    delete process.env.VOX_SUPPORT_EMAIL;
  }
  console.log("  ✓ support address: the env, read per request; unset / invalid = no link, set = the mailto on /tarifs, /aide, /aide/demarrer");
  // ── The support WhatsApp number is the SUPPORT_WHATSAPP env, read per request ──
  // Unset / invalid → exactly the unset render; set (mock number) → the
  // WhatsApp link with the vox greeting on /tarifs, /aide, /aide/demarrer.
  {
    const WA = "15550000000";
    const pages = [
      ["/tarifs", PricingPage],
      ["/aide", HelpPage],
      ["/aide/demarrer", StartPage],
      // The legal pages' « Nous écrire » link (the terms carry none).
      ["legal", LegalNoticePage],
      ["privacy", PrivacyPage],
    ] as const;
    const mainOf = (html: string) => html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    setRequestHeaders({ [SITE_HEADER]: "vox" });
    delete process.env.VOX_SUPPORT_EMAIL;
    for (const locale of VOX_LOCALES) {
      const greeting = VOX_MESSAGES[locale].Vox.activate.waGreeting;
      for (const [name, page] of pages) {
        delete process.env.SUPPORT_WHATSAPP;
        const unset = await renderPage(page, locale);
        assert.doesNotMatch(mainOf(unset), /wa\.me|data-support-wa/, `${locale} ${name}: unset → no WhatsApp link`);
        for (const invalid of ["", "  ", "abc", "155500", "+1 555 000 0000"]) {
          process.env.SUPPORT_WHATSAPP = invalid;
          assert.equal(await renderPage(page, locale), unset, `${locale} ${name}: ${JSON.stringify(invalid)} renders exactly as unset`);
        }
        process.env.SUPPORT_WHATSAPP = ` +${WA} `;
        const set = mainOf(await renderPage(page, locale));
        const href = esc2(`https://wa.me/${WA}?text=${encodeURIComponent(greeting)}`);
        assert.ok(set.includes(`href="${href}"`), `${locale} ${name}: set → the WhatsApp link with the vox greeting`);
        assert.ok(!namesOtherSites(name, locale, set), `${locale} ${name}: never aitamara (legal pages: the publisher only)`);
        assert.doesNotMatch(set, /mailto:/, `${locale} ${name}: no mailto without an address`);
      }
    }
    delete process.env.SUPPORT_WHATSAPP;
  }
  if (savedWa.a !== undefined) process.env.SUPPORT_WHATSAPP = savedWa.a;
  if (savedWa.b !== undefined) process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP = savedWa.b;
  console.log("  ✓ support WhatsApp: the env, read per request; unset / invalid = no link, set = the WhatsApp link on /tarifs, /aide, /aide/demarrer, /mentions-legales, /confidentialite");

  // Off the vox site, or in Hebrew: 404, metadata too.
  for (const header of [{} as Record<string, string>, { [SITE_HEADER]: "reception" }]) {
    setRequestHeaders(header);
    for (const { name, page, meta } of PAGES) {
      assert.ok(await isNotFound(() => page({ params: params("fr") })), `${name}: 404 off vox`);
      assert.ok(await isNotFound(() => meta({ params: params("fr") })), `${name}: metadata 404 off vox`);
    }
  }
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const { name, page } of PAGES) assert.ok(await isNotFound(() => page({ params: params("he") })), `${name}: 404 in he`);

  // The pages are the only vox routes besides the home (no committed fixture).
  const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
  assert.doesNotMatch(css, /@keyframes|animation:|transition:/, "no animation");
  console.log("vox-pages: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
