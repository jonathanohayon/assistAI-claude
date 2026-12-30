// A price the customer pays is written with its cents wherever a plan card shows it (the month's price, the year's total, the
// trial-end page); the year's twelfth and the USD estimate stay rounded. And the payment window is drawn on <body>, over the header.
// Run with:  npx tsx scripts/tests/charged-price-cents.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { GatePrice } from "../../app/[locale]/dashboard/billing/trial-expired-gate";
import { PlanCard } from "../../components/plans/PlanCard";
import { DEFAULT_PLAN_PRICING, type PlanPricingMap } from "../../lib/plan-pricing";
import { PLANS } from "../../lib/plans";

const read = (p: string) => readFileSync(join(new URL("../../", import.meta.url).pathname, p), "utf8");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const plan = PLANS.find((p) => p.key === "global");
assert.ok(plan);
const RATES = { EUR: 1, ILS: 4, USD: 1.1 };
const cents: PlanPricingMap = { ...DEFAULT_PLAN_PRICING, global: { eurMonthly: 89.9, eurAnnual: 899.55, ilsMonthly: 349.9, ilsAnnual: 3490.05 } };

/** The figures of the card, spaces and direction marks aside. */
function card(locale: "fr" | "en" | "he", currency: "EUR" | "ILS" | "USD", billing: "monthly" | "annual", pricing: PlanPricingMap): string {
  const messages = JSON.parse(read(`messages/${locale}.json`));
  const html = renderToStaticMarkup(h(NextIntlClientProvider, { locale, messages, timeZone: "UTC" }, h(PlanCard, { plan, billing, currency, rates: RATES, pricing })));
  return html.replace(/<[^>]+>/g, " ").replace(/[\s\u200e\u200f\u202f\u00a0]+/g, "");
}
const has = (text: string, amount: string) => assert.ok(text.includes(amount), `${amount} in: ${text.slice(0, 160)}`);
const hasNot = (text: string, amount: string) => assert.ok(!text.includes(amount), `no ${amount} in: ${text.slice(0, 160)}`);

for (const [locale, currency, month, year, twelfth] of [
  ["fr", "EUR", "89,90€", "899,55€", "75€"],
  ["en", "EUR", "€89.90", "€899.55", "€75"],
  ["he", "ILS", "349.90₪", "3,490.05₪", "291₪"],
] as const) {
  has(card(locale, currency, "monthly", cents), month);
  const annual = card(locale, currency, "annual", cents);
  has(annual, year);
  has(annual, twelfth);
}
// USD: an estimate, rounded (89.9 x 1.1 = 98.89).
const usd = card("en", "USD", "monthly", cents);
has(usd, "$99");
hasNot(usd, "98.89");
// Whole prices are written as before, no « ,00 »; the exact year stays under its twelfth.
has(card("fr", "EUR", "monthly", DEFAULT_PLAN_PRICING), "89€");
const whole = card("fr", "EUR", "annual", DEFAULT_PLAN_PRICING);
has(whole, "74€");
has(whole, "890€");
hasNot(whole, "890,00");

// The trial-end page.
const messages = JSON.parse(read("messages/fr.json"));
const gate = (price: number) => renderToStaticMarkup(h(NextIntlClientProvider, { locale: "fr", messages, timeZone: "UTC" }, h(GatePrice, { price, currency: "EUR", period: "monthly" }))).replace(/<[^>]+>/g, "");
assert.equal(gate(89.9).replace(/\u00a0/g, " "), "89,90 € / mois");
assert.equal(gate(89).replace(/\u00a0/g, " "), "89 € / mois");

// The payment window: a portal on <body>.
const client = read("app/[locale]/dashboard/billing/client.tsx");
assert.match(client.slice(client.indexOf("function PaymentModal(")), /return createPortal\(\s*<div\s+ref=\{dialogRef\}[\s\S]*<\/div>,\s*document\.body,\s*\);/);
console.log("charged-price-cents: ok");
