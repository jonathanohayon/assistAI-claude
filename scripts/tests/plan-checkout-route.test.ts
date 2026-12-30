// PLAN_CHECKOUT on the REAL create-payment route, with every outside effect
// replaced by a recording double (fixtures/plan-checkout/): no database
// connection, no HYP call, no event written. Module hooks are registered in
// this file before the route is imported, so plain `npm test` runs it.
//   - the 4 gate cases on the legacy `{ plan, period, locale }` body:
//     off (unset / unknown) → 403 for a tenant AND an admin; admin → only an
//     admin passes; on → a tenant passes; signed out → 401;
//   - when refused: no DB read (no select either), no payment_orders insert,
//     no pricing read, no event, createPaymentUrl never called;
//   - `expected` (the amount shown) is required and compared when open, and
//     never read when closed;
//   - the products body is untouched: PRODUCT_ORDERS off → 400
//     product_orders_disabled, on → createProductsOrder, whatever PLAN_CHECKOUT.
// Run with:  npx tsx scripts/tests/plan-checkout-route.test.ts
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

// registerHooks (Node >= 22.15) is missing from the repo's @types/node.
type ResolveHook = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };

// Never a real terminal or database from the shell running the tests.
for (const k of Object.keys(process.env)) {
  if (/^HYP_|^DATABASE_URL$|^PLAN_CHECKOUT$|^PRODUCT_ORDERS$/.test(k)) delete process.env[k];
}
// A usable public base (lib/payment-base.ts): without it an allowed checkout
// is refused 503 payment_base_unavailable before HYP; this suite tests the
// switch, so the base is always valid here.
process.env.APP_URL = "https://app.example.test";

const fx = (f: string) => new URL(`./fixtures/plan-checkout/${f}`, import.meta.url).href;
const MAP: Record<string, string> = {
  "@/auth": fx("mock-auth.ts"),
  "@/lib/db": fx("mock-db.ts"),
  "@/lib/hyp": fx("mock-hyp.ts"),
  "@/lib/logger": fx("mock-logger.ts"),
  "@/lib/order-create": fx("mock-order-create.ts"),
  "@/lib/plan-pricing-storage": fx("mock-plan-pricing-storage.ts"),
  // The verified gate's read (lib/api/verified-gate.ts): every mock account
  // here is verified, and the lookup stays out of the recorded calls.
  "@/lib/api/verified-lookup": fx("mock-verified-lookup.ts"),
};
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});

async function main() {
  const { state } = await import("./fixtures/plan-checkout/state");
  const { NextRequest } = await import("next/server");
  const route = await import("../../app/api/dashboard/hyp/create-payment/route");

  const TENANT = "00000000-0000-4000-8000-0000000000b1";
  const ADMIN = "00000000-0000-4000-8000-0000000000b2";
  const s = state();
  s.users[TENANT] = { role: "user", locale: "fr", email: "tenant@example.test", displayName: "Salon Exemple", subscriptionPlan: "essential" };
  s.users[ADMIN] = { role: "admin", locale: "fr", email: "admin@example.test", displayName: "Admin Exemple", subscriptionPlan: "essential" };

  const legacyBody = { plan: "global", period: "monthly", locale: "fr", expected: { amount: 89, currency: "EUR" } };
  const productsBody = { products: { base: "reception", addons: [] }, period: "monthly", locale: "fr" };
  const call = async (uid: string | null, body: unknown, env: { PLAN_CHECKOUT?: string; PRODUCT_ORDERS?: string } = {}) => {
    s.session = uid ? { user: { id: uid } } : null;
    s.calls = [];
    for (const k of ["PLAN_CHECKOUT", "PRODUCT_ORDERS"] as const) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
    try {
      const res = await route.POST(
        new NextRequest("http://localhost/api/dashboard/hyp/create-payment", {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "content-type": "application/json" },
        }),
      );
      return { status: res.status, body: (await res.json()) as Record<string, unknown>, calls: s.calls.map((c) => c.what) };
    } finally {
      delete process.env.PLAN_CHECKOUT;
      delete process.env.PRODUCT_ORDERS;
    }
  };
  const has = (calls: string[], what: string) => calls.some((c) => c === what || c.startsWith(what + "."));

  // 1. Refused: off (unset, explicit, unknown values) for a tenant AND an
  // admin; "admin" mode for a tenant. Nothing at all happens downstream.
  let refused = 0;
  const cases: Array<[string | undefined, string]> = [
    [undefined, TENANT],
    [undefined, ADMIN],
    ["off", TENANT],
    ["off", ADMIN],
    ["yes", TENANT],
    ["1", ADMIN],
    ["admins", ADMIN],
    ["admin", TENANT],
  ];
  for (const [mode, uid] of cases) {
    const who = uid === ADMIN ? "admin" : "tenant";
    // Without `expected` too: closed, the answer is the same.
    for (const body of [legacyBody, { plan: "global", period: "monthly", locale: "fr" }, { plan: "nope", period: "weekly" }, {}]) {
      const r = await call(uid, body, { PLAN_CHECKOUT: mode });
      const label = `PLAN_CHECKOUT=${mode} ${who} ${JSON.stringify(body)}`;
      assert.deepEqual({ status: r.status, body: r.body }, { status: 403, body: { error: "plan_checkout_off" } }, label);
      assert.ok(!has(r.calls, "hyp.createPaymentUrl"), `${label}: createPaymentUrl was called`);
      assert.ok(!has(r.calls, "db.insert"), `${label}: an order row was inserted`);
      assert.ok(!has(r.calls, "db.update"), `${label}: the user row was updated`);
      assert.ok(!has(r.calls, "getPlanPricingMap"), `${label}: the pricing grid was read`);
      assert.ok(!has(r.calls, "logEvent"), `${label}: an event was written`);
      // off: not even a read. "admin": only the role read, nothing else.
      const reads = r.calls.filter((c) => c === "db.select");
      assert.equal(reads.length, mode === "admin" ? 1 : 0, `${label}: DB reads ${JSON.stringify(r.calls)}`);
      refused++;
    }
  }

  // 2. Allowed: "admin" mode for an admin, "on" for a tenant and an admin.
  for (const [mode, uid] of [
    ["admin", ADMIN],
    [" Admin ", ADMIN],
    ["on", TENANT],
    ["ON", ADMIN],
  ] as const) {
    const label = `PLAN_CHECKOUT=${mode} ${uid === ADMIN ? "admin" : "tenant"}`;
    const r = await call(uid, legacyBody, { PLAN_CHECKOUT: mode });
    assert.deepEqual({ status: r.status, body: r.body }, { status: 200, body: { url: "https://hyp.mock.example.test/pay?order=mock" } }, label);
    assert.equal(r.calls.filter((c) => c === "hyp.createPaymentUrl").length, 1, `${label}: createPaymentUrl once`);
    assert.equal(r.calls.filter((c) => c === "db.insert").length, 1, `${label}: one order row`);
    // Allowed but invalid still gets the usual validation answer.
    const bad = await call(uid, { plan: "nope", period: "monthly" }, { PLAN_CHECKOUT: mode });
    assert.deepEqual({ status: bad.status, body: bad.body }, { status: 400, body: { error: "invalid plan" } }, `${label} invalid plan`);
    assert.ok(!has(bad.calls, "hyp.createPaymentUrl") && !has(bad.calls, "db.insert"), `${label} invalid plan wrote or called HYP`);
  }

  // 2b. `expected` is compared, in whole cents and with its currency, before anything is written or sent.
  // The refusal is the same whichever way the amount moved, and says the route's own amount.
  const quiet = (r: { calls: string[] }, label: string) => {
    for (const what of ["db.insert", "db.update", "logEvent", "hyp.createPaymentUrl"]) assert.ok(!has(r.calls, what), `${label}: ${what} in ${JSON.stringify(r.calls)}`);
  };
  const on = { PLAN_CHECKOUT: "on" };
  const euro = (amount: unknown, currency: unknown = "EUR") => ({ ...legacyBody, expected: { amount, currency } });
  for (const [body, amount, currency] of [
    [euro(88), 89, "EUR"],
    [euro(90), 89, "EUR"],
    [euro(88.99), 89, "EUR"],
    [euro(0), 89, "EUR"],
    [euro(89, "ILS"), 89, "EUR"],
    [{ ...euro(89), period: "annual" }, 890, "EUR"],
    [{ ...euro(89), locale: "he" }, 349, "ILS"],
  ] as const) {
    const r = await call(TENANT, body, on);
    assert.deepEqual({ status: r.status, body: r.body }, { status: 409, body: { error: "amount_changed", amount, currency } }, JSON.stringify(body));
    quiet(r, JSON.stringify(body));
    // The answer's amount, sent back with the next click, is taken.
    const next = await call(TENANT, { ...body, expected: { amount: r.body.amount, currency: r.body.currency } }, on);
    assert.equal(next.status, 200, JSON.stringify(body));
  }
  assert.equal((await call(TENANT, euro(89.0000001), on)).status, 200, "the same cents");
  assert.equal((await call(TENANT, { ...legacyBody, expected: { amount: 89, currency: "EUR", minutes: 1 } }, on)).status, 200, "the amount and its currency only");
  for (const expected of [undefined, null, 89, "89", [], {}, { amount: 89 }, { currency: "EUR" }, { amount: "89", currency: "EUR" }, { amount: -1, currency: "EUR" }, { amount: null, currency: "EUR" }, { amount: 89, currency: "USD" }]) {
    const r = await call(TENANT, { ...legacyBody, expected }, on);
    assert.deepEqual({ status: r.status, body: r.body }, { status: 400, body: { error: "expected_required" } }, JSON.stringify(expected));
    quiet(r, JSON.stringify(expected));
  }

  // 3. Signed out: 401, whatever the mode, nothing downstream.
  for (const mode of [undefined, "off", "admin", "on"]) {
    const r = await call(null, legacyBody, { PLAN_CHECKOUT: mode });
    assert.deepEqual({ status: r.status, body: r.body }, { status: 401, body: { error: "unauthorized" } }, `signed out, PLAN_CHECKOUT=${mode}`);
    assert.deepEqual(r.calls, [], `signed out, PLAN_CHECKOUT=${mode}: calls ${JSON.stringify(r.calls)}`);
  }

  // 4. The products path is unchanged, and PLAN_CHECKOUT never touches it.
  for (const pc of [undefined, "off", "admin", "on"]) {
    for (const uid of [TENANT, ADMIN]) {
      const label = `PLAN_CHECKOUT=${pc} ${uid === ADMIN ? "admin" : "tenant"} products`;
      const off = await call(uid, productsBody, { PLAN_CHECKOUT: pc });
      assert.deepEqual({ status: off.status, body: off.body }, { status: 400, body: { error: "product_orders_disabled" } }, `${label}, PRODUCT_ORDERS unset`);
      assert.deepEqual(off.calls, [], `${label}, PRODUCT_ORDERS unset: calls ${JSON.stringify(off.calls)}`);
      const on = await call(uid, productsBody, { PLAN_CHECKOUT: pc, PRODUCT_ORDERS: "on" });
      assert.deepEqual({ status: on.status, body: on.body }, { status: 200, body: { url: "https://hyp.mock.example.test/pay?order=products" } }, `${label}, PRODUCT_ORDERS=on`);
      assert.deepEqual(on.calls, ["createProductsOrder"], `${label}, PRODUCT_ORDERS=on: calls ${JSON.stringify(on.calls)}`);
    }
    const tenantAdminMode = await call(TENANT, productsBody, { PLAN_CHECKOUT: pc, PRODUCT_ORDERS: "admin" });
    assert.equal(tenantAdminMode.status, 400, `PLAN_CHECKOUT=${pc} PRODUCT_ORDERS=admin tenant`);
    const adminAdminMode = await call(ADMIN, productsBody, { PLAN_CHECKOUT: pc, PRODUCT_ORDERS: "admin" });
    assert.equal(adminAdminMode.status, 200, `PLAN_CHECKOUT=${pc} PRODUCT_ORDERS=admin admin`);
    const ambiguous = await call(ADMIN, { ...productsBody, plan: "global" }, { PLAN_CHECKOUT: pc, PRODUCT_ORDERS: "on" });
    assert.deepEqual(ambiguous.body, { error: "ambiguous_body" }, `PLAN_CHECKOUT=${pc} ambiguous body`);
  }

  console.log(`plan-checkout-route: ${refused} refusals (nothing written, HYP never called), admin/on pass, signed out 401, products path unchanged — all passed`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
