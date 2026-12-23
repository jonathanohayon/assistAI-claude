// One product family per site, against a THROWAWAY Postgres, through the
// real routes (lib/site-offers.ts: vox = Connect, leads = sales, reception =
// everything until SITE11):
//   1. tenant legacy plan checkout (create-payment { plan }, PLAN_CHECKOUT on);
//   2. tenant product order (create-payment { products }, PRODUCT_ORDERS on);
//   3. tenant plan change (subscription/schedule-change);
//   4. admin PATCH /api/admin/users/[id] { plan };
//   5. internal-set-subscription { plan };
//   6. product trial start, tenant AND admin ?asUserId (a vox TENANT: 404
//      from the site guard first, zero side effects);
//   → vox / leads: 409 wrong_site and ZERO side effects (no row written, no
//     event, the users row byte-identical, no HYP request, no e-mail);
//   → reception: as today; the reverse pinned (a reception account may
//     still be given Connect, SITE11); the sales path allowed for leads;
//   7. an existing vox account already holding a reception plan / product
//      keeps reading it (only NEW grants are refused);
//   8. the site-aware early sender check: email-test and the recap code
//      answer 503 not_configured for a site whose sender is unset (nothing
//      sent, nothing counted), 200 when it is set.
//   9. B1: a vox account orders and renews Connect through the mock HYP and
//      the real callback; closed switches, another product, a free unlimited
//      account and a refused card change nothing.
// HYP is a mock (fixtures/hyp-orders/mock-hyp.ts: fetch refuses any other
// host); the session (@/auth) and the e-mail SDK (resend) are module doubles.
// Plain `npm test` skips it. Run it with:  bash scripts/vox-connect-only-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read from
// the shell. Mock data only (example.com). Dynamic imports only after the
// env checks.

import assert from "node:assert/strict";

const url = process.env.VOXONLY_DB_TEST_URL;
if (!url) {
  console.log("skip: vox-connect-only DB part (no VOXONLY_DB_TEST_URL — see scripts/vox-connect-only-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT|APP_URL|SITE_HOSTS/i.test(k))) {
  throw new Error("refusing to run with provider env set (the suite sets its own mock values)");
}
if (!(globalThis as { __hypOrdersHooks?: boolean }).__hypOrdersHooks) throw new Error("module hooks missing: run through scripts/vox-connect-only-db.sh");
process.env.DATABASE_URL = url;
// Mock values only (fake masof id, example hosts).
process.env.HYP_TERMINAL = "0000000001";
process.env.HYP_PASSP = "mock-passp";
process.env.HYP_KEY = "mock-key";
process.env.APP_URL = "http://app.example.test";
process.env.RESEND_API_KEY = "mock-resend-key";
process.env.INTERNAL_SECRET = "voxonly-mock-internal-secret";
process.env.EMAIL_FROM = "Reception <reception@reception.example.com>";
process.env.EMAIL_FROM_VOX = "Vox <vox@vox.example.com>";
process.env.EMAIL_FROM_LEADS = "Leads <leads@leads.example.com>";
// Every path open, so each refusal below is the SITE rule's, not a switch's.
process.env.PLAN_CHECKOUT = "on";
process.env.PRODUCT_ORDERS = "on";
process.env.CLIENT_AGENT = "all";
process.env.CAMPAIGN_DISPATCH = "on";

type Sent = { from: string; to: string[] };
const g = globalThis as { __campgateSession?: { user: { id: string } } | null; __sentEmails?: Sent[] };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xa0);
const RECEPTION = id(0xa1);
const VOX = id(0xa2);
const LEADS = id(0xa3);
const VOX_LEGACY = id(0xa4); // test data only: a vox account already holding a reception plan + product
const HOST = "app.example.test";

async function main() {
  const mock = await import("./fixtures/hyp-orders/mock-hyp");
  process.env.HYP_API_URL = mock.MOCK_HYP_URL;
  mock.installMockHyp();

  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { siteEmailDeps } = await import("../../lib/site-email");
  const { accountProducts } = await import("../../lib/products");
  const createPayment = await import("../../app/api/dashboard/hyp/create-payment/route");
  const scheduleChange = await import("../../app/api/dashboard/subscription/schedule-change/route");
  const adminUser = await import("../../app/api/admin/users/[userId]/route");
  const internalSet = await import("../../app/api/admin/internal-set-subscription/route");
  const trialRoute = await import("../../app/api/dashboard/products/trial/route");
  const emailTestRoute = await import("../../app/api/dashboard/notifications/email-test/route");
  const codeRoute = await import("../../app/api/dashboard/notifications/email/code/route");

  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const alerts: string[] = [];
  siteEmailDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  siteEmailDeps.log = () => {};

  // ── Setup ────────────────────────────────────────────────────────────
  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM users`);
  const paid = new Date(Date.now() + 20 * 24 * 3600_000).toISOString();
  await exec(sql`INSERT INTO users (id, email, password_hash, role, site, display_name, subscription_status, subscription_plan, subscription_period, paid_until, products, email_verified) VALUES
    (${ADMIN}, 'admin@example.com', 'x', 'admin', 'reception', 'Admin', 'active', 'premium', 'monthly', ${paid}, NULL, true),
    (${RECEPTION}, 'reception@example.com', 'x', 'user', 'reception', 'Owner reception', 'active', 'premium', 'monthly', ${paid}, '{"base":"reception_multi","addons":[]}', true),
    (${VOX}, 'vox@example.com', 'x', 'user', 'vox', 'Owner vox', 'active', 'premium', 'monthly', ${paid}, '{"base":"connect","addons":[]}', true),
    (${LEADS}, 'leads@example.com', 'x', 'user', 'leads', 'Owner leads', 'active', 'premium', 'monthly', ${paid}, '{"base":"reception","addons":[]}', true),
    (${VOX_LEGACY}, 'vox-legacy@example.com', 'x', 'user', 'vox', 'Legacy vox', 'active', 'global', 'monthly', ${paid}, '{"base":"reception","addons":[]}', true)`);
  await exec(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, owner_recap_email) VALUES
    (${RECEPTION}, 'x', 'x', 'recap-reception@example.com'),
    (${VOX}, 'x', 'x', 'recap-vox@example.com'),
    (${LEADS}, 'x', 'x', 'recap-leads@example.com')`);
  const resetLimits = () => exec(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:%'`);

  const req = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    new NextRequest(`http://${HOST}${path}`, {
      method: init.method ?? "POST",
      headers: { host: HOST, "content-type": "application/json", ...(init.headers ?? {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  const as = (userId: string) => {
    g.__campgateSession = { user: { id: userId } };
  };
  const count = async (q: ReturnType<typeof sql>) => ((await exec(q)) as unknown as [{ n: number }])[0].n;
  // Everything a refused call could have touched.
  const snapshot = async () => ({
    users: await exec(sql`SELECT md5(string_agg(u::text, '|' ORDER BY u.id)) AS h FROM users u`),
    orders: await count(sql`SELECT count(*)::int AS n FROM payment_orders`),
    events: await count(sql`SELECT count(*)::int AS n FROM events`),
    trials: await count(sql`SELECT count(*)::int AS n FROM account_product_trials`),
    hyp: mock.hypRequests.length,
    mail: (g.__sentEmails ?? []).length,
  });
  const refused = async (label: string, call: () => Promise<Response>) => {
    const before = await snapshot();
    const res = await call();
    const body = await res.json();
    assert.deepEqual([res.status, body], [409, { error: "wrong_site" }], `${label}: 409 wrong_site`);
    assert.deepEqual(await snapshot(), before, `${label}: zero side effects`);
  };
  console.log("ok: setup (reception, vox, leads, and a legacy vox holding a reception plan)");

  // ── 1. Tenant legacy plan checkout ───────────────────────────────────
  for (const [site, u] of [["vox", VOX], ["leads", LEADS]] as const) {
    as(u);
    for (const plan of ["global", "premium"]) {
      await refused(`checkout ${site} ${plan}`, () => createPayment.POST(req("/api/dashboard/hyp/create-payment", { body: { plan, period: "monthly", locale: "fr" } })));
    }
  }
  as(RECEPTION);
  {
    const hyp = mock.hypRequests.length;
    const r = await createPayment.POST(req("/api/dashboard/hyp/create-payment", { body: { plan: "global", period: "monthly", locale: "fr" } }));
    assert.equal(r.status, 200, `reception checkout as today (${JSON.stringify(await r.clone().json())})`);
    assert.ok(mock.hypRequests.length > hyp, "reception: HYP (mock) signed the order");
  }
  console.log("ok: 1. legacy plan checkout: vox / leads 409 wrong_site, nothing written; reception as today");

  // ── 2. Tenant product order ──────────────────────────────────────────
  const order = (products: { base: string; addons: string[] }, preview = false) =>
    createPayment.POST(req("/api/dashboard/hyp/create-payment", { body: { products, period: "monthly", locale: "fr", ...(preview ? { preview } : {}) } }));
  as(VOX);
  await refused("order vox reception", () => order({ base: "reception", addons: [] }));
  await refused("order vox reception_multi + connect", () => order({ base: "reception_multi", addons: ["connect"] }));
  await refused("order vox preview", () => order({ base: "reception", addons: ["connect"] }, true));
  as(LEADS);
  await refused("order leads reception + sales", () => order({ base: "reception", addons: ["sales"] }));
  await refused("order leads reception + connect", () => order({ base: "reception", addons: ["connect"] }));
  as(RECEPTION);
  {
    // Section 1's order no longer waits.
    await db.execute(sql`UPDATE payment_orders SET expires_at = now() - interval '1 second' WHERE user_id = ${RECEPTION}`);
    // SITE11: pinned, a reception account may still be given Connect (and sales).
    const r = await order({ base: "reception", addons: ["connect", "sales"] });
    assert.equal(r.status, 200, `reception order with connect + sales as today (${JSON.stringify(await r.clone().json())})`);
    assert.ok(typeof ((await r.json()) as { url?: string }).url === "string");
  }
  console.log("ok: 2. product order: vox / leads 409 wrong_site (preview too), nothing written; reception + connect allowed (SITE11 pin)");

  // ── 3. Tenant plan change ────────────────────────────────────────────
  for (const [site, u] of [["vox", VOX], ["leads", LEADS]] as const) {
    as(u);
    await refused(`schedule ${site}`, () => scheduleChange.POST(req("/api/dashboard/subscription/schedule-change", { body: { plan: "global" } })));
  }
  as(VOX);
  {
    // Clearing a schedule is not a grant: still allowed.
    const r = await scheduleChange.POST(req("/api/dashboard/subscription/schedule-change", { body: { plan: null } }));
    assert.equal(r.status, 200);
  }
  as(RECEPTION);
  {
    const r = await scheduleChange.POST(req("/api/dashboard/subscription/schedule-change", { body: { plan: "global" } }));
    assert.equal(r.status, 200, `reception downgrade as today (${JSON.stringify(await r.clone().json())})`);
    const [row] = (await exec(sql`SELECT scheduled_plan FROM users WHERE id = ${RECEPTION}`)) as unknown as [{ scheduled_plan: string }];
    assert.equal(row.scheduled_plan, "global");
  }
  console.log("ok: 3. plan change: vox / leads 409 wrong_site, nothing written; clearing allowed; reception as today");

  // ── 4. Admin PATCH plan ──────────────────────────────────────────────
  as(ADMIN);
  const patch = (u: string, body: unknown) => adminUser.PATCH(req(`/api/admin/users/${u}`, { method: "PATCH", body }), { params: Promise.resolve({ userId: u }) });
  for (const [site, u] of [["vox", VOX], ["leads", LEADS]] as const) {
    await refused(`admin PATCH ${site} plan`, () => patch(u, { plan: "global" }));
    await refused(`admin PATCH ${site} plan + freeUnlimited`, () => patch(u, { plan: "premium", freeUnlimited: true }));
  }
  {
    const r = await patch(RECEPTION, { plan: "global" });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { user: { subscriptionPlan: string } }).user.subscriptionPlan, "global");
  }
  console.log("ok: 4. admin PATCH plan: vox / leads 409 wrong_site, nothing written; reception as today");

  // ── 5. Internal plan set ─────────────────────────────────────────────
  const internal = (body: unknown) =>
    internalSet.POST(req("/api/admin/internal-set-subscription", { body, headers: { "x-internal-secret": "voxonly-mock-internal-secret" } }));
  await refused("internal vox by id", () => internal({ userId: VOX, plan: "global", status: "active" }));
  await refused("internal vox by email", () => internal({ email: "vox@example.com", site: "vox", plan: "global" }));
  await refused("internal leads by id", () => internal({ userId: LEADS, plan: "premium" }));
  {
    // A status-only change is not a plan grant.
    const r = await internal({ userId: VOX, status: "active" });
    assert.equal(r.status, 200);
    const ok = await internal({ userId: RECEPTION, plan: "premium" });
    assert.equal(ok.status, 200, "reception as today");
  }
  console.log("ok: 5. internal-set-subscription: vox / leads plan 409 wrong_site; status-only and reception as today");

  // ── 6. Product trial start, tenant and admin ─────────────────────────
  const trial = (product: string, asUserId?: string) =>
    trialRoute.POST(req(`/api/dashboard/products/trial${asUserId ? `?asUserId=${asUserId}` : ""}`, { body: { product } }));
  // A vox TENANT never reaches the trial decision: products/trial is not a vox
  // route (lib/api/site-route-table.ts, VP 2026-12-08), the site guard answers
  // 404 (empty) with zero side effects. An admin acting for it still gets the
  // decision's 409 wrong_site.
  as(VOX);
  for (const p of ["reception", "reception_multi", "sales", "connect"]) {
    const before = await snapshot();
    const res = await trial(p);
    assert.deepEqual([res.status, await res.text()], [404, ""], `trial tenant vox ${p}: 404 (site guard)`);
    assert.deepEqual(await snapshot(), before, `trial tenant vox ${p}: zero side effects`);
  }
  as(ADMIN);
  for (const p of ["reception", "reception_multi", "sales"]) await refused(`trial admin vox ${p}`, () => trial(p, VOX));
  for (const [who, session, target] of [
    ["tenant", LEADS, undefined],
    ["admin", ADMIN, LEADS],
  ] as const) {
    as(session);
    for (const p of ["reception", "connect"]) await refused(`trial ${who} leads ${p}`, () => trial(p, target));
  }
  // The sales path stays allowed for leads (tenant), and the admin start too.
  as(LEADS);
  {
    const r = await trial("sales");
    assert.equal(r.status, 201, `leads sales trial allowed (${JSON.stringify(await r.clone().json())})`);
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM account_product_trials WHERE user_id = ${LEADS} AND product = 'sales'`), 1);
    const p = await accountProducts(LEADS);
    assert.equal(p.trials.connect.startable, false, "leads: Connect never startable");
  }
  as(ADMIN);
  {
    const r = await trial("sales", RECEPTION);
    assert.equal(r.status, 201, "admin start on reception as today");
  }
  // SITE11: pinned, a reception account is never refused Connect by the
  // site rule (today the flag / cap decides: product_unavailable).
  as(RECEPTION);
  {
    const r = await trial("connect");
    const body = (await r.json()) as { error?: string };
    assert.notEqual(body.error, "wrong_site", "reception may still trial Connect (SITE11)");
  }
  {
    const p = await accountProducts(VOX);
    assert.deepEqual(
      [p.trials.reception.startable, p.trials.sales.startable],
      [false, false],
      "vox: `startable` agrees with the POST (wrong_site)",
    );
  }
  console.log("ok: 6. product trials, tenant + admin: vox / leads refused wrong_site, nothing written; leads sales 201; reception connect not wrong_site");

  // ── 7. Existing holders keep reading ─────────────────────────────────
  {
    const p = await accountProducts(VOX_LEGACY);
    assert.ok(p.entries.includes("reception"), "a vox account already holding reception still reads it");
    const [u] = (await exec(sql`SELECT subscription_plan FROM users WHERE id = ${VOX_LEGACY}`)) as unknown as [{ subscription_plan: string }];
    assert.equal(u.subscription_plan, "global");
    // A NEW grant is refused, even to it.
    as(VOX_LEGACY);
    await refused("legacy vox new plan", () => scheduleChange.POST(req("/api/dashboard/subscription/schedule-change", { body: { plan: "premium" } })));
  }
  console.log("ok: 7. an existing vox reception holder keeps reading it; only new grants are refused");

  // ── 8. The site-aware early sender check ─────────────────────────────
  as(ADMIN);
  for (const [site, u, envName] of [
    ["reception", RECEPTION, "EMAIL_FROM"],
    ["vox", VOX, "EMAIL_FROM_VOX"],
    ["leads", LEADS, "EMAIL_FROM_LEADS"],
  ] as const) {
    const saved = process.env[envName];
    delete process.env[envName];
    try {
      await resetLimits();
      g.__sentEmails = [];
      alerts.length = 0;
      const t = await emailTestRoute.POST(req(`/api/dashboard/notifications/email-test?asUserId=${u}`, { body: { to: `${site}@example.com` } }));
      assert.deepEqual([t.status, await t.json()], [503, { error: "not_configured" }], `email-test ${site} sender unset`);
      const c = await codeRoute.POST(req(`/api/dashboard/notifications/email/code?asUserId=${u}`));
      assert.deepEqual([c.status, await c.json()], [503, { error: "not_configured" }], `code ${site} sender unset`);
      assert.deepEqual(g.__sentEmails, [], `${site}: nothing sent`);
      assert.equal(await count(sql`SELECT count(*)::int AS n FROM app_settings WHERE key LIKE 'rate_limit:%'`), 0, `${site}: nothing counted`);
      assert.equal(await count(sql`SELECT count(*)::int AS n FROM contact_confirmation_codes WHERE user_id = ${u}`), 0, `${site}: no live code`);
      assert.deepEqual(alerts, site === "reception" ? [] : [`site4_email_sender_missing:${site}`, `site4_email_sender_missing:${site}`]);
    } finally {
      process.env[envName] = saved;
    }
    await resetLimits();
    g.__sentEmails = [];
    const t = await emailTestRoute.POST(req(`/api/dashboard/notifications/email-test?asUserId=${u}`, { body: { to: `${site}@example.com` } }));
    assert.equal(t.status, 200, `email-test ${site} sender set (${JSON.stringify(await t.clone().json())})`);
    const c = await codeRoute.POST(req(`/api/dashboard/notifications/email/code?asUserId=${u}`));
    assert.equal(c.status, 200, `code ${site} sender set (${JSON.stringify(await c.clone().json())})`);
    assert.deepEqual(
      (g.__sentEmails ?? []).map((m) => m.from),
      [process.env[envName], process.env[envName]],
      `${site}: from its own sender`,
    );
  }
  console.log("ok: 8. site-aware early check: sender unset → 503 not_configured (nothing sent / counted), set → 200 from the site's sender");

  // ── 9. B1: a vox account orders and renews Connect ───────────────────
  {
    const { DEFAULT_PRODUCT_CATALOGUE } = await import("../../lib/product-catalogue");
    const { addPeriod } = await import("../../lib/billing-activation");
    const { FREE_UNLIMITED_PAID_UNTIL } = await import("../../lib/free-unlimited");
    const callback = await import("../../app/api/dashboard/hyp/callback/route");
    const price = DEFAULT_PRODUCT_CATALOGUE.connect.EUR;
    type U = { subscription_status: string; subscription_plan: string; paid_until: string | Date | null; products: unknown; trial_ends_at: unknown };
    const user = async (u: string) => ((await exec(sql`SELECT subscription_status, subscription_plan, paid_until, products, trial_ends_at FROM users WHERE id = ${u}`)) as unknown as [U])[0];
    const until = (u: U) => new Date(u.paid_until as string).getTime();
    const create = (body: Record<string, unknown> = {}) =>
      createPayment.POST(req("/api/dashboard/hyp/create-payment", { body: { products: { base: "connect", addons: [] }, period: "monthly", locale: "fr", ...body } }));
    const nothing = async (label: string, want: [number, string], call: () => Promise<Response>) => {
      const before = await snapshot();
      const r = await call();
      assert.deepEqual([r.status, await r.json()], [want[0], { error: want[1] }], label);
      assert.deepEqual(await snapshot(), before, `${label}: nothing written, HYP not called, no e-mail`);
    };
    const VOX_TRIAL = id(0xb1); // test data: trial running
    const VOX_ENDED = id(0xb2); // test data: subscription expired 10 days ago
    const VOX_FREE = id(0xb3); // test data: free unlimited
    const day = (n: number) => new Date(Date.now() + n * 24 * 3600_000).toISOString();
    await exec(sql`INSERT INTO users (id, email, password_hash, role, site, display_name, subscription_status, subscription_plan, subscription_period, paid_until, trial_ends_at, products, email_verified) VALUES
      (${VOX_TRIAL}, 'vox-trial@example.com', 'x', 'user', 'vox', 'Trial vox', 'trialing', 'premium', 'monthly', NULL, ${day(5)}, '{"base":"connect","addons":[]}', true),
      (${VOX_ENDED}, 'vox-ended@example.com', 'x', 'user', 'vox', 'Ended vox', 'expired', 'premium', 'monthly', ${day(-10)}, NULL, '{"base":"connect","addons":[]}', true),
      (${VOX_FREE}, 'vox-free@example.com', 'x', 'user', 'vox', 'Free vox', 'active', 'premium', 'monthly', ${FREE_UNLIMITED_PAID_UNTIL.toISOString()}, NULL, '{"base":"connect","addons":[]}', true)`);

    // 9a. Refusals: nothing written, HYP never called.
    as(VOX_TRIAL);
    for (const mode of [undefined, "admin"]) {
      if (mode === undefined) delete process.env.PRODUCT_ORDERS;
      else process.env.PRODUCT_ORDERS = mode;
      await nothing(`PRODUCT_ORDERS=${mode}`, [400, "product_orders_disabled"], () => create());
      // Closed answers first, whatever `expected` holds.
      for (const expected of [null, "x", { amount: 1, currency: "EUR", minutes: 1 }, { amount: price.monthly, currency: "EUR", minutes: price.minutes }])
        await nothing(`PRODUCT_ORDERS=${mode} + expected ${JSON.stringify(expected)}`, [400, "product_orders_disabled"], () => create({ expected }));
    }
    process.env.PRODUCT_ORDERS = "on";
    process.env.CLIENT_AGENT = "admin";
    await nothing("client agent not open to all", [409, "product_unavailable"], () => create());
    process.env.CLIENT_AGENT = "all";
    await nothing("an add-on of another site", [409, "wrong_site"], () => create({ products: { base: "connect", addons: ["sales"] } }));
    as(VOX_FREE);
    await nothing("free unlimited", [409, "free_unlimited"], () => create());
    await nothing("free unlimited, preview", [409, "free_unlimited"], () => create({ preview: true }));
    as(RECEPTION);
    await nothing("a reception account: connect is still no base", [409, "product_unavailable"], () => create());

    // Orders through the real route, pays through the mock HYP and the real callback.
    let txn = 0;
    /** Ends the waiting orders' 30 minutes (one payment at a time per account). */
    const noneWaiting = (u: string) => exec(sql`UPDATE payment_orders SET expires_at = now() - interval '1 second' WHERE user_id = ${u} AND status = 'pending'`);
    const pay = async (u: string, period: "monthly" | "annual", ccode = "0") => {
      as(u);
      const amount = period === "annual" ? price.annual : price.monthly;
      await noneWaiting(u);
      const pre = await create({ period, preview: true });
      assert.equal(pre.status, 200, JSON.stringify(await pre.clone().json()));
      assert.equal(((await pre.json()) as { amount: number }).amount, amount, "the preview: the catalogue's price");
      const r = await create({ period, expected: { amount, currency: "EUR", minutes: price.minutes } });
      assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
      const [row] = (await exec(sql`SELECT id, plan_key, expected_amount, currency, products FROM payment_orders WHERE user_id = ${u} AND status = 'pending' ORDER BY created_at DESC LIMIT 1`)) as unknown as [
        { id: string; plan_key: string; expected_amount: number; currency: string; products: Array<{ kind: string; product: string }> },
      ];
      assert.deepEqual([row.plan_key, Number(row.expected_amount), row.currency], ["premium", amount, "EUR"]);
      assert.deepEqual(row.products.map((l) => [l.kind, l.product]), [["base", "connect"]], "one line: connect");
      const signed = mock.hypRequests.at(-1)!.params;
      assert.deepEqual([signed.What, signed.Order, signed.Amount, signed.Coin], ["SIGN", row.id, amount.toFixed(2), "3"], "what HYP is asked to charge");
      mock.verifyAnswers[row.id] = { CCode: ccode, Id: `mock-txn-b1-${++txn}`, Order: row.id, Amount: amount.toFixed(2), Coin: "3" };
      const back = () => callback.GET(req(`/api/dashboard/hyp/callback?locale=fr&${mock.hypReturn(row.id)}`, { method: "GET" }));
      return { back, orderId: row.id, amount };
    };

    // 9b. From the trial: active for one month, the trial cleared, the record and the plan key unchanged.
    {
      g.__sentEmails = [];
      const t0 = Date.now();
      const { back, orderId } = await pay(VOX_TRIAL, "monthly");
      assert.match(await (await back()).text(), /paid=1/);
      const t1 = Date.now();
      const u = await user(VOX_TRIAL);
      assert.deepEqual([u.subscription_status, u.subscription_plan, u.products, u.trial_ends_at], ["active", "premium", { base: "connect", addons: [] }, null]);
      assert.ok(until(u) >= addPeriod(new Date(t0), "monthly").getTime() && until(u) <= addPeriod(new Date(t1), "monthly").getTime(), "one month from the payment");
      assert.deepEqual((g.__sentEmails ?? []).map((m) => m.from), [process.env.EMAIL_FROM_VOX], "one confirmation, from the vox sender");
      // The same return twice: nothing more.
      const before = await snapshot();
      assert.match(await (await back()).text(), /paid=1/);
      // HYP is asked to verify again (hyp + 1); nothing is written or sent.
      assert.deepEqual(await snapshot(), { ...before, hyp: before.hyp + 1 }, "a second return changes nothing");
      assert.equal(await count(sql`SELECT count(*)::int AS n FROM payment_orders WHERE id = ${orderId} AND status = 'paid'`), 1);
    }
    // 9c. An early renewal starts where the paid period ends: no day lost.
    {
      const before = await user(VOX_TRIAL);
      const { back } = await pay(VOX_TRIAL, "annual");
      assert.match(await (await back()).text(), /paid=1/);
      assert.equal(until(await user(VOX_TRIAL)), addPeriod(new Date(until(before)), "annual").getTime(), "one year after the period already paid");
    }
    // 9d. An expired account pays: active again, from today.
    {
      const t0 = Date.now();
      const { back } = await pay(VOX_ENDED, "monthly");
      assert.match(await (await back()).text(), /paid=1/);
      const u = await user(VOX_ENDED);
      assert.equal(u.subscription_status, "active");
      assert.ok(until(u) >= addPeriod(new Date(t0), "monthly").getTime(), "a full month from the payment");
    }
    // 9e. A refused card changes nothing: neither the account nor the order.
    {
      const before = await user(VOX_ENDED);
      const { back, orderId } = await pay(VOX_ENDED, "monthly", "33");
      assert.match(await (await back()).text(), /payment=failed/);
      assert.deepEqual(await user(VOX_ENDED), before, "the account is unchanged");
      assert.equal(await count(sql`SELECT count(*)::int AS n FROM payment_orders WHERE id = ${orderId} AND status = 'pending'`), 1);
    }
    // 9e2. The payment's return with its amount changed, or without its signature: nothing activated.
    {
      const before = await user(VOX_ENDED);
      const { orderId, amount } = await pay(VOX_ENDED, "monthly");
      const good = mock.hypReturn(orderId);
      const asked = mock.hypRequests.length;
      for (const [query, verified] of [
        [good.replace(`Amount=${amount.toFixed(2)}`, "Amount=1.00"), 1],
        [good.replace("Sign=mock", "Sign="), 0],
        [good.replace("&Sign=mock", ""), 0],
      ] as const) {
        assert.notEqual(query, good);
        const n = mock.hypRequests.length;
        const res = await callback.GET(req(`/api/dashboard/hyp/callback?locale=fr&${query}`, { method: "GET" }));
        assert.match(await res.text(), /payment=failed/);
        assert.equal(mock.hypRequests.length - n, verified, "unsigned: HYP is not asked");
      }
      assert.equal(mock.hypRequests.length, asked + 1);
      assert.deepEqual(await user(VOX_ENDED), before, "the account is unchanged");
      assert.equal(await count(sql`SELECT count(*)::int AS n FROM payment_orders WHERE id = ${orderId} AND status = 'pending'`), 1);
    }
    // 9f. « Payer » agrees to what was shown: any difference is refused BEFORE an order exists.
    {
      // The order left waiting by 9e2: said first, whatever the body.
      as(VOX_ENDED);
      for (const more of [{ preview: true }, {}]) {
        const r = await create(more);
        assert.deepEqual([r.status, ((await r.json()) as { error: string }).error], [409, "order_pending"]);
      }
      await noneWaiting(VOX_ENDED);
      as(VOX_ENDED);
      const right = { amount: price.monthly, currency: "EUR", minutes: price.minutes };
      for (const expected of [undefined, null, "49", {}, { ...right, amount: String(right.amount) }, { amount: right.amount, currency: "EUR" }])
        await nothing(`expected ${JSON.stringify(expected)}`, [400, "expected_required"], () => create({ expected }));
      const preview = (await (await create({ preview: true })).json()) as Record<string, unknown>;
      const { preview: flag, ...quoted } = preview;
      assert.equal(flag, true);
      for (const [label, expected] of [
        ["one cent more", { ...right, amount: right.amount + 0.01 }],
        ["one cent less", { ...right, amount: right.amount - 0.01 }],
        ["another currency", { ...right, currency: "ILS" }],
        ["more minutes shown", { ...right, minutes: right.minutes + 1 }],
      ] as const) {
        const before = await snapshot();
        const r = await create({ expected });
        // Exactly the price step's fields: nothing internal beside them.
        assert.deepEqual([r.status, await r.json()], [409, { error: "amount_changed", ...quoted }], label);
        assert.deepEqual(await snapshot(), before, `${label}: nothing written, HYP not called, no e-mail`);
      }
      // The account's own refusals come before the amount, session first of all.
      g.__campgateSession = null;
      const beforeOut = await snapshot();
      assert.equal((await create({ expected: { ...right, amount: 1 } })).status, 401, "signed out before anything else");
      assert.deepEqual(await snapshot(), beforeOut);
      as(VOX_FREE);
      await nothing("free unlimited before the amount", [409, "free_unlimited"], () => create({ expected: { ...right, amount: 1 } }));
      as(VOX_ENDED);
      // Presence: the same request with the right figures is an order, charged at the server's amount.
      const orders = () => count(sql`SELECT count(*)::int AS n FROM payment_orders WHERE user_id = ${VOX_ENDED}`);
      const n = await orders();
      const ok = await create({ expected: { ...right, more: "ignored" } });
      assert.deepEqual([ok.status, await orders()], [200, n + 1]);
      assert.equal(mock.hypRequests.at(-1)!.params.Amount, price.monthly.toFixed(2));
    }
    console.log("ok: 9. B1: vox orders and renews connect (trial, early renewal, expired); refused card, closed switches and free unlimited change nothing");
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
