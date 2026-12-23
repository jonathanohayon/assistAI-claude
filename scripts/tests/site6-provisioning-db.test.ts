// SITE6 against a THROWAWAY Postgres, through the real code:
//   1. provisionTenant per site: reception = today's rows exactly (users,
//      agent_configs from the per-plan template, no trial row), vox = connect
//      only + the connect trial (14 d / 100 min) + the NEUTRAL seed even when
//      an admin per-plan template is set; no number, no door trial for vox;
//      leads (SITE10, SITES_LIVE=leads) = sales only + the sales trial row +
//      the NEUTRAL seed; leads with SITES_LIVE unset: refused, nothing written;
//   2. POST /api/onboarding/provision: a vox account gets 404 (the site
//      guard; the 409 wrong_site stays behind it), a
//      leads account its short path (200, no number), both with ZERO Twilio /
//      LiveKit calls (module doubles); a reception account still reaches the
//      number search;
//   3. no cross-account default tenant: with two accounts in the DB, an
//      unknown number, an unknown userId, and no identifier at all never
//      resolve to account #1 (legacy config route, session-config, the
//      resolveCall path, /api/calls/end, /api/whatsapp/notify); known ids
//      still resolve to their own account.
// Plain `npm test` skips it. Run it with:  bash scripts/site6-provisioning-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read from
// the shell. Mock data only (example.com, +1555). Dynamic imports only after
// the env checks.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.SITE6_DB_TEST_URL;
if (!url) {
  console.log("skip: SITE6 provisioning DB part (no SITE6_DB_TEST_URL — see scripts/site6-provisioning-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|CAMPAIGN_DISPATCH|CLIENT_AGENT|SITE_HOSTS/i.test(k))) {
  throw new Error("refusing to run with provider env, product flags or SITE_HOSTS set");
}
if (!(globalThis as { __site6Hooks?: boolean }).__site6Hooks) throw new Error("module hooks missing: run through scripts/site6-provisioning-db.sh");
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");

const g = globalThis as {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __site6Twilio?: string[];
};
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ACCOUNT_1 = id(0x601); // inserted FIRST: what the old default tenant returned
const ACCOUNT_2 = id(0x602);
const PHONE_1 = "+15550006001";
const PHONE_2 = "+15550006002";
const UNKNOWN_PHONE = "+15550006009";
const UNKNOWN_USER = id(0x6ff);
const DAY = 24 * 3600_000;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { provisionTenant, SIGNUP_PRODUCTS } = await import("../../lib/auth/provision-tenant");
  const { neutralSeed } = await import("../../lib/neutral-seed");
  const { setOnboardingTemplateByPlan, setOnboardingGreetingByPlan } = await import("../../lib/settings");
  const { TRIAL_PLAN_KEY } = await import("../../lib/plans");
  const provisionRoute = await import("../../app/api/onboarding/provision/route");
  const configRoute = await import("../../app/api/agent/config/route");
  const sessionRoute = await import("../../app/api/agent/session-config/route");
  const callsEnd = await import("../../app/api/calls/end/route");
  const waNotify = await import("../../app/api/whatsapp/notify/route");
  const { resolveCall } = await import("../../lib/agent/resolve");
  const { resolveTenant, resolveTenantByUserId } = await import("../../lib/tenant");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? [...r] : r.rows;
  };
  const one = async (q: ReturnType<typeof sql>) => (await rows(q))[0];
  const count = async (q: ReturnType<typeof sql>) => Number((await one(q)).n);

  // An admin per-plan template + greeting: reception still takes them, vox never does.
  const TEMPLATE = "SITE6 mock per-plan reception template (example.com)";
  const GREETING = "SITE6 mock per-plan reception greeting";
  await setOnboardingTemplateByPlan({ [TRIAL_PLAN_KEY]: TEMPLATE });
  await setOnboardingGreetingByPlan({ [TRIAL_PLAN_KEY]: GREETING });

  // ── 1. provisionTenant per site ─────────────────────────────────────────
  const signUp = (email: string, site: "reception" | "leads" | "vox", door: "reception" | "sales" | "connect" | null = null) =>
    provisionTenant(
      { email, displayName: "Mock Co", plan: TRIAL_PLAN_KEY, locale: "en", emailVerified: true, passwordHash: "mock-hash", door, site },
      // Every door product usable: a door trial WOULD start on reception; never on vox.
      // SITES_LIVE=leads: the leads site is open (SITE10); it changes nothing for reception / vox.
      // The env seam REPLACES process.env for provisionTenant, so the trial key must be in it too
      // (one trial per e-mail fails closed without it: the sign-up would be deferred).
      { env: { CAMPAIGN_DISPATCH: "on", CLIENT_AGENT: "all", SITES_LIVE: "leads", TRIAL_EMAIL_KEY: process.env.TRIAL_EMAIL_KEY }, recordNotify: async () => assert.fail("no notify record expected") },
    );

  const before = Date.now();
  const rec = await signUp("rec@site6.example.com", "reception");
  const leads = await signUp("leads@site6.example.com", "leads");
  const vox = await signUp("vox@site6.example.com", "vox");
  const voxSalesDoor = await signUp("vox-door@site6.example.com", "vox", "sales");
  const after = Date.now();

  const userRow = (uid: string) =>
    one(sql`SELECT email, password_hash, display_name, role, subscription_status, subscription_plan, email_verified, locale, door, site, products, trial_ends_at FROM users WHERE id = ${uid}`);
  const configRow = (uid: string) =>
    one(sql`SELECT instructions, greeting_instructions, primary_language FROM agent_configs WHERE user_id = ${uid}`);
  const trials = (uid: string) =>
    rows(sql`SELECT product, started_at, ends_at, minutes_included FROM account_product_trials WHERE user_id = ${uid} ORDER BY product`);
  const trialEndsInWindow = (r: Row) => {
    const t = new Date(r.trial_ends_at as string).getTime();
    assert.ok(t >= before + 14 * DAY && t <= after + 14 * DAY, "trial ends 14 days after sign-up");
  };

  // Reception: today's rows exactly.
  for (const [u, site, email] of [[rec, "reception", "rec@site6.example.com"]] as const) {
    const r = await userRow(u.id);
    trialEndsInWindow(r);
    delete r.trial_ends_at;
    assert.deepEqual(r, {
      email, password_hash: "mock-hash", display_name: "Mock Co", role: "user", subscription_status: "trialing",
      subscription_plan: TRIAL_PLAN_KEY, email_verified: true, locale: "en", door: null, site, products: { base: "reception_multi", addons: [] },
    }, `${site}: the users row is today's`);
    assert.deepEqual(r.products, SIGNUP_PRODUCTS);
    assert.deepEqual(await configRow(u.id), {
      instructions: TEMPLATE, greeting_instructions: GREETING, primary_language: "en",
    }, `${site}: the agent config is the per-plan template (today's cascade)`);
    assert.deepEqual(await trials(u.id), [], `${site}: no door → no trial row`);
  }

  // Vox: connect only, the vox trial, the neutral seed.
  const neutral = neutralSeed("en");
  for (const u of [vox, voxSalesDoor]) {
    const r = await userRow(u.id);
    trialEndsInWindow(r);
    assert.equal(r.site, "vox");
    assert.equal(r.subscription_status, "trialing");
    assert.deepEqual(r.products, { base: "connect", addons: [] }, "vox: connect ONLY");
    assert.deepEqual(await configRow(u.id), {
      instructions: neutral.instructions, greeting_instructions: neutral.greeting, primary_language: "en",
    }, "vox: the NEUTRAL seed, never the per-plan reception template");
    // Every other agent_configs column is the column default, as on a reception account.
    const strip = (r: Row) => {
      const o = { ...r };
      for (const k of ["id", "user_id", "created_at", "updated_at", "instructions", "greeting_instructions"]) delete o[k];
      return o;
    };
    const [voxFull] = await rows(sql`SELECT * FROM agent_configs WHERE user_id = ${u.id}`);
    const [recFull] = await rows(sql`SELECT * FROM agent_configs WHERE user_id = ${rec.id}`);
    assert.deepEqual(strip(voxFull), strip(recFull), "vox: no other config field (no calendar / Google / tools)");
    const t = await trials(u.id);
    assert.equal(t.length, 1, "vox: exactly one trial row (no door trial)");
    assert.equal(t[0].product, "connect");
    assert.equal(t[0].minutes_included, 100);
    assert.equal(new Date(t[0].ends_at as string).getTime() - new Date(t[0].started_at as string).getTime(), 14 * DAY);
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${u.id}`), 0, "vox: no number bought");
  }
  // SITE10: leads = the sales product only, its sales trial row, the neutral seed, no number.
  {
    const r = await userRow(leads.id);
    // SITE10: ONE trial, the sales one: users.trial_ends_at = the sales row's end (7 d), never the 14-day account trial.
    const [salesRow] = await trials(leads.id);
    assert.equal(new Date(r.trial_ends_at as string).getTime(), new Date(salesRow.ends_at as string).getTime(), "leads: trial_ends_at = the sales trial's end");
    assert.equal(new Date(salesRow.ends_at as string).getTime() - new Date(salesRow.started_at as string).getTime(), 7 * DAY, "leads: 7 days");
    assert.equal(r.site, "leads");
    assert.equal(r.subscription_status, "trialing");
    assert.deepEqual(r.products, { base: "sales", addons: [] }, "leads: sales ONLY");
    assert.equal(r.door, "sales", "leads: the sales door (/dashboard lands on the campaigns dashboard)");
    assert.deepEqual(await configRow(leads.id), {
      instructions: neutral.instructions, greeting_instructions: neutral.greeting, primary_language: "en",
    }, "leads: the NEUTRAL seed, never the per-plan reception template");
    assert.deepEqual((await trials(leads.id)).map((t) => [t.product, t.minutes_included]), [["sales", 30]], "leads: the sales trial row (7 d / 30 min)");
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${leads.id}`), 0, "leads: no number");
  }
  // SITE10: SITES_LIVE without leads → no leads account is ever created.
  for (const live of [undefined, "", "vox", "reception,vox"]) {
    const usersBefore = await count(sql`SELECT count(*)::int AS n FROM users`);
    await assert.rejects(
      provisionTenant(
        { email: `closed-${live ?? "unset"}@site6.example.com`, displayName: "Mock Co", plan: TRIAL_PLAN_KEY, locale: "en", emailVerified: true, passwordHash: "mock-hash", door: null, site: "leads" },
        { env: { SITES_LIVE: live } },
      ),
      /site leads is not open/,
      `SITES_LIVE=${String(live)}: leads sign-up refused`,
    );
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM users`), usersBefore, `SITES_LIVE=${String(live)}: nothing written`);
  }
  // A reception account through a sales door still gets its door trial (unchanged).
  const recDoor = await signUp("rec-door@site6.example.com", "reception", "sales");
  assert.deepEqual((await trials(recDoor.id)).map((t) => [t.product, t.minutes_included]), [["sales", 30]], "reception door trial: 7 d / 30 min");
  console.log("1. provisionTenant: reception = today's rows; vox = connect + neutral seed + 14 d / 100 min trial; leads = sales + neutral seed + sales trial, refused while leads is not live");

  // ── 2. POST /api/onboarding/provision: no purchase for vox / leads ───────
  const provision = async (uid: string, sent: unknown = { countryCode: "US", areaCode: "555" }) => {
    g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@site6.example.com` } };
    g.__site6Twilio = [];
    const res = await provisionRoute.POST(
      new NextRequest("http://localhost/api/onboarding/provision", {
        method: "POST",
        body: JSON.stringify(sent),
        headers: { "content-type": "application/json" },
      }),
    );
    const text = await res.text();
    return { status: res.status, text, body: (text ? JSON.parse(text) : null) as Record<string, unknown>, calls: [...g.__site6Twilio] };
  };
  for (const u of [vox]) {
    // The site guard (lib/api/site-guard.ts, provision = reception + leads)
    // answers a vox account first: 404, empty (the 409 wrong_site stays behind it).
    const r = await provision(u.id);
    assert.equal(r.status, 404);
    assert.equal(r.text, "");
    assert.deepEqual(r.calls, [], "ZERO Twilio / LiveKit calls");
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${u.id}`), 0);
  }
  {
    // SITE10: the leads short path: 200, no number, straight to the campaigns dashboard.
    const r = await provision(leads.id);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, site: "leads", phoneNumber: null, next: "/dashboard/sales" });
    assert.deepEqual(r.calls, [], "leads: ZERO Twilio / LiveKit calls");
    assert.equal(await count(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${leads.id}`), 0, "leads: no number, ever");
  }
  const recRes = await provision(rec.id);
  assert.equal(recRes.status, 404, "reception: past the gate, the (mock) search finds no number");
  assert.deepEqual(recRes.calls, ["searchAvailableNumbers"], "reception still reaches the number search");
  for (const [sent, error] of [
    [{ countryCode: "FR" }, "country_not_open"],
    [{ countryCode: "fr", phoneNumber: "+33100000000" }, "country_not_open"],
    [{}, "country_required"],
    [null, "country_required"],
    [{ phoneNumber: "+15550199001" }, "country_required"],
    [{ countryCode: "ZZ", phoneNumber: "+15550199001" }, "country_required"],
    [{ countryCode: "IL", phoneNumber: "+33100000000" }, "number_country_mismatch"],
  ] as const) {
    const r = await provision(rec.id, sent);
    assert.deepEqual([r.status, r.body, r.calls], [error === "country_not_open" ? 409 : 400, { error }, []], `${JSON.stringify(sent)}: refused, ZERO Twilio / LiveKit calls`);
  }
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${rec.id}`), 0);
  g.__campgateSession = null;
  console.log("2. onboarding provision: vox → 409 wrong_site, leads → its short path (no number), zero Twilio calls; reception unchanged");

  // ── 3. No cross-account default tenant ──────────────────────────────────
  // Two accounts with configs and numbers; ACCOUNT_1 is the first row the old
  // resolveDefaultTenant() would have picked. The sign-ups above are wiped so
  // the order is not in doubt.
  await db.execute(sql`DELETE FROM users WHERE email LIKE '%@site6.example.com'`);
  for (const [uid, phone, n] of [[ACCOUNT_1, PHONE_1, 1], [ACCOUNT_2, PHONE_2, 2]] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, paid_until, email_verified, locale)
      VALUES (${uid}, ${`account${n}@site6.example.com`}, 'x', 'user', 'premium', 'active', ${new Date(Date.now() + 30 * DAY).toISOString()}, true, 'en')`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language)
      VALUES (${uid}, ${`ACCOUNT ${n} PERSONA`}, ${`ACCOUNT ${n} GREETING`}, 'en')`);
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, label) VALUES (${uid}, ${phone}, 'mock')`);
  }
  const first = await one(sql`SELECT u.id FROM users u JOIN agent_configs c ON c.user_id = u.id LIMIT 1`);
  assert.equal(first.id, ACCOUNT_1, "the old default tenant would have been ACCOUNT_1");

  const H = { "x-internal-secret": process.env.INTERNAL_SECRET! };
  const get = async (route: { GET: (r: InstanceType<typeof NextRequest>) => Promise<Response> }, qs: string) => {
    const res = await route.GET(new NextRequest(`http://localhost/x?${qs}`, { headers: H }));
    const text = await res.text();
    return { status: res.status, text };
  };
  const leaksAccount1 = (text: string) => text.includes("ACCOUNT 1") || text.includes(ACCOUNT_1);

  // Legacy config route + session-config: the misses are refused, never ACCOUNT_1.
  const misses: Array<[string, typeof configRoute | typeof sessionRoute, string, number, string]> = [
    ["config unknown number", configRoute, `phone=${encodeURIComponent(UNKNOWN_PHONE)}`, 404, "unknown_number"],
    ["config unknown userId", configRoute, `userId=${UNKNOWN_USER}`, 404, "No tenant"],
    ["config no identifier", configRoute, "", 404, "No tenant"],
    ["session phone unknown", sessionRoute, `origin=phone&phone=${encodeURIComponent(UNKNOWN_PHONE)}`, 404, "unknown_number"],
    ["session web unknown userId", sessionRoute, `origin=web&userId=${UNKNOWN_USER}`, 404, "No tenant"],
    ["session call_me unknown userId", sessionRoute, `origin=call_me&userId=${UNKNOWN_USER}`, 404, "No tenant"],
  ];
  for (const [name, route, qs, status, error] of misses) {
    const r = await get(route, qs);
    assert.equal(r.status, status, `${name}: status`);
    assert.ok(!leaksAccount1(r.text), `${name}: never ACCOUNT_1's config`);
    assert.equal((JSON.parse(r.text) as { error?: string }).error, error, `${name}: ${error}`);
  }
  // Known ids still resolve to their own account.
  for (const [name, route, qs, persona] of [
    ["config phone 2", configRoute, `phone=${encodeURIComponent(PHONE_2)}`, "ACCOUNT 2 PERSONA"],
    ["config userId 2", configRoute, `userId=${ACCOUNT_2}`, "ACCOUNT 2 PERSONA"],
    ["session web 2", sessionRoute, `origin=web&userId=${ACCOUNT_2}`, "ACCOUNT 2 PERSONA"],
    ["config phone 1", configRoute, `phone=${encodeURIComponent(PHONE_1)}`, "ACCOUNT 1 PERSONA"],
  ] as const) {
    const r = await get(route, qs);
    assert.equal(r.status, 200, `${name}: 200`);
    assert.ok(r.text.includes(persona), `${name}: its own persona`);
  }

  // resolveCall (the session-config resolution) and resolveTenant directly.
  for (const origin of [
    { kind: "web" as const, userId: UNKNOWN_USER },
    { kind: "call_me" as const, userId: UNKNOWN_USER },
    { kind: "web" as const, userId: "" },
  ]) {
    const r = await resolveCall(origin as Parameters<typeof resolveCall>[0], { reportFallback: false });
    assert.deepEqual(r, { ok: false, status: 404, error: "No tenant" }, `resolveCall ${JSON.stringify(origin)}`);
  }
  assert.equal(await resolveTenant(null, "site6_test"), null, "resolveTenant: no number → no tenant");
  assert.equal(await resolveTenant("  ", "site6_test"), null);
  assert.equal(await resolveTenant(UNKNOWN_PHONE, "site6_test"), null);
  assert.equal((await resolveTenant(PHONE_2, "site6_test"))?.user.id, ACCOUNT_2);
  assert.equal((await resolveTenantByUserId(ACCOUNT_2))?.user.id, ACCOUNT_2, "the live test resolves by the session's user");

  // /api/calls/end with no identifier: refused, no call recorded under ACCOUNT_1.
  const callsBefore = await count(sql`SELECT count(*)::int AS n FROM calls`);
  const endRes = await callsEnd.POST(
    new NextRequest("http://localhost/api/calls/end", {
      method: "POST",
      body: JSON.stringify({ fromNumber: "+15550006100", transcript: [], durationSeconds: 12 }),
      headers: { ...H, "content-type": "application/json" },
    }),
  );
  assert.equal(endRes.status, 500, "calls/end: no tenant");
  assert.deepEqual(await endRes.json(), { error: "no tenant" });
  assert.equal(await count(sql`SELECT count(*)::int AS n FROM calls`), callsBefore, "no call row written");

  // /api/whatsapp/notify with no tenant phone: refused (404), never ACCOUNT_1.
  const waRes = await waNotify.POST(
    new NextRequest("http://localhost/api/whatsapp/notify", {
      method: "POST",
      body: JSON.stringify({ message: "mock message" }),
      headers: { ...H, "content-type": "application/json" },
    }),
  );
  assert.equal(waRes.status, 404, "whatsapp/notify: no tenant");

  // Each miss is still REPORTED (event kept), and none names an account that answered.
  const reports = await rows(sql`SELECT metadata FROM events WHERE event = 'tenant_fallback_used'`);
  assert.ok(reports.length >= 3, "the misses are reported");
  for (const r of reports) assert.equal((r.metadata as { answeredBy: unknown }).answeredBy, null, "no account answered");
  console.log("3. no default tenant: unknown number / unknown userId / no identifier → no tenant (never account #1); known ids unchanged");

  console.log("ALL SITE6 PROVISIONING DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
