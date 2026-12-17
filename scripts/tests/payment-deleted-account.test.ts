// A HYP payment return for an order whose account was deleted
// (lib/payment-deleted-account.ts, called by the HYP callback when
// payment_orders.user_id is NULL):
//   1. the event's metadata: EXACTLY orderId, txnId, amount, currency, ccode
//      (txnId / ccode absent when HYP's redirect has none); nothing of the
//      payload (card digits, payer name, token) in the metadata, the message
//      or the alert;
//   2. ONE event (admin-only, user_id null) and ONE alert, keyed by the order
//      (the ledger dedups on it), saying a manual refund may be needed;
//   3. never throws: a failing event writer still sends the alert; a failing
//      alert sender still resolves;
//   4. the event name is classified "admin" (a tenant's event read never
//      returns it).
// The callback's answer (?payment=failed) and the stored event row are
// proven on a database: scripts/payment-orders-deletion-db.sh.
// Mock data only: no DB, no network, the event writer and alert sender are
// doubles.
// Run with:  TZ=UTC npx tsx scripts/tests/payment-deleted-account.test.ts
//            TZ=Asia/Jerusalem npx tsx scripts/tests/payment-deleted-account.test.ts

import assert from "node:assert/strict";

// Network blocked and no database BEFORE any app module is imported (all
// app imports below are dynamic): a fetch attempt is recorded and fails the run.
const network: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  network.push(String(input instanceof Request ? input.url : input));
  throw new Error("test: no network");
}) as typeof fetch;
delete process.env.DATABASE_URL;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT|HYP)/.test(k)) delete process.env[k];
}

type LogArg = Parameters<typeof import("../../lib/logger").logEvent>[0];
type AlertArg = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];

const ORDER = { id: "00000000-0000-4000-9000-0000000000b1", expectedAmount: 89, currency: "EUR" };
// A MOCK HYP redirect: the personal fields must never come out.
const PARAMS = { Order: ORDER.id, Id: "mock-txn-a1", CCode: "0", Amount: "89", L4digit: "9876", ClientName: "MockFirst", ClientLName: "MockLast", Token: "mock-token-xyz", email: "mock@example.com" };
const PERSONAL = ["9876", "MockFirst", "MockLast", "mock-token-xyz", "mock@example.com"];

async function main() {
  const m = await import("../../lib/payment-deleted-account");
  const { EVENT_CLASSES } = await import("../../lib/event-classes");
  const { isAdminOnlyEvent } = await import("../../lib/engine-visibility");

  const logs: LogArg[] = [];
  const alerts: AlertArg[] = [];
  const reset = () => {
    logs.length = 0;
    alerts.length = 0;
    m.paymentDeletedAccountDeps.log = async (e) => {
      logs.push(e);
    };
    m.paymentDeletedAccountDeps.alert = async (a) => {
      alerts.push(a);
      return true;
    };
  };

  // ── 1. The metadata ───────────────────────────────────────────────────
  assert.deepEqual(m.paymentForDeletedAccountMeta(ORDER, PARAMS), {
    orderId: ORDER.id,
    txnId: "mock-txn-a1",
    amount: 89,
    currency: "EUR",
    ccode: "0",
  });
  assert.deepEqual(Object.keys(m.paymentForDeletedAccountMeta(ORDER, { Order: ORDER.id })).sort(), ["amount", "currency", "orderId"], "no txnId / ccode when HYP gave none");
  console.log("ok: 1. the metadata keys: orderId, txnId, amount, currency, ccode (txnId / ccode only when given)");

  // ── 2. One event, one alert ───────────────────────────────────────────
  reset();
  await m.reportPaymentForDeletedAccount(ORDER, PARAMS);
  assert.equal(logs.length, 1, "one event");
  assert.equal(logs[0].event, "payment_for_deleted_account");
  assert.equal(logs[0].userId, null, "no account");
  assert.equal(logs[0].level, "error");
  assert.deepEqual(Object.keys(logs[0].metadata ?? {}).sort(), ["amount", "ccode", "currency", "orderId", "txnId"]);
  assert.equal(alerts.length, 1, "one alert");
  assert.equal(alerts[0].key, `payment_for_deleted_account:${ORDER.id}`, "deduplicated per order");
  assert.equal(alerts[0].dedupMs, m.PAYMENT_FOR_DELETED_ACCOUNT_DEDUP_MS);
  assert.match(alerts[0].subject, /refund/i);
  for (const s of [ORDER.id, "89 EUR", "mock-txn-a1"]) assert.ok(alerts[0].body.includes(s), `the alert names ${s}`);
  const out = JSON.stringify({ logs, alerts });
  for (const p of PERSONAL) assert.ok(!out.includes(p), `nothing of the payload out (${p.length} chars)`);
  console.log("ok: 2. one admin-only event (user_id null) + one alert keyed by the order; no payload field anywhere");

  // ── 3. Never throws ───────────────────────────────────────────────────
  reset();
  m.paymentDeletedAccountDeps.log = async () => {
    throw new Error("mock: event writer down");
  };
  await m.reportPaymentForDeletedAccount(ORDER, PARAMS);
  assert.equal(alerts.length, 1, "the alert still goes out when the event fails");
  reset();
  m.paymentDeletedAccountDeps.alert = async () => {
    throw new Error("mock: alert down");
  };
  await m.reportPaymentForDeletedAccount(ORDER, PARAMS);
  assert.equal(logs.length, 1, "the event still written when the alert fails");
  console.log("ok: 3. never throws (event writer or alert sender failing)");

  // ── 4. Admin-only ─────────────────────────────────────────────────────
  assert.equal(EVENT_CLASSES[m.PAYMENT_FOR_DELETED_ACCOUNT_EVENT], "admin");
  assert.equal(isAdminOnlyEvent(m.PAYMENT_FOR_DELETED_ACCOUNT_EVENT), true);
  console.log("ok: 4. payment_for_deleted_account is classified admin (tenant read denied)");

  assert.deepEqual(network, [], "no network request");
  console.log("ok: no network request");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
