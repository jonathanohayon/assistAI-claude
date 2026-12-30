// A payment that could not start: « too many attempts » has its own sentence, with
// the contact only when there is a link; every other refusal keeps the usual one.
// Renders the REAL line of the billing page and the gate, and vox's sentences. Mock data only.
// Run with:  npx tsx scripts/tests/payment-start-error.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PaymentStartErrorLine } from "../../app/[locale]/dashboard/billing/payment-notices";
import { voxOrderError } from "../../components/vox/billing-order";
import { paymentStartError } from "../../lib/payment-start-error";

const read = (p: string) => readFileSync(join(new URL("../../", import.meta.url).pathname, p), "utf8");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const HELP = "https://wa.example.test/mock";
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const LIMIT = { error: "too_many_payment_attempts" };

// 1. The rule: that status AND that code, nothing else. Only « day » is the day: missing or unknown is the hour.
for (const limit of [undefined, "hour", "week", "DAY", null, 1]) assert.equal(paymentStartError(429, { ...LIMIT, limit }), "too_many", String(limit));
assert.equal(paymentStartError(429, { ...LIMIT, limit: "day" }), "too_many_today");
assert.equal(paymentStartError(429, { error: "rate_limited", limit: "day" }), "failed");
for (const [status, body] of [[429, { error: "rate_limited" }], [429, null], [409, LIMIT], [500, LIMIT], [200, {}], [503, "too_many_payment_attempts"]] as const) {
  assert.equal(paymentStartError(status, body), "failed", `${status} ${JSON.stringify(body)}`);
}
assert.deepEqual([voxOrderError(429, LIMIT), voxOrderError(429, { ...LIMIT, limit: "day" }), voxOrderError(429, { error: "rate_limited" })], [{ kind: "too_many" }, { kind: "too_many_today" }, { kind: "general" }]);

// 2. The sentences.
for (const l of ["fr", "en", "he"] as const) {
  const messages = JSON.parse(read(`messages/${l}.json`));
  const M = messages.DashboardBilling;
  const line = (error: string, supportUrl: string | null) =>
    renderToStaticMarkup(h(NextIntlClientProvider, { locale: l, messages, timeZone: "UTC" }, h(PaymentStartErrorLine, { error, supportUrl, className: "x" })));
  const both = [["too_many", M.paymentTooMany, M.paymentTooManyNoContact], ["too_many_today", M.paymentTooManyToday, M.paymentTooManyTodayNoContact]];
  for (const [error, withContact, without] of both) {
    const html = line(error, HELP);
    assert.equal(text(html), `${withContact} ${messages.Support.waLabel}`, `${l} ${error}`);
    assert.ok(html.includes(`href="${HELP}"`) && html.includes('role="alert"'), `${l} ${error}`);
    assert.equal(text(line(error, null)), without, `${l} ${error}: no « write to us » without a link`);
    assert.ok(withContact.startsWith(without.slice(0, -1)) && withContact !== without, `${l} ${error}: one sentence, two endings`);
    assert.doesNotMatch(withContact, /\d/, `${l} ${error}: no figure`);
  }
  assert.equal(new Set(both.flat()).size, 6, `${l}: the hour and the day never say the same`);
  for (const url of [HELP, null]) assert.equal(text(line("failed", url)), M.paymentFailed, `${l}: the usual sentence, unchanged`);
  for (const url of [HELP, null]) assert.equal(text(line("amount_changed", url)), M.paymentAmountChanged, `${l}: the amount, without contact`);
  assert.ok(M.paymentAmountChanged && line("amount_changed", null).includes('role="alert"'), l);
  if (l !== "he") assert.equal(M.paymentAmountChanged, JSON.parse(read(`messages/vox/${l}.json`)).Vox.account.billing.order.dialog.updated, `${l}: vox's words`);
  if (l === "he") continue;
  const E = JSON.parse(read(`messages/vox/${l}.json`)).Vox.account.billing.order.error;
  assert.deepEqual([E.too_many, E.too_many_today], [M.paymentTooManyNoContact, M.paymentTooManyTodayNoContact], `${l}: the same words on vox, where the link after them says « write to us »`);
}

// 3. Both reception pages show that line, from the answer's own status (both ask in payment-start.ts).
for (const [p, asks] of [["client.tsx", "payment-start.ts"], ["trial-expired-gate.tsx", "payment-start.ts"]]) {
  const src = read(`app/[locale]/dashboard/billing/${p}`);
  assert.match(read(`app/[locale]/dashboard/billing/${asks}`), /paymentStartError\(res\.status, data\)/, asks);
  assert.match(src, /<PaymentStartErrorLine error=\{error\} supportUrl=\{supportUrl\}/, p);
}
assert.match(read("components/vox/OrderPlan.tsx"), /WITH_CONTACT: readonly string\[\] = \["general", "overage_currency", "too_many", "too_many_today"\][\s\S]*\{contact && WITH_CONTACT\.includes\(error\.kind\) \?/);
console.log("payment-start-error: ok");
