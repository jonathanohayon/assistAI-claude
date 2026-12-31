// SITE10, the leads site (sales only), end to end against a THROWAWAY
// Postgres, through the REAL routes and handlers:
//   0. leads CLOSED (SITES_LIVE unset): the e-mail sign-up answers
//      site_closed, Google refuses, nothing is written;
//   1. leads OPEN (SITES_LIVE=leads), CAMPAIGN_DISPATCH=dry:
//      sign-up (the sales record, the sales door, the sales trial row, the
//      leads verification e-mail) → onboarding (200 short path, no number,
//      zero Twilio) → GET /api/dashboard/leads (dispatchMode "dry", the
//      sales-only menu) → an outbound agent → a campaign → contacts → the
//      test call (409 no_caller_id: a leads account has no number, nothing
//      dialled, nothing counted) → start (dry: nothing dialled) → the sales
//      order 409 sales_not_open (preview too, zero side effects, no HYP
//      request) and the sales trial start product_unavailable;
//   2. the campaigns gate, every gated route: reception and vox accounts
//      (any plan, even holding sales) → 403, as today (a vox account's
//      writes: 404 from the site guard first, lib/api/site-guard.ts); a leads account
//      without sales → 403; a leads account with sales but leads not live →
//      403; nothing written by any refusal;
//   3. no inbound route, ever: the admin number (409 wrong_site), the
//      connector number claim (409 wrong_site), the onboarding (no number):
//      zero phone_numbers rows for the leads account;
//   4. CAMPAIGN_DISPATCH=on: the leads sign-up trial is capped by its sales
//      trial row, both orders (30 min used on day 0 → skipped; 7 days passed
//      with 0 min used → skipped); the trial-cleanup cron never warns or
//      pauses a leads account (no 14-day account trial), while a reception
//      account with the same dates is warned / paused as today; the sales base bought
//      through a mock HYP (149 € / monthly, plan key premium, paid by the
//      callback → products { base: sales }, active; the order e-mail from the
//      leads sender with leads links); a dispatch tick then dials via the
//      fake with the DEFAULT caller id (#494's rule for an empty campaign
//      caller id: lib/campaigns/from-number.ts dialCallerId → undefined); the
//      test call has no default (#494: the campaign's owned number, else the
//      account's oldest number; a leads account owns none → 409 no_caller_id).
// Test data the suite PROVOKES (declared): the leads account's
// email_verified set by SQL (the code step is the verification suite's);
// the campaign's call_window widened to 0-24 UTC by SQL (normalizeCallWindow
// caps endHour at 23); one campaign_calls row of 1800 s inserted by SQL to
// exhaust the sales trial, deleted after; the sales trial row's dates and
// users.trial_ends_at moved by SQL to put each clock in its window.
// HYP is a mock (fixtures/hyp-orders/mock-hyp.ts: fetch refuses any other
// host); the session (@/auth), the dial and the e-mail SDK (resend) are
// module doubles (fixtures/site10-leads/hooks.mjs). Plain `npm test` skips
// it. Run it with:  bash scripts/site10-leads-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read from
// the shell. Mock data only (example.com, +1555). Dynamic imports only after
// the env checks.

import assert from "node:assert/strict";

import { sale } from "./lib/call-centres-agent-samples";

const url = process.env.SITE10_DB_TEST_URL;
if (!url) {
  console.log("skip: SITE10 leads DB part (no SITE10_DB_TEST_URL — see scripts/site10-leads-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /HYP|^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT|APP_URL|SITE_HOSTS|SITES_LIVE|CAMPAIGN_DISPATCH/i.test(k))) {
  throw new Error("refusing to run with provider env set (the suite sets its own mock values)");
}
if (!(globalThis as { __site10Hooks?: boolean }).__site10Hooks) throw new Error("module hooks missing: run through scripts/site10-leads-db.sh");
process.env.DATABASE_URL = url;
// The sign-up code is keyed per address under AUTH_SECRET (lib/verification-limits/policy.ts).
process.env.AUTH_SECRET ??= "mock-auth-secret-site10-leads-db";
// Mock values only (fake masof id, example hosts).
process.env.HYP_TERMINAL = "0000000001";
process.env.HYP_PASSP = "mock-passp";
process.env.HYP_KEY = "mock-key";
process.env.APP_URL = "http://app.example.test";
process.env.SITE_HOSTS = "reception=app.example.test;leads=leads.example.test;vox=vox.example.test";
process.env.RESEND_API_KEY = "mock-resend-key";
process.env.INTERNAL_SECRET = "site10-mock-internal-secret";
process.env.EMAIL_FROM = "Reception <reception@reception.example.com>";
process.env.EMAIL_FROM_VOX = "Vox <vox@vox.example.com>";
process.env.EMAIL_FROM_LEADS = "Leads <leads@leads.example.com>";
process.env.PRODUCT_ORDERS = "on";

type Sent = { from: string; to: string[]; subject: string; text: string; html: string };
const g = globalThis as {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __campgateDials?: Array<Record<string, unknown>>;
  __sentEmails?: Sent[];
};
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x10a0);
const RECEPTION_PREMIUM = id(0x10a1);
const RECEPTION_GLOBAL = id(0x10a2);
const VOX = id(0x10a3);
const LEADS_BARE = id(0x10a4); // test data: a leads account WITHOUT sales (record = reception)
const HOST = "app.example.test";

async function main() {
  const mock = await import("./fixtures/hyp-orders/mock-hyp");
  process.env.HYP_API_URL = mock.MOCK_HYP_URL;
  mock.installMockHyp();

  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { siteEmailDeps } = await import("../../lib/site-email");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const { signupDeps } = await import("../../lib/verification-limits/deps");
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { claimNumber } = await import("../../lib/connectors/numbers");
  const { saveAgent } = await import("../../lib/call-centres-api/agent");
  const { checkAgentInput } = await import("../../lib/call-centres-api/agent-input");
  const R = {
    provision: await import("../../app/api/onboarding/provision/route"),
    leads: await import("../../app/api/dashboard/leads/route"),
    campaigns: await import("../../app/api/dashboard/campaigns/route"),
    campaign: await import("../../app/api/dashboard/campaigns/[id]/route"),
    contacts: await import("../../app/api/dashboard/campaigns/[id]/contacts/route"),
    imp: await import("../../app/api/dashboard/campaigns/[id]/import/route"),
    status: await import("../../app/api/dashboard/campaigns/[id]/status/route"),
    testCall: await import("../../app/api/dashboard/campaigns/[id]/test-call/route"),
    results: await import("../../app/api/dashboard/campaigns/[id]/results/route"),
    learn: await import("../../app/api/dashboard/campaigns/learn/route"),
    agents: await import("../../app/api/dashboard/outbound-agents/route"),
    agent: await import("../../app/api/dashboard/outbound-agents/[id]/route"),
    createPayment: await import("../../app/api/dashboard/hyp/create-payment/route"),
    callback: await import("../../app/api/dashboard/hyp/callback/route"),
    trial: await import("../../app/api/dashboard/products/trial/route"),
    adminNumbers: await import("../../app/api/admin/numbers/route"),
  };

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? [...r] : r.rows;
  };
  const one = async (q: ReturnType<typeof sql>) => (await rows(q))[0];
  const count = async (q: ReturnType<typeof sql>) => Number((await one(q)).n);
  const alerts: string[] = [];
  siteEmailDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  siteEmailDeps.log = () => {};
  const sent = () => g.__sentEmails ?? [];
  const dials = () => g.__campgateDials ?? [];
  const as = (userId: string | null) => {
    g.__campgateSession = userId ? { user: { id: userId, email: `${userId.slice(-4)}@example.com` } } : null;
  };
  const req = (path: string, init: { method?: string; body?: unknown } = {}) =>
    new NextRequest(`http://${HOST}${path}`, {
      method: init.method ?? "POST",
      headers: { host: HOST, "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  const ctx = (v: string) => ({ params: Promise.resolve({ id: v }) });
  const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, unknown> });
  // Everything a refused call could have touched.
  const snapshot = async () => ({
    users: await one(sql`SELECT md5(string_agg(u::text, '|' ORDER BY u.id)) AS h FROM users u`),
    orders: await count(sql`SELECT count(*)::int AS n FROM payment_orders`),
    campaigns: await one(sql`SELECT md5(coalesce(string_agg(c::text, '|' ORDER BY c.id), '')) AS h FROM campaigns c`),
    contacts: await count(sql`SELECT count(*)::int AS n FROM campaign_contacts`),
    agents: await count(sql`SELECT count(*)::int AS n FROM outbound_agents`),
    numbers: await count(sql`SELECT count(*)::int AS n FROM phone_numbers`),
    trials: await count(sql`SELECT count(*)::int AS n FROM account_product_trials`),
    hyp: mock.hypRequests.length,
    mail: sent().length,
    dials: dials().length,
  });

  // ── Setup ────────────────────────────────────────────────────────────
  await db.execute(sql`DELETE FROM events`);
  await db.execute(sql`DELETE FROM users`);
  const paid = new Date(Date.now() + 20 * 24 * 3600_000).toISOString();
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, site, display_name, subscription_status, subscription_plan, subscription_period, paid_until, products, email_verified) VALUES
    (${ADMIN}, 'admin@example.com', 'x', 'admin', 'reception', 'Admin', 'active', 'premium', 'monthly', ${paid}, NULL, true),
    (${RECEPTION_PREMIUM}, 'premium@example.com', 'x', 'user', 'reception', 'Reception premium', 'active', 'premium', 'monthly', ${paid}, '{"base":"reception_multi","addons":["sales"]}', true),
    (${RECEPTION_GLOBAL}, 'global@example.com', 'x', 'user', 'reception', 'Reception global', 'active', 'global', 'monthly', ${paid}, NULL, true),
    (${VOX}, 'vox@example.com', 'x', 'user', 'vox', 'Vox', 'active', 'premium', 'monthly', ${paid}, '{"base":"connect","addons":["sales"]}', true),
    (${LEADS_BARE}, 'leads-bare@example.com', 'x', 'user', 'leads', 'Leads bare', 'active', 'premium', 'monthly', ${paid}, '{"base":"reception","addons":[]}', true)`);
  console.log("ok: setup (admin, reception premium + global, vox, a leads account without sales)");

  // ── 0. Leads closed: no account ──────────────────────────────────────
  const signupInput = { email: "owner@leads.example.com", password: "mock-password-123", locale: "fr", ip: "203.0.113.10" };
  const leadsSignup = { ...signupDeps, site: async () => "leads" as const };
  {
    const before = await snapshot();
    assert.deepEqual(await signupWithEmail(signupInput, leadsSignup), { ok: false, error: "site_closed" });
    const jar = { get: () => undefined, delete: () => undefined };
    assert.equal(await googleSignIn({ account: { provider: "google" }, profile: { email: "g@leads.example.com", name: "G" } }, jar, { site: async () => "leads" }), false);
    assert.deepEqual(await snapshot(), before, "leads closed: nothing written, nothing sent");
  }
  console.log("ok: 0. SITES_LIVE unset: leads sign-up site_closed, Google refused, nothing written");

  // ── 1. Leads open, dispatch dry ──────────────────────────────────────
  process.env.SITES_LIVE = "leads";
  process.env.CAMPAIGN_DISPATCH = "dry";
  const signed = await signupWithEmail(signupInput, leadsSignup);
  assert.equal(signed.ok, true, `leads sign-up (${JSON.stringify(signed)})`);
  assert.deepEqual(signed, { ok: true, next: "check_inbox", email: "owner@leads.example.com" });
  const LEADS = String((await one(sql`SELECT id FROM users WHERE site = 'leads' AND email = 'owner@leads.example.com'`)).id);
  {
    const u = await one(sql`SELECT site, door, products, subscription_status, subscription_plan FROM users WHERE id = ${LEADS}`);
    assert.deepEqual(u, { site: "leads", door: "sales", products: { base: "sales", addons: [] }, subscription_status: "trialing", subscription_plan: "premium" });
    assert.deepEqual((await rows(sql`SELECT product, minutes_included FROM account_product_trials WHERE user_id = ${LEADS}`)).map((r) => [r.product, r.minutes_included]), [["sales", 30]]);
    // ONE trial: users.trial_ends_at is the sales trial's end (7 d), never the 14-day account trial.
    const t = await one(sql`SELECT extract(epoch from (u.trial_ends_at - p.started_at))::int AS s, (u.trial_ends_at = p.ends_at) AS same FROM users u JOIN account_product_trials p ON p.user_id = u.id WHERE u.id = ${LEADS}`);
    assert.deepEqual(t, { s: 7 * 24 * 3600, same: true }, "leads: no 14-day account trial");
    const mail = sent().at(-1)!;
    assert.equal(mail.from, "Leads <leads@leads.example.com>", "the verification e-mail: leads sender");
    assert.deepEqual(mail.to, ["owner@leads.example.com"]);
  }
  await db.execute(sql`UPDATE users SET email_verified = true WHERE id = ${LEADS}`); // declared test data
  as(LEADS);
  {
    const before = await snapshot();
    const r = await json(await R.provision.POST(req("/api/onboarding/provision", { body: { countryCode: "US", areaCode: "555" } })));
    assert.deepEqual(r, { status: 200, body: { ok: true, site: "leads", phoneNumber: null, next: "/dashboard/sales" } });
    assert.deepEqual(await snapshot(), before, "onboarding: nothing bought, nothing written");
  }
  {
    const r = await json(await R.leads.GET(new Request("http://test.local/api/dashboard/leads")));
    assert.equal(r.status, 200);
    assert.equal(r.body.dispatchMode, "dry");
    assert.deepEqual(r.body.sales, { state: "owned" }, "dry: the workspace is real (the page says aperçu from dispatchMode)");
    const nav = r.body.nav as { id: string; items: { id: string; href: string }[] }[];
    assert.deepEqual(nav.map((b) => [b.id, b.items.map((i) => i.id)]), [["products", ["sales"]], ["shared", ["billing", "settings"]]], "sales family only");
    as(RECEPTION_PREMIUM);
    assert.deepEqual(await json(await R.leads.GET(new Request("http://test.local/api/dashboard/leads"))), { status: 404, body: { error: "not_found" } }, "reception: no leads data");
    as(LEADS);
  }
  const agent = await json(await R.agents.POST(req("/api/dashboard/outbound-agents", { body: { name: "Leads agent" } })));
  assert.equal(agent.status, 201, `agent created (${JSON.stringify(agent.body)})`);
  const agentId = (agent.body.agent as { id: string }).id;
  const created = await json(await R.campaigns.POST(req("/api/dashboard/campaigns", { body: { name: "Leads campaign", agentId } })));
  assert.equal(created.status, 201, `campaign created (${JSON.stringify(created.body)})`);
  const campaignId = (created.body.campaign as { id: string }).id;
  assert.equal((created.body.campaign as { fromNumber: string }).fromNumber, "", "no caller id: a leads account owns no number");
  await db.execute(sql`UPDATE campaigns SET call_window = ${JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24, respectDnc: true })}::jsonb WHERE id = ${campaignId}`); // declared test data
  const added = await json(await R.contacts.POST(req(`/api/dashboard/campaigns/${campaignId}/contacts`, { body: { contacts: [{ phoneNumber: "+15550101001", contactName: "A" }, { phoneNumber: "+15550101002", contactName: "B" }] } }), ctx(campaignId)));
  assert.equal(added.status, 200, `contacts (${JSON.stringify(added.body)})`);
  {
    const before = await snapshot();
    const limits = await count(sql`SELECT count(*)::int AS n FROM app_settings WHERE key LIKE 'rate_limit:%'`);
    const r = await json(await R.testCall.POST(req(`/api/dashboard/campaigns/${campaignId}/test-call`, { body: { phoneNumber: "+15550101009" } }), ctx(campaignId)));
    assert.deepEqual(r, { status: 409, body: { error: "no_caller_id" } }, "#494: the test call falls back to the oldest number; a leads account owns none → 409 no_caller_id");
    assert.deepEqual(await snapshot(), before, "test call: nothing dialled, no contact written");
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM app_settings WHERE key LIKE 'rate_limit:%'`), limits, "nothing counted against the cap");
  }
  {
    const r = await json(await R.status.POST(req(`/api/dashboard/campaigns/${campaignId}/status`, { body: { action: "start" } }), ctx(campaignId)));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(dials().length, 0, "dry start: nothing dialled");
    const tick = await dispatchDueJobs(10, "cron");
    assert.equal(tick.dialed, 0, "dry tick: nothing dialled");
    assert.equal(dials().length, 0);
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM campaign_contacts WHERE campaign_id = ${campaignId} AND status = 'queued'`), 2, "dry: contacts untouched");
  }
  const order = (preview = false) =>
    R.createPayment.POST(req("/api/dashboard/hyp/create-payment", { body: { products: { base: "sales", addons: [] }, period: "monthly", locale: "fr", ...(preview ? { preview } : {}) } }));
  for (const mode of ["dry", "off"]) {
    process.env.CAMPAIGN_DISPATCH = mode;
    for (const preview of [false, true]) {
      const before = await snapshot();
      assert.deepEqual(await json(await order(preview)), { status: 409, body: { error: "sales_not_open" } }, `${mode}${preview ? " preview" : ""}: sales_not_open`);
      assert.deepEqual(await snapshot(), before, `${mode}: zero side effects, no HYP request`);
    }
    const t = await json(await R.trial.POST(req("/api/dashboard/products/trial", { body: { product: "sales" } })));
    assert.equal(t.status, 409, `${mode}: the sales trial start is refused (${JSON.stringify(t.body)})`);
    assert.equal(t.body.error, "product_unavailable", `${mode}: the sales trial is behind CAMPAIGN_DISPATCH too`);
  }
  // Another product on leads: wrong_site, whatever the dispatch mode.
  assert.deepEqual(await json(await R.createPayment.POST(req("/api/dashboard/hyp/create-payment", { body: { products: { base: "reception", addons: [] }, period: "monthly", locale: "fr" } }))), { status: 409, body: { error: "wrong_site" } });
  process.env.CAMPAIGN_DISPATCH = "dry";
  console.log("ok: 1. dry: sign-up (sales, leads sender) → onboarding (no number) → agent → campaign → test call 409 no_caller_id → start (no dial); order 409 sales_not_open; sales trial product_unavailable");

  // ── 2. The campaigns gate, every gated route ─────────────────────────
  const gated = (cid: string, aid: string): [string, () => Promise<Response>][] => [
    ["POST campaigns", () => R.campaigns.POST(req("/api/dashboard/campaigns", { body: { name: "x" } }))],
    ["PATCH campaign", () => R.campaign.PATCH(req(`/api/dashboard/campaigns/${cid}`, { method: "PATCH", body: { name: "y" } }), ctx(cid))],
    ["DELETE campaign", () => R.campaign.DELETE(req(`/api/dashboard/campaigns/${cid}`, { method: "DELETE" }), ctx(cid))],
    ["POST contacts", () => R.contacts.POST(req(`/api/dashboard/campaigns/${cid}/contacts`, { body: { contacts: [{ phoneNumber: "+15550101003" }] } }), ctx(cid))],
    ["POST import", () => R.imp.POST(req(`/api/dashboard/campaigns/${cid}/import`, { body: { sheetUrl: "https://example.com/x" } }), ctx(cid))],
    ["POST status", () => R.status.POST(req(`/api/dashboard/campaigns/${cid}/status`, { body: { action: "pause" } }), ctx(cid))],
    ["POST test-call", () => R.testCall.POST(req(`/api/dashboard/campaigns/${cid}/test-call`, { body: { phoneNumber: "+15550101009" } }), ctx(cid))],
    ["GET results", () => R.results.GET(req(`/api/dashboard/campaigns/${cid}/results`, { method: "GET" }), ctx(cid))],
    ["POST learn", () => R.learn.POST(req("/api/dashboard/campaigns/learn", { body: { urls: ["https://example.com"] } }))],
    ["POST outbound-agents", () => R.agents.POST(req("/api/dashboard/outbound-agents", { body: { name: "x" } }))],
    ["PATCH outbound-agent", () => R.agent.PATCH(req(`/api/dashboard/outbound-agents/${aid}`, { method: "PATCH", body: { name: "y" } }), ctx(aid))],
    ["DELETE outbound-agent", () => R.agent.DELETE(req(`/api/dashboard/outbound-agents/${aid}`, { method: "DELETE" }), ctx(aid))],
  ];
  const refused403 = async (label: string, who: string) => {
    as(who);
    for (const [name, call] of gated(campaignId, agentId)) {
      const before = await snapshot();
      const res = await call();
      // A vox account's WRITES are refused by the site guard first
      // (lib/api/site-guard.ts, campaigns = reception + leads): 404, empty.
      // Its reads (GET results) still answer the plan gate's 403.
      if (who === VOX && !name.startsWith("GET ")) {
        assert.equal(res.status, 404, `${label}: ${name} → 404 (site guard)`);
        assert.equal(await res.text(), "", `${label}: ${name} → empty body`);
      } else {
        const r = await json(res);
        assert.deepEqual(r, { status: 403, body: { error: "plan_feature_required", feature: "outbound_campaigns" } }, `${label}: ${name} → 403`);
      }
      assert.deepEqual(await snapshot(), before, `${label}: ${name} writes nothing`);
    }
  };
  for (const mode of ["dry", "on"]) {
    process.env.CAMPAIGN_DISPATCH = mode;
    await refused403(`reception premium + sales (${mode})`, RECEPTION_PREMIUM);
    await refused403(`reception global (${mode})`, RECEPTION_GLOBAL);
    await refused403(`vox + sales (${mode})`, VOX);
    await refused403(`leads without sales (${mode})`, LEADS_BARE);
  }
  process.env.CAMPAIGN_DISPATCH = "dry";
  // The leads account holding sales, but leads not live: closed again.
  delete process.env.SITES_LIVE;
  await refused403("leads with sales, SITES_LIVE unset", LEADS);
  process.env.SITES_LIVE = "leads";
  // Admin: as today.
  as(ADMIN);
  assert.equal((await R.campaigns.POST(req("/api/dashboard/campaigns", { body: { name: "admin campaign" } }))).status, 201, "admin: as today");
  console.log("ok: 2. campaigns gate: reception / vox (even holding sales), leads without sales, leads not live → 403 on 12 routes, nothing written; leads with sales allowed; admin as today");

  // ── 3. No inbound route, ever ────────────────────────────────────────
  as(ADMIN);
  {
    const before = await snapshot();
    const r = await json(await R.adminNumbers.POST(req("/api/admin/numbers", { body: { userId: LEADS, phoneNumber: "+15550102001" } })));
    assert.deepEqual(r, { status: 409, body: { error: "wrong_site" } }, "admin number for leads: 409 wrong_site");
    assert.deepEqual(await snapshot(), before);
  }
  {
    const before = await snapshot();
    // A valid offer token (the claim checks it first), under a mock SECRETS_KEY set for this call only: the refusal
    // must be the site's, not the offer's nor the country's (IL: the one always open). The rest of this suite runs without SECRETS_KEY, as before.
    const keyBefore = [process.env.SECRETS_KEY, process.env.SECRETS_KEY_ID] as const;
    process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
    process.env.SECRETS_KEY_ID = "mocktest";
    const { offerFor } = await import("./fixtures/connector-numbers/offer");
    const r = await claimNumber({ userId: LEADS } as never, "dry", {
      country: "IL",
      e164: "+15550102002",
      idempotencyKey: "00000000-0000-4000-8000-00000000c1a1",
      connectorId: "00000000-0000-4000-8000-00000000c0c0",
      offerToken: offerFor(LEADS, "00000000-0000-4000-8000-00000000c0c0", "+15550102002"),
    } as never);
    for (const [k, v] of [["SECRETS_KEY", keyBefore[0]], ["SECRETS_KEY_ID", keyBefore[1]]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    assert.deepEqual([r.status, r.body], [409, { error: "wrong_site" }], "connector number claim for leads: 409 wrong_site");
    const after = await snapshot();
    assert.deepEqual({ ...after, users: null }, { ...before, users: null }, "claim: nothing bought or written");
  }
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${LEADS}`), 0, "the leads account holds no number");
  console.log("ok: 3. no inbound route for leads: admin number 409, connector claim 409, onboarding buys nothing; zero phone_numbers rows");

  // ── 4. Dispatch on ───────────────────────────────────────────────────
  process.env.CAMPAIGN_DISPATCH = "on";
  as(LEADS);
  // 4a. On its sign-up trial, the leads account is capped by its sales trial row.
  const [contact] = await rows(sql`SELECT id FROM campaign_contacts WHERE campaign_id = ${campaignId} LIMIT 1`);
  await db.execute(sql`INSERT INTO campaign_calls (campaign_id, contact_id, user_id, duration_seconds) VALUES (${campaignId}, ${contact.id as string}, ${LEADS}, 1800)`); // declared test data
  {
    const r = await dispatchDueJobs(10, "cron");
    assert.equal(r.dialed, 0, "the exhausted sales trial: not dialled");
    assert.equal(dials().length, 0);
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM events WHERE event = 'campaign_dial_skipped' AND user_id = ${LEADS}`), 1, "one skipped event");
  }
  await db.execute(sql`DELETE FROM campaign_calls WHERE user_id = ${LEADS}`);
  // 4a'. Time first: 7 days passed, 0 minutes used → not dialled either.
  await db.execute(sql`UPDATE account_product_trials SET started_at = now() - interval '8 days', ends_at = now() - interval '1 day' WHERE user_id = ${LEADS} AND product = 'sales'`); // declared test data
  await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '1 day' WHERE id = ${LEADS}`); // declared test data (mirrors the row)
  {
    const r = await dispatchDueJobs(10, "cron");
    assert.equal(r.dialed, 0, "the ended sales trial: not dialled");
    assert.equal(dials().length, 0);
    const reasons = (await rows(sql`SELECT metadata->>'reason' AS reason FROM events WHERE event = 'campaign_dial_skipped' AND user_id = ${LEADS} ORDER BY created_at`)).map((x) => x.reason);
    assert.deepEqual(reasons, ["sales_trial_minutes_used", "sales_trial_ended"], "both orders: minutes first, then time first");
  }
  // 4a''. The trial-cleanup cron never touches a leads account (no account
  // trial): neither in the warning window, nor past its end, nor for
  // minutes. A reception account with the same dates: warned and paused.
  {
    const cron = await import("../../app/api/cron/trial-cleanup/route");
    process.env.TRIAL_END_EMAIL = "on";
    const REC_TRIAL_WARN = id(0x10b1);
    const REC_TRIAL_END = id(0x10b2);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, site, subscription_status, subscription_plan, trial_ends_at, email_verified, locale) VALUES
      (${REC_TRIAL_WARN}, 'rec-warn@example.com', 'x', 'user', 'reception', 'trialing', 'premium', now() + interval '1 day', true, 'fr'),
      (${REC_TRIAL_END}, 'rec-end@example.com', 'x', 'user', 'reception', 'trialing', 'premium', now() - interval '1 day', true, 'fr')`);
    const leadsBefore = await one(sql`SELECT subscription_status, trial_ends_at, trial_warning_sent_at FROM users WHERE id = ${LEADS}`);
    const callCron = async () => cron.GET(new NextRequest("http://localhost/api/cron/trial-cleanup", { headers: { "x-internal-secret": process.env.INTERNAL_SECRET! } }));
    // Past its end (the sales row's end).
    assert.equal((await callCron()).status, 200);
    assert.deepEqual(await one(sql`SELECT subscription_status, trial_ends_at, trial_warning_sent_at FROM users WHERE id = ${LEADS}`), leadsBefore, "leads past its end: never paused by the cron");
    // In the warning window.
    await db.execute(sql`UPDATE users SET trial_ends_at = now() + interval '1 day' WHERE id = ${LEADS}`); // declared test data
    const inWindow = await one(sql`SELECT subscription_status, trial_ends_at, trial_warning_sent_at FROM users WHERE id = ${LEADS}`);
    const mailsBefore = sent().length;
    assert.equal((await callCron()).status, 200);
    assert.deepEqual(await one(sql`SELECT subscription_status, trial_ends_at, trial_warning_sent_at FROM users WHERE id = ${LEADS}`), inWindow, "leads in the warning window: never warned");
    assert.ok(!sent().slice(mailsBefore).some((m) => m.to.includes("owner@leads.example.com")), "no trial e-mail to the leads account");
    // Reception, unchanged: warned, and paused.
    const recWarn = await one(sql`SELECT trial_warning_sent_at FROM users WHERE id = ${REC_TRIAL_WARN}`);
    assert.ok(recWarn.trial_warning_sent_at, "reception in the window: warned as today");
    assert.equal((await one(sql`SELECT subscription_status FROM users WHERE id = ${REC_TRIAL_END}`)).subscription_status, "trial_paused", "reception past its end: paused as today");
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM events WHERE event = 'trial_paused' AND user_id = ${LEADS}`), 0);
    await db.execute(sql`DELETE FROM users WHERE id IN (${REC_TRIAL_WARN}, ${REC_TRIAL_END})`);
    delete process.env.TRIAL_END_EMAIL;
  }
  // 4b. The sales base, bought through the mock HYP.
  const pre = await json(await order(true));
  assert.equal(pre.status, 200, JSON.stringify(pre.body));
  assert.equal(pre.body.amount, 149);
  assert.equal(pre.body.currency, "EUR");
  const o = await json(await order());
  assert.equal(o.status, 200, JSON.stringify(o.body));
  assert.ok(typeof o.body.url === "string");
  const [row] = await rows(sql`SELECT id, plan_key, expected_amount, currency, status, products FROM payment_orders WHERE user_id = ${LEADS}`);
  assert.equal(row.plan_key, "premium");
  assert.equal(Number(row.expected_amount), 149);
  assert.equal(row.status, "pending");
  const orderId = row.id as string;
  mock.verifyAnswers[orderId] = { CCode: "0", Id: "mock-txn-site10", Order: orderId, Amount: "149.00", Coin: "3", L4digit: "4242", Brand: "2" };
  const cb = await R.callback.GET(new NextRequest(`http://localhost/api/dashboard/hyp/callback?locale=fr&${mock.hypReturn(orderId)}`));
  assert.ok(cb.status < 400, `callback ${cb.status}`);
  {
    const u = await one(sql`SELECT subscription_status, subscription_plan, products FROM users WHERE id = ${LEADS}`);
    assert.deepEqual(u, { subscription_status: "active", subscription_plan: "premium", products: { base: "sales", addons: [] } }, "paid: the sales base, active");
    const mail = sent().at(-1)!;
    assert.equal(mail.from, "Leads <leads@leads.example.com>", "the order e-mail: leads sender");
    assert.doesNotMatch(`${mail.text}${mail.html}`, /app\.example\.test|aitamara\.com/, "the order e-mail: no reception link");
  }
  // 4c. A dispatch tick dials via the fake, with an agent of the call-centres app
  // (the campaign's own was made on the dashboard: scripts/tests/call-centres-dial-check-db.test.ts).
  {
    const input = checkAgentInput(sale());
    assert.ok(input.ok);
    await db.execute(sql`UPDATE campaigns SET agent_id = ${(await saveAgent(LEADS, input.value))!.id} WHERE id = ${campaignId}`);
    const r = await dispatchDueJobs(10, "cron");
    assert.equal(r.dialed, 2, `the tick dials both contacts (${JSON.stringify(r)})`);
    assert.equal(dials().length, 2);
    for (const d of dials()) {
      assert.equal(d.userId, LEADS);
      assert.equal(d.campaignId, campaignId);
      assert.equal(d.fromNumber, undefined, "#494: an empty campaign caller id dials with the DEFAULT caller id (leads-launch prerequisite: an outbound-only caller id)");
    }
  }
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${LEADS}`), 0, "still no number");
  console.log("ok: 4. on: the sales trial ends at 30 min or 7 d (both orders), the cron never warns / pauses leads (reception as today), the sales base paid via the mock HYP (149 €, active, leads e-mail), a tick dials via the fake");

  assert.equal(alerts.filter((k) => k.startsWith("site4_email_sender_missing")).length, 0, "no sender alert");
  console.log("ALL SITE10 LEADS DB TESTS PASSED");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
