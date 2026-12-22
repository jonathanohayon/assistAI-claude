// « Payer » and the amount shown (lib/order-expected.ts): whole cents, the provider's own rounding, strict reading.
// Pure, no DB, no network. The route itself: vox-connect-only-db.test.ts section 9f; the page: vox-order-page.test.ts.
// Run with:  npx tsx scripts/tests/order-expected.test.ts
import assert from "node:assert/strict";

import { amountCents, orderDifference, parseOrderExpected } from "../../lib/order-expected";
import { orderTotal, type OrderLine } from "../../lib/order-lines";

const now = (amount: number, minutes: number | null = 500, currency = "EUR") => ({ amount, minutes, currency });
const shown = (amount: number, minutes = 500, currency: "EUR" | "ILS" = "EUR") => ({ amount, minutes, currency });

// 1. Amounts a decimal comparison gets wrong.
assert.notEqual(0.1 + 0.2, 0.3, "presence: decimals drift");
assert.equal(orderDifference(shown(0.3), now(0.1 + 0.2)), null);
assert.notEqual(1.15 * 100, 115, "presence: so does a multiplication");
assert.equal(amountCents(1.15), 115);
const overage = (amount: number) => ({ kind: "overage", entry: "connect", periodStart: "2026-11-02T00:00:00.000Z", periodEnd: "2026-12-02T00:00:00.000Z", minutes: 1, amount }) as unknown as OrderLine;
const total = orderTotal([overage(49.9), overage(1.15), overage(8.05)]);
assert.equal(orderDifference(shown(59.1), now(total)), null, "a total of badly rounding lines = the amount shown");
// Every amount of up to 700.00: our cents ARE the two decimals sent to the provider (lib/hyp.ts: toFixed(2)).
for (let c = 0; c <= 70_000; c++) {
  assert.equal(amountCents(c / 100), c);
  assert.equal((c / 100).toFixed(2), `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`);
}
console.log("ok: 1. whole cents, the provider's rounding");

// 2. The differences.
for (const other of [49.01, 48.99, 0, 490]) assert.equal(orderDifference(shown(49), now(other)), "amount", String(other));
assert.equal(orderDifference(shown(49), now(49, 500, "ILS")), "amount", "the same figure in another currency");
assert.equal(orderDifference(shown(49), now(49, 400)), "terms", "the same total for fewer minutes");
assert.equal(orderDifference(shown(49), now(49, null)), "terms");
assert.equal(orderDifference(shown(49), now(53, 400)), "amount", "both: the amount is what is said");
console.log("ok: 2. one cent, the currency, the minutes");

// 3. Strict reading.
assert.deepEqual(parseOrderExpected({ amount: 49, currency: "EUR", minutes: 500, more: "x" }), shown(49));
for (const bad of [undefined, null, 49, "49", [], {}, { amount: "49", currency: "EUR", minutes: 500 }, { amount: 49, currency: "USD", minutes: 500 }, { amount: 49, currency: "EUR" }, { amount: NaN, currency: "EUR", minutes: 1 }, { amount: -1, currency: "EUR", minutes: 1 }, { amount: Infinity, currency: "EUR", minutes: 1 }, { amount: 49, currency: "EUR", minutes: null }])
  assert.equal(parseOrderExpected(bad), null, JSON.stringify(bad));
console.log("ok: 3. anything malformed is refused");
console.log("ALL ORDER-EXPECTED TESTS PASSED");
