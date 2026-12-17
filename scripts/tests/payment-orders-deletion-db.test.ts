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
//   d. the HYP callback on an orphan order (exists, user_id NULL) → the
//      SIGNED-OUT sign-in page of the request's site and whitelisted locale:
//      CCode "0" announced → ?payment=account_gone, any other / no CCode →
//      ?payment=failed (reception /<fr|he|en>/login, vox /<fr|en>/connexion);
//      ONE admin-only payment_for_deleted_account event per return (metadata
//      ids / amounts only, user_id NULL); ONE alert per ORDER however many
//      returns (the REAL alertAdmins ledger, over double channels), its text
//      « non vérifié » with the announced values, nothing stated as fact; NO
//      provider request; the row byte-identical;
//  d2. an unknown order id (a crafted URL) → the billing page's plain failed
//      line as before, no event, no alert; no Order / a cancel unchanged;
//   e. no network request at all.
// Test data the suite PROVOKES (declared): users and payment_orders rows
// inserted by SQL (mock values: example.com, "mock-txn-…", a mock provider
// payload); SITE_HOSTS set to two mock example.com hosts in this process;
// the events the routes write; alert-ledger rows written by the real
// alertAdmins (its e-mail / WhatsApp channels are doubles: nothing is sent). Nothing else is seeded.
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
// Two sites on mock hosts: the callback resolves the payer's site from Host.
const RECEPTION_HOST = "reception.example.com";
const VOX_HOST = "vox.example.com";
process.env.SITE_HOSTS = `reception=${RECEPTION_HOST};vox=${VOX_HOST}`;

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
  const { paymentDeletedAccountDeps } = await import("../../lib/payment-deleted-account");
  const { alertAdmins } = await import("../../lib/alerts");
  // The deleted-account alert: the REAL alertAdmins (its DB ledger is what
  // dedups per order) over DOUBLE channels: one mock admin address, no
  // WhatsApp, a recording e-mail sender (never sent).
  const callsToAlert: string[] = [];
  const sentAlerts: Array<{ to: string; subject: string; body: string }> = [];
  paymentDeletedAccountDeps.alert = (a) => {
    callsToAlert.push(a.key);
    return alertAdmins(a, {
      emailRecipients: async () => ["admin-mock@example.com"],
      whatsappRecipients: async () => [],
      sendEmail: async (to, msg) => {
        sentAlerts.push({ to, ...msg });
        return { ok: true };
      },
      sendWhatsApp: async () => false,
    });
  };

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
    new NextRequest(`http://${RECEPTION_HOST}/api/dashboard/delete-account`, {
      method: "POST",
      body: JSON.stringify({ confirmEmail: mail(PAYER) }),
      headers: { host: RECEPTION_HOST, "content-type": "application/json" },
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

  // ── d. The HYP callback on the orphan orders ──────────────────────────
  // An order that EXISTS with user_id NULL: the SIGNED-OUT sign-in page of
  // the request's site (resolveSite, the same as the billing return) and
  // whitelisted locale: CCode "0" announced → ?payment=account_gone; any
  // other or no CCode → ?payment=failed. ONE admin-only event per return;
  // ONE alert per order (the real ledger dedups); no provider request; the
  // row unchanged.
  const target = async (r: Response) => {
    assert.equal(r.status, 200);
    const mt = /var t=("[^"]*")/.exec(await r.text());
    assert.ok(mt, "the break-out page");
    return JSON.parse(mt[1]) as string;
  };
  const cb = (query: string, hostName: string) =>
    callback.GET(new NextRequest(`http://${hostName}/api/dashboard/hyp/callback?${query}`, { headers: { host: hostName } }));
  const returnQuery = (id: string, ccode: string | null, locale: string) =>
    `Order=${id}${ccode === null ? "" : `&CCode=${ccode}`}&Id=mock-txn-a1&Amount=89&L4digit=9876&ClientName=MockPayerName&locale=${encodeURIComponent(locale)}`;
  const deletedEvents = () =>
    rows<{ user_id: string | null; level: string; metadata: Record<string, unknown>; message: string }>(
      sql`SELECT user_id, level, metadata, message FROM events WHERE event = 'payment_for_deleted_account' ORDER BY created_at, id`,
    );
  const netBefore = network.length;
  const cases: Array<[string, string, string | null, string]> = [
    // [host, locale param, CCode (null = absent), the exact target]
    [RECEPTION_HOST, "he", "0", "/he/login?payment=account_gone"],
    [RECEPTION_HOST, "fr", "0", "/fr/login?payment=account_gone"],
    [RECEPTION_HOST, "en", "0", "/en/login?payment=account_gone"],
    [RECEPTION_HOST, "//evil.example.com", "0", "/fr/login?payment=account_gone"], // the locale whitelist
    [VOX_HOST, "en", "0", "/en/connexion?payment=account_gone"],
    [VOX_HOST, "fr", "0", "/fr/connexion?payment=account_gone"],
    [VOX_HOST, "he", "0", "/fr/connexion?payment=account_gone"], // vox speaks fr / en
    [RECEPTION_HOST, "he", "33", "/he/login?payment=failed"],
    [RECEPTION_HOST, "fr", null, "/fr/login?payment=failed"],
    [VOX_HOST, "en", "33", "/en/connexion?payment=failed"],
    [VOX_HOST, "fr", null, "/fr/connexion?payment=failed"],
  ];
  for (const [h, l, cc, want] of cases) {
    assert.equal(await target(await cb(returnQuery(ORDER_PAID, cc, l), h)), want, `${h} locale ${l} CCode ${String(cc)}`);
  }
  // The failed order (also orphan): no txn id, no amount in the redirect.
  assert.equal(await target(await cb(`Order=${ORDER_FAILED}&CCode=33&locale=fr`, VOX_HOST)), "/fr/connexion?payment=failed");
  const n = cases.length + 1;
  assert.equal(network.length, netBefore, "no provider request (never verified)");
  const evs = await deletedEvents();
  assert.equal(evs.length, n, "one event per return (written on every return)");
  for (const e of evs) {
    assert.equal(e.user_id, null);
    assert.equal(e.level, "error");
    assert.match(e.message, /non vérifié/);
  }
  assert.deepEqual(evs[0].metadata, { orderId: ORDER_PAID, txnId: "mock-txn-a1", amount: 89, currency: "EUR", claimedAmount: "89", ccode: "0" }, "ids / amounts only");
  assert.deepEqual(evs[n - 1].metadata, { orderId: ORDER_FAILED, amount: 6490, currency: "ILS", ccode: "33" }, "no announced txn / amount when the redirect has none");
  assert.ok(!JSON.stringify(evs).includes("9876") && !JSON.stringify(evs).includes("MockPayerName"), "no payload field in the event rows");
  assert.equal(callsToAlert.length, n, "the alert path is reached on every return");
  // ONE alert per ORDER: the same orphan order returned 11 times → one e-mail.
  assert.equal(sentAlerts.length, 2, `one alert per order (${sentAlerts.length} sent for ${n} returns of 2 orders)`);
  const paidAlert = sentAlerts.find((a) => a.body.includes(ORDER_PAID));
  const failedAlert = sentAlerts.find((a) => a.body.includes(ORDER_FAILED));
  assert.ok(paidAlert && failedAlert, "one alert for each order");
  for (const a of [paidAlert, failedAlert]) {
    assert.equal(a.subject, "Retour de paiement pour une commande dont le compte n'existe plus (non vérifié : à contrôler chez HYP)");
    assert.doesNotMatch(`${a.subject}\n${a.body}`, /paiement (reçu|effectué|confirmé)|remboursement (nécessaire|requis|à faire)/i, "nothing stated as fact");
  }
  assert.ok(paidAlert.body.includes("txn id annoncé : mock-txn-a1") && paidAlert.body.includes("montant annoncé : 89 EUR") && paidAlert.body.includes("CCode annoncé : 0"));
  assert.ok(failedAlert.body.includes("txn id annoncé : aucun") && failedAlert.body.includes("montant de la commande : 6490 ILS") && failedAlert.body.includes("CCode annoncé : 33"));
  assert.ok(!JSON.stringify(sentAlerts).includes("9876") && !JSON.stringify(sentAlerts).includes("MockPayerName"), "no payload field in the alerts");
  for (const [name, id] of [
    ["paid", ORDER_PAID],
    ["failed", ORDER_FAILED],
  ] as const) {
    const o = await order(id);
    assert.equal(o.user_id, null);
    assert.equal(o.raw_response, null);
    assert.equal(o.kept, before[name].kept, `the ${name} orphan order unchanged by the callback`);
  }
  console.log(`ok: d. orphan order → the signed-out sign-in page of its site + locale: CCode 0 → ?payment=account_gone, 33 / none → ?payment=failed (reception /<l>/login, vox /<fr|en>/connexion); ${n} returns → ${n} admin-only events, 2 alerts (one per order, « non vérifié », announced values); no provider request; rows unchanged`);

  // ── d2. An unknown order id and every other failure: today's return ───
  // An unknown order (a crafted URL) → the BILLING page's plain failed line,
  // as before; no event, no alert.
  const evCount = (await deletedEvents()).length;
  const alertCalls = callsToAlert.length;
  const UNKNOWN = "00000000-0000-4000-9000-0000000000ff";
  assert.equal(await target(await cb(`Order=${UNKNOWN}&CCode=0&Id=mock-txn-x&Amount=89&locale=he`, RECEPTION_HOST)), "/he/dashboard/billing?payment=failed", "an unknown order");
  assert.equal(await target(await cb(`Order=${UNKNOWN}&CCode=0&locale=en`, VOX_HOST)), "/en/compte/facturation?payment=failed", "an unknown order (vox)");
  assert.equal(await target(await cb(`locale=fr`, RECEPTION_HOST)), "/fr/dashboard/billing?payment=failed", "no Order");
  // A crafted Order that is not a uuid (was a 500: the uuid column threw);
  // target() asserts the 200 break-out page.
  for (const crafted of ["not-a-uuid", "1' OR '1'='1", "00000000-0000-4000-9000-0000000000ff'; DROP TABLE payment_orders;--"]) {
    const res = await cb(`Order=${encodeURIComponent(crafted)}&CCode=0&locale=he`, RECEPTION_HOST);
    assert.equal(await target(res), "/he/dashboard/billing?payment=failed", `a crafted non-uuid Order (${crafted})`);
  }
  assert.ok((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM payment_orders`))[0].n >= 2, "payment_orders untouched by the crafted strings");
  assert.equal(await target(await cb(`cancelled=1&Order=${ORDER_PAID}&locale=fr`, RECEPTION_HOST)), "/fr/dashboard/billing?payment=cancelled", "a cancel");
  assert.equal((await deletedEvents()).length, evCount, "no deleted-account event for them");
  assert.equal(callsToAlert.length, alertCalls, "no alert for them");
  assert.equal(sentAlerts.length, 2);
  assert.equal(network.length, netBefore, "still no provider request");
  console.log("ok: d2. an unknown order id (incl. crafted non-uuid / SQL-ish strings) → /<l>/dashboard/billing?payment=failed (vox /<l>/compte/facturation?payment=failed), no event, no alert; no Order / cancel unchanged");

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
