// The trial-end page's prices: the month's amount says « / month », the year's amount says « / year », written the same way
// in fr, en and he. Renders the REAL price line with the REAL prices.
// Run with:  npx tsx scripts/tests/gate-price-period.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { GatePrice } from "../../app/[locale]/dashboard/billing/trial-expired-gate";
import { currencyForLocale } from "../../lib/hyp";
import { formatMoney } from "../../lib/money";
import { DEFAULT_PLAN_PRICING, resolvePrice } from "../../lib/plan-pricing";

const read = (p: string) => readFileSync(join(new URL("../../", import.meta.url).pathname, p), "utf8");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const WORDS = { fr: ["/ mois", "/ an"], en: ["/ month", "/ year"], he: ["/ חודש", "/ שנה"] } as const;

for (const l of ["fr", "en", "he"] as const) {
  const messages = JSON.parse(read(`messages/${l}.json`));
  const currency = currencyForLocale(l);
  for (const plan of ["global", "premium"] as const) {
    (["monthly", "annual"] as const).forEach((period, i) => {
      const price = resolvePrice(DEFAULT_PLAN_PRICING, plan, period, currency);
      const html = renderToStaticMarkup(h(NextIntlClientProvider, { locale: l, messages, timeZone: "UTC" }, h(GatePrice, { price, currency, period })));
      assert.equal(html.replace(/<[^>]+>/g, ""), `${formatMoney(price, currency, l)} ${WORDS[l][i]}`, `${l} ${plan} ${period}`);
    });
  }
}

// Every card gets the switch's period, the one its price was taken for.
const src = read("app/[locale]/dashboard/billing/trial-expired-gate.tsx");
assert.match(src, /const price = resolvePrice\(pricing, p\.key, period, currency\);/);
assert.match(src, /<GatePrice price=\{price\} currency=\{currency\} period=\{period\} \/>/);
assert.equal(src.match(/gatePerMonth/g)?.length, 1, "no other monthly word on the page");
console.log("gate-price-period: ok");
