// A HYP payment return for an order whose account was deleted
// (lib/payment-deleted-account.ts, called by the HYP callback ONLY for an
// order that exists in payment_orders with user_id NULL):
//   1. the event's metadata: EXACTLY orderId, txnId, amount (the order's),
//      currency, claimedAmount (the redirect's), ccode; txnId /
//      claimedAmount / ccode absent when the redirect has none; nothing of
//      the payload (card digits, payer name, token, e-mail) in the metadata,
//      the message or the alert;
//   2. the alert text: the French subject « … (non vérifié : à contrôler chez
//      HYP) », the order id, « txn id annoncé », « montant annoncé » (or,
//      with no amount in the redirect, « montant de la commande » = the
//      stored amount), « CCode annoncé »; NO sentence stating a payment
//      happened, no refund stated as needed;
//   3. ONE event (admin-only, user_id null) and ONE alert call per return,
//      keyed by the order (the alert ledger dedups on that key: proven on a
//      database by scripts/payment-orders-deletion-db.sh);
//   4. never throws: a failing event writer still sends the alert; a failing
//      alert sender still resolves;
//   5. the event name is classified "admin" (a tenant's event read never
//      returns it).
// The callback's answers (account_gone / failed on the sign-in page, the
// unknown order's billing return) and the one-alert dedup are proven on a
// database: scripts/payment-orders-deletion-db.sh.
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
const PARAMS = { Order: ORDER.id, Id: "mock-txn-a1", CCode: "0", Amount: "88.5", L4digit: "9876", ClientName: "MockFirst", ClientLName: "MockLast", Token: "mock-token-xyz", email: "mock@example.com" };
const PERSONAL = ["9876", "MockFirst", "MockLast", "mock-token-xyz", "mock@example.com"];
// Wording that would state the payment (or the refund) as a fact.
const AS_FACT = [/paiement (reçu|effectué|confirmé)/i, /a (été )?payé/i, /a été débité/i, /remboursement (nécessaire|requis|à faire)/i, /payment (received|made)/i, /\bpaid\b/i];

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
    claimedAmount: "88.5",
    ccode: "0",
  });
  assert.deepEqual(Object.keys(m.paymentForDeletedAccountMeta(ORDER, { Order: ORDER.id })).sort(), ["amount", "currency", "orderId"], "no txnId / claimedAmount / ccode when the redirect has none");
  console.log("ok: 1. the metadata keys: orderId, txnId, amount, currency, claimedAmount, ccode (the announced ones only when given)");

  // ── 2. The alert text ─────────────────────────────────────────────────
  const claimed = m.paymentForDeletedAccountAlert(m.paymentForDeletedAccountMeta(ORDER, PARAMS));
  assert.equal(claimed.subject, "Retour de paiement pour une commande dont le compte n'existe plus (non vérifié : à contrôler chez HYP)");
  for (const line of [`Commande : ${ORDER.id}`, "txn id annoncé : mock-txn-a1", "montant annoncé : 88.5 EUR", "CCode annoncé : 0"]) {
    assert.ok(claimed.body.split("\n").includes(line), `the alert has the line « ${line} »`);
  }
  assert.ok(!claimed.body.includes("montant de la commande"), "the claimed amount, not the stored one, when the redirect has one");
  const bare = m.paymentForDeletedAccountAlert(m.paymentForDeletedAccountMeta(ORDER, { Order: ORDER.id }));
  for (const line of ["txn id annoncé : aucun", "montant de la commande : 89 EUR", "CCode annoncé : aucun"]) {
    assert.ok(bare.body.split("\n").includes(line), `no amount in the redirect: « ${line} »`);
  }
  assert.ok(!bare.body.includes("montant annoncé"));
  for (const a of [claimed, bare]) {
    const text = `${a.subject}\n${a.body}`;
    assert.match(text, /non vérifié/);
    assert.match(a.body, /À vérifier chez HYP/);
    for (const re of AS_FACT) assert.doesNotMatch(text, re, `no sentence stating it as fact (${re})`);
  }
  console.log("ok: 2. the alert: « non vérifié » subject, order id, « txn id / montant / CCode annoncé » (or « montant de la commande »), nothing stated as fact");

  // ── 3. One event, one alert call ──────────────────────────────────────
  reset();
  await m.reportPaymentForDeletedAccount(ORDER, PARAMS);
  assert.equal(logs.length, 1, "one event");
  assert.equal(logs[0].event, "payment_for_deleted_account");
  assert.equal(logs[0].userId, null, "no account");
  assert.equal(logs[0].level, "error");
  assert.deepEqual(Object.keys(logs[0].metadata ?? {}).sort(), ["amount", "ccode", "claimedAmount", "currency", "orderId", "txnId"]);
  for (const re of AS_FACT) assert.doesNotMatch(logs[0].message, re, "the event message states nothing as fact");
  assert.match(logs[0].message, /non vérifié/);
  assert.equal(alerts.length, 1, "one alert call");
  assert.equal(alerts[0].key, `payment_for_deleted_account:${ORDER.id}`, "keyed by the order (the ledger dedups on it)");
  assert.equal(alerts[0].dedupMs, m.PAYMENT_FOR_DELETED_ACCOUNT_DEDUP_MS);
  assert.equal(alerts[0].subject, claimed.subject);
  assert.equal(alerts[0].body, claimed.body);
  const out = JSON.stringify({ logs, alerts });
  for (const p of PERSONAL) assert.ok(!out.includes(p), `nothing of the payload out (${p.length} chars)`);
  console.log("ok: 3. one admin-only event (user_id null) + one alert call keyed by the order; no payload field anywhere");

  // ── 4. Never throws ───────────────────────────────────────────────────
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
  console.log("ok: 4. never throws (event writer or alert sender failing)");

  // ── 5. Admin-only ─────────────────────────────────────────────────────
  assert.equal(EVENT_CLASSES[m.PAYMENT_FOR_DELETED_ACCOUNT_EVENT], "admin");
  assert.equal(isAdminOnlyEvent(m.PAYMENT_FOR_DELETED_ACCOUNT_EVENT), true);
  assert.equal(m.HYP_CCODE_SUCCESS, "0");
  console.log("ok: 5. payment_for_deleted_account is classified admin (tenant read denied)");

  assert.deepEqual(network, [], "no network request");
  console.log("ok: no network request");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
