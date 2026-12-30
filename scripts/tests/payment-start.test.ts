// Reception's payment window: an order is created by a click on « Pay », never by opening the window or changing the
// period, once per click; and the button's amount is the one charged. Fake fetch, mock data only.
// Run with:  npx tsx scripts/tests/payment-start.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createPaymentStart, NO_PAYMENT, type PaymentStart } from "../../app/[locale]/dashboard/billing/payment-start";
import { DEFAULT_PLAN_PRICING, exactAmount, normalizePlanPricing, resolvePrice } from "../../lib/plan-pricing";
import { PLANS } from "../../lib/plans";

const read = (p: string) => readFileSync(join(new URL("../../", import.meta.url).pathname, p), "utf8");
const ORDER = { plan: "global", period: "monthly", locale: "fr" } as const;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function start() {
  const sent: unknown[] = [];
  const answers: ((r: Response | Error) => void)[] = [];
  let state: PaymentStart = NO_PAYMENT;
  const flow = createPaymentStart({
    fetchImpl: ((url: string, init: RequestInit) => {
      sent.push([url, init.method, JSON.parse(String(init.body))]);
      return new Promise<Response>((ok, ko) => answers.push((r) => (r instanceof Error ? ko(r) : ok(r))));
    }) as unknown as typeof fetch,
    onChange: (s) => (state = s),
  });
  return { flow, sent, answers, state: () => state };
}

async function main() {
  // 1. Opening, closing and changing the period send nothing.
  const a = start();
  for (let i = 0; i < 12; i++) a.flow.reset();
  assert.deepEqual([a.sent, a.state()], [[], NO_PAYMENT]);

  // 2. One click, one order; a second click while it is on its way sends nothing.
  const first = a.flow.pay(ORDER).done;
  assert.deepEqual(a.state(), { url: null, loading: true, error: null });
  await a.flow.pay(ORDER).done;
  assert.deepEqual(a.sent, [["/api/dashboard/hyp/create-payment", "POST", ORDER]]);
  a.answers[0](json(200, { url: "https://pay.example.test/1" }));
  await first;
  assert.deepEqual(a.state(), { url: "https://pay.example.test/1", loading: false, error: null });

  // 3. The period changes afterwards: back to the price, and nothing is sent until the next click.
  a.flow.reset();
  assert.deepEqual([a.state(), a.sent.length], [NO_PAYMENT, 1]);

  // 4. The period changes while the answer is on its way: that answer never shows (it is for the other price).
  const late = a.flow.pay(ORDER).done;
  a.flow.reset();
  const next = a.flow.pay({ ...ORDER, period: "annual" }).done;
  a.answers[1](json(200, { url: "https://pay.example.test/monthly" }));
  await late;
  assert.deepEqual(a.state(), { url: null, loading: true, error: null }, "still waiting for the annual one");
  a.answers[2](json(200, { url: "https://pay.example.test/annual" }));
  await next;
  assert.equal(a.state().url, "https://pay.example.test/annual");

  // 5. Refusals: their own sentence, and the button works again.
  const b = start();
  for (const [answer, error] of [
    [json(429, { error: "too_many_payment_attempts", limit: "hour" }), "too_many"],
    [json(429, { error: "too_many_payment_attempts", limit: "day" }), "too_many_today"],
    [json(500, { error: "internal" }), "failed"],
    [json(200, {}), "failed"],
    [new Response("<html>", { status: 502 }), "failed"],
    [new TypeError("mock: fetch failed"), "failed"],
  ] as const) {
    const p = b.flow.pay(ORDER).done;
    assert.equal(b.state().error, null, "the old sentence leaves on the click");
    b.answers.at(-1)!(answer);
    await p;
    assert.deepEqual(b.state(), { url: null, loading: false, error });
  }
  assert.equal(b.sent.length, 6);

  // 6. The amount written is the amount charged (lib/hyp.ts sends `toFixed(2)`), cents included.
  const charged = (n: number) => Number(n).toFixed(2);
  const written = (s: string) => Number(s.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")).toFixed(2);
  const cents = normalizePlanPricing({ global: { eurMonthly: 89.9, eurAnnual: 1899.5, ilsMonthly: 349.05, ilsAnnual: 3490.99 } });
  let checked = 0;
  for (const pricing of [DEFAULT_PLAN_PRICING, cents])
    for (const { key } of PLANS)
      for (const period of ["monthly", "annual"] as const)
        for (const currency of ["EUR", "ILS"] as const) {
          const n = resolvePrice(pricing, key, period, currency);
          assert.equal(written(exactAmount(n)), charged(n), `${key} ${period} ${currency}`);
          checked++;
        }
  assert.equal(checked, 2 * PLANS.length * 4);
  assert.equal(exactAmount(89), "89");
  assert.equal(exactAmount(89.9), "89,90");

  // 7. The window uses them: the button writes that amount, and the page has no other request to that route.
  const src = read("app/[locale]/dashboard/billing/client.tsx");
  assert.match(src, /amount=\{`\$\{exactAmount\(resolvePrice\(pricing, payPlan, payPeriod, currency\)\)\} \$\{currencySymbol\(currency\)\}`\}/);
  assert.match(src, /onPay=\{\(\) => void payFlow\.pay\(\{ plan: payPlan, period: payPeriod, locale \}\)\}/);
  assert.equal(src.match(/payFlow\.pay\(/g)?.length, 1, "« Pay » only");
  assert.doesNotMatch(src, /create-payment/);

  // 8. The trial-end page: the same code, one request at a time. Two plans clicked at once: the first is taken, and shown.
  const c = start();
  let shown: string | null = null;
  const clicks = ["global", "premium"].map((plan) => {
    const { taken, done } = c.flow.pay({ ...ORDER, plan });
    if (taken) shown = plan;
    return done;
  });
  assert.deepEqual(c.sent.map((x) => (x as [string, string, { plan: string }])[2].plan), ["global"]);
  c.answers[0](json(500, { error: "internal" }));
  await Promise.all(clicks);
  assert.equal(shown, "global");
  const gate = read("app/[locale]/dashboard/billing/trial-expired-gate.tsx");
  assert.match(gate, /if \(payFlow\.pay\(\{ plan, period, locale \}\)\.taken\) setChosen\(plan\);/);
  assert.equal(gate.match(/payFlow\.pay\(/g)?.length, 1);
  assert.equal(gate.match(/setChosen\(/g)?.length, 1);
  assert.match(gate, /const changePeriod = \(next: Period\) => \{[^}]*?setPeriod\(next\);\s*payFlow\.reset\(\);/);
  // The buttons keep the focus: never `disabled`, and the one that loads says it is busy.
  assert.doesNotMatch(gate, /fetch\("|\sdisabled=\{/);
  assert.match(gate, /aria-disabled=\{loading \|\| undefined\}\s*aria-busy=\{loadingPlan === p\.key \|\| undefined\}/);
  console.log("payment-start: ok");
}
void main();
