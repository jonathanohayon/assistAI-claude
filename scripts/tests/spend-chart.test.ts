// The spending chart: each payment in the currency it was paid in, the months in the page's language.
// Run with: npx tsx scripts/tests/spend-chart.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { currencySign } from "../../lib/money";
import { formatMonth, spendByCurrency } from "../../app/[locale]/dashboard/billing/charts/spend-data";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const pay = (paidAt: string | null, amount: number, currency: string) => ({ paidAt, amount, currency });
const A = "2026-10-15T12:00:00.000Z";
const B = "2026-11-15T12:00:00.000Z";
const C = "2026-12-15T12:00:00.000Z";

// Newest first in, oldest first out; an unpaid order is not drawn; cents are kept.
assert.deepEqual(spendByCurrency([pay(C, 89.9, "EUR"), pay(null, 169, "EUR"), pay(A, 890, "EUR")], "EUR"), [
  { currency: "EUR", data: [{ date: A, amount: 890 }, { date: C, amount: 89.9 }] },
]);
// Paid in shekels, read on a page in euros: shekels, and no empty chart in euros. And the reverse.
assert.deepEqual(spendByCurrency([pay(A, 349, "ILS")], "EUR"), [{ currency: "ILS", data: [{ date: A, amount: 349 }] }]);
assert.deepEqual(spendByCurrency([pay(A, 89, "EUR")], "ILS"), [{ currency: "EUR", data: [{ date: A, amount: 89 }] }]);
// Both: one chart each, the page's currency first, every payment drawn once.
const both = [pay(C, 89, "EUR"), pay(B, 349, "ILS"), pay(A, 89, "EUR")];
assert.deepEqual(spendByCurrency(both, "EUR").map((g) => [g.currency, g.data.length]), [["EUR", 2], ["ILS", 1]]);
assert.deepEqual(spendByCurrency(both, "ILS").map((g) => [g.currency, g.data.length]), [["ILS", 1], ["EUR", 2]]);
// Nothing paid: one empty chart.
assert.deepEqual(spendByCurrency([pay(null, 89, "EUR")], "ILS"), [{ currency: "ILS", data: [] }]);

assert.deepEqual(["fr", "en", "he"].map((l) => formatMonth(C, l)), ["déc. 26", "Dec 26", "דצמ׳ 26"]);
assert.equal(formatMonth("not a date", "fr"), "not a date");

// The page draws those groups, each with its own currency.
const page = read("app/[locale]/dashboard/billing/client.tsx");
assert.match(page, /spendByCurrency\(stats\.payments, currency\)\.map\(\(g, _, all\) => \(\s*<SpendChart\s+key=\{g\.currency\}\s+data=\{g\.data\}\s+currency=\{g\.currency\}/);
// Two charts: each names its currency beside the title, and has its own gradient. One: the title alone.
assert.ok(page.includes('title={all.length > 1 ? `${t("spendTitle")} · ${currencySign(g.currency)}` : t("spendTitle")}'));
assert.deepEqual([currencySign("EUR"), currencySign("ILS")], ["€", "₪"]);
assert.ok(read("app/[locale]/dashboard/billing/charts/SpendChart.tsx").includes("`spend-chart-gradient-${currency}`"));
assert.equal(page.match(/<SpendChart/g)?.length, 1);
console.log("spend-chart: ok");
