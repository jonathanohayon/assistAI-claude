// A DELETED ACCOUNT KEEPS ITS PAYMENT RECORD (migration 0079:
// payment_orders.user_id ON DELETE SET NULL; lib/release-user.ts
// fullyDeleteUser nulls raw_response, the one personal column, first).
// Against a THROWAWAY Postgres, through the REAL POST
// /api/dashboard/delete-account (a session for the account, the real
// handler, the real fullyDeleteUser) and the REAL HYP callback:
//   a. the schema read from pg_catalog: the FK action is 'n' (SET NULL), the
//      column nullable (the suite's step 0 shows 0078 read 'c' and lost the
//      order: the presence control);
//   b. a PAYING account (a paid order with a provider payload, a failed one)
//      deleted → 200, the users row gone; BOTH order rows still there with
//      user_id NULL and raw_response NULL; every other column (id, plan,
//      period, kind, currency, coin, expected_amount, status,
//      hyp_transaction_id, dates, products) byte-identical to before;
//   c. another account's order: untouched (user_id and raw_response kept);
//   d. the HYP callback on the orphan order (user_id NULL) → the billing page
//      with payment=failed, NO provider request (fetch never called), the
//      row byte-identical;
//   e. no network request at all.
// Test data the suite PROVOKES (declared): users and payment_orders rows
// inserted by SQL (mock values: example.com, "mock-txn-…", a mock provider
// payload); nothing else is seeded.
// Plain `npm test` skips it. Run it with:  bash scripts/payment-orders-deletion-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.

import assert from "node:assert/strict";
import dns from "node:dns";

// Network blocked BEFORE any driver / app module is imported (all imports of
// the app below are dynamic): every fetch is recorded and refused, and the
// suite fails at the end if one was attempted.
const network: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  network.push(u);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;
(dns.promises as { lookup: unknown }).lookup = async () => {
  throw new Error("test: no DNS");
};

const url = process.env.PAYMENT_ORDERS_DELETION_DB_TEST_URL;
if (!url) {
  console.log("skip: payment-orders deletion DB part (no PAYMENT_ORDERS_DELETION_DB_TEST_URL — see scripts/payment-orders-deletion-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|PRODUCT_ORDERS|HYP|SECRETS_KEY|TAMARAVOX|ADMIN_ALERT|TRIAL_EMAIL_KEY/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __delacctHooks?: boolean }).__delacctHooks) throw new Error("module hooks missing: run through scripts/payment-orders-deletion-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";

const g = globalThis as { __delacctSession?: { user: { id: string; email?: string } } | null };
const PAYER = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000a2";
const ORDER_PAID = "00000000-0000-4000-9000-0000000000b1";
const ORDER_FAILED = "00000000-0000-4000-9000-0000000000b2";
const ORDER_OTHER = "00000000-0000-4000-9000-0000000000b3";
const mail = (uid: string) => `payorders-${uid.slice(-2)}@example.com`;
// A MOCK provider payload shaped like a VERIFY response: the personal fields
// this PR must not keep (card digits, payer name, token).
const RAW = { CCode: "0", Id: "mock-txn-a1", Amount: "89", L4digit: "0000", ClientName: "Mock", ClientLName: "Payer", Token: "mock-token" };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { trialHistoryDeps } = await import("../../lib/trial-history");
  const deleteRoute = await import("../../app/api/dashboard/delete-account/route");
  const callback = await import("../../app/api/dashboard/hyp/callback/route");

  // The trial-history alert (no key in this env) is recorded, never sent.
  const alerts: string[] = [];
  trialHistoryDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  type OrderRow = { id: string; user_id: string | null; raw_response: unknown; kept: string };
  // `kept` = every column but user_id and raw_response, as one JSON text.
  const order = async (id: string) =>
    (
      await rows<OrderRow>(
        sql`SELECT id, user_id, raw_response, (to_jsonb(p) - 'user_id' - 'raw_response')::text AS kept FROM payment_orders p WHERE id = ${id}`,
      )
    )[0];
  const userExists = async (uid: string) => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM users WHERE id = ${uid}`))[0].n === 1;

  // ── a. The schema, from pg_catalog ────────────────────────────────────
  const [fk] = await rows<{ t: string }>(
    sql`SELECT confdeltype::text AS t FROM pg_constraint WHERE conname = 'payment_orders_user_id_users_id_fk' AND conrelid = 'payment_orders'::regclass`,
  );
  assert.equal(fk?.t, "n", "payment_orders.user_id FK: ON DELETE SET NULL");
  const [col] = await rows<{ n: string }>(
    sql`SELECT is_nullable AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payment_orders' AND column_name = 'user_id'`,
  );
  assert.equal(col?.n, "YES", "payment_orders.user_id nullable");
  console.log("ok: a. pg_catalog: the FK action is SET NULL, user_id nullable");

  // ── Seed (mock only) ──────────────────────────────────────────────────
  for (const uid of [PAYER, OTHER]) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
      VALUES (${uid}, ${mail(uid)}, 'x', 'user', 'global', 'active', 'monthly', '2099-01-10T00:00:00Z', true, 'fr')`);
  }
  const products = [{ kind: "base", product: "reception", period: "monthly", amount: 89 }];
  await db.execute(sql`INSERT INTO payment_orders (id, user_id, plan_key, period, kind, currency, coin, expected_amount, status, hyp_transaction_id, raw_response, created_at, expires_at, paid_at, products) VALUES
    (${ORDER_PAID}, ${PAYER}, 'global', 'monthly', 'subscription', 'EUR', '3', 89, 'paid', 'mock-txn-a1', ${JSON.stringify(RAW)}::jsonb,
      '2026-11-01T10:00:00Z', '2026-11-01T11:00:00Z', '2026-11-01T10:05:00Z', ${JSON.stringify(products)}::jsonb),
    (${ORDER_FAILED}, ${PAYER}, 'premium', 'annual', 'plan_change', 'ILS', '1', 6490, 'failed', NULL, ${JSON.stringify({ CCode: "33", ClientName: "Mock" })}::jsonb,
      '2026-11-02T10:00:00Z', '2026-11-02T11:00:00Z', NULL, NULL),
    (${ORDER_OTHER}, ${OTHER}, 'global', 'monthly', 'subscription', 'EUR', '3', 89, 'paid', 'mock-txn-a2', ${JSON.stringify({ CCode: "0", Id: "mock-txn-a2" })}::jsonb,
      '2026-11-03T10:00:00Z', '2026-11-03T11:00:00Z', '2026-11-03T10:05:00Z', NULL)`);
  const before = { paid: await order(ORDER_PAID), failed: await order(ORDER_FAILED), other: await order(ORDER_OTHER) };
  assert.equal(before.paid.user_id, PAYER);
  assert.ok(before.paid.raw_response !== null && before.failed.raw_response !== null, "the payloads are there before");

  // ── b. The paying account deleted through the real route ──────────────
  g.__delacctSession = { user: { id: PAYER, email: mail(PAYER) } };
  const res = await deleteRoute.POST(
    new NextRequest("http://localhost/api/dashboard/delete-account", {
      method: "POST",
      body: JSON.stringify({ confirmEmail: mail(PAYER) }),
      headers: { "content-type": "application/json" },
    }),
  );
  const body = (await res.json()) as { ok?: boolean };
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  assert.equal(await userExists(PAYER), false, "the users row gone");
  for (const [name, id] of [
    ["paid", ORDER_PAID],
    ["failed", ORDER_FAILED],
  ] as const) {
    const after = await order(id);
    assert.ok(after, `the ${name} order survives the deletion`);
    assert.equal(after.user_id, null, `${name}: user_id NULL`);
    assert.equal(after.raw_response, null, `${name}: raw_response (personal) NULL`);
    assert.equal(after.kept, before[name].kept, `${name}: every other column byte-identical`);
  }
  const paidKept = JSON.parse((await order(ORDER_PAID)).kept) as Record<string, unknown>;
  assert.equal(paidKept.expected_amount, 89);
  assert.equal(paidKept.currency, "EUR");
  assert.equal(paidKept.status, "paid");
  assert.equal(paidKept.hyp_transaction_id, "mock-txn-a1");
  assert.equal(paidKept.plan_key, "global");
  assert.equal(paidKept.period, "monthly");
  assert.ok(paidKept.paid_at && paidKept.created_at && paidKept.expires_at, "the dates kept");
  assert.deepEqual(paidKept.products, products, "the paid lines kept");
  console.log("ok: b. a paying account deleted (real route) → both orders survive, user_id NULL, raw_response NULL, amount / currency / status / txn id / plan / period / dates / lines identical");

  // ── c. Another account's order: untouched ─────────────────────────────
  const other = await order(ORDER_OTHER);
  assert.equal(other.user_id, OTHER);
  assert.deepEqual(other.raw_response, before.other.raw_response);
  assert.equal(other.kept, before.other.kept);
  console.log("ok: c. another account's order untouched");

  // ── d. The HYP callback on the orphan order ───────────────────────────
  const netBefore = network.length;
  const cb = await callback.GET(
    new NextRequest(`http://localhost/api/dashboard/hyp/callback?Order=${ORDER_PAID}&CCode=0&Id=mock-txn-a1&Amount=89&locale=fr`),
  );
  assert.equal(cb.status, 200);
  assert.match(await cb.text(), /payment=failed/, "an orphan order → payment failed");
  assert.equal(network.length, netBefore, "no provider request (never verified)");
  const orphan = await order(ORDER_PAID);
  assert.equal(orphan.user_id, null);
  assert.equal(orphan.raw_response, null);
  assert.equal(orphan.kept, before.paid.kept, "the orphan order unchanged by the callback");
  console.log("ok: d. the HYP callback on an orphan order → failed, no provider request, the row unchanged");

  // ── e. No network ─────────────────────────────────────────────────────
  assert.deepEqual(network, [], "no network request");
  console.log(`ok: e. no network request (trial-history alerts recorded: ${alerts.length})`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
