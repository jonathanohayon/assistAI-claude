// Numbers PR A, over the REAL routes and a throwaway database (scripts/number-unlimited-db.sh):
//   1. the admin's grant (the real PATCH) → a vox account adds agents 2 to 5 and takes a number for each of the 5,
//      with no order; the 6th agent is refused; a 6th number too;
//   2. AGREEMENT: in every state, the page's read says ok exactly when the claim buys, else the reason of the claim's
//      own refusal; the read never writes. Not granted (paid, trial, another site, no connect plan) = refused as before;
//   3. races: 5 claims at once for 5 agents → 5 numbers; 2 for ONE agent → 1 purchase; 2 creates at 4 agents → 1 agent;
//   4. the daily cap still holds a granted account;
//   5. the grant removed: no new number, the numbers already taken stay, and the number cleanup releases none.
// MOCK purchases only (the dry provider, recorded); fetch and DNS are blocked.
import assert from "node:assert/strict";
import dns from "node:dns";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.CONNECTOR_NUMBERS_DB_TEST_URL;
if (!url) {
  console.log("skip: number-unlimited DB suite (no CONNECTOR_NUMBERS_DB_TEST_URL — see scripts/number-unlimited-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|PRODUCT_ORDERS|^CONNECTORS_WRITE$|^CONNECTOR_NUMBERS$|SECRETS_KEY|TAMARAVOX|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorNumbersHooks?: boolean }).__connectorNumbersHooks) throw new Error("module hooks missing: run through scripts/number-unlimited-db.sh");
process.env.DATABASE_URL = url;
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mocktest";
process.env.CLIENT_AGENT = "all";
process.env.CONNECTORS_WRITE = "on";
process.env.CONNECTOR_NUMBERS = "dry";
process.env.CONNECTOR_NUMBER_DAILY_CAP = "500";

const network: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  network.push(String(input instanceof Request ? input.url : input));
  throw new Error("test: no network");
}) as typeof fetch;
(dns.promises as { lookup: unknown }).lookup = async (hostname: string) => {
  if (hostname.endsWith(".example.com")) return [{ address: "8.8.4.4", family: 4 }];
  throw new Error("test: no DNS");
};

const fake = fakeState();
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
let serial = 0;
const next = () => ++serial;
const MOCK = (i: number) => `+1555972${String(i).padStart(4, "0")}`;
const ADMIN = id(0xad);
const DAY = 86_400_000;
const CONNECT = '{"base":"connect","addons":[]}';

type Json = Record<string, unknown> & { error?: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const claimRoute = await import("../../app/api/dashboard/connectors/numbers/claim/route");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const adminUser = await import("../../app/api/admin/users/[userId]/route");
  const { withOffer } = await import("./fixtures/connector-numbers/offer");
  const { numberClaimDeps, releaseAccountClaims } = await import("../../lib/connectors/number-claims");
  const { releaseTrialEndedNumbers } = await import("../../lib/connectors/trial-end-number");
  const { claimNumber, runConnectorNumberCleanup } = await import("../../lib/connectors/numbers");
  const { offerFor } = await import("./fixtures/connector-numbers/offer");
  const { numberAvailability, numberAvailabilities, REASON_OF_REFUSAL } = await import("../../lib/connectors/number-availability");
  const { NUMBER_UNAVAILABLE_REASONS } = await import("../../lib/connectors/number-availability-kind");
  const { loadConnectorsPage } = await import("../../lib/connectors/page");
  const { loadNumberStanding } = await import("../../lib/connectors/number-cost");
  const { dryProvider } = await import("../../lib/phone/dry-provider");

  const bought: string[] = [];
  numberClaimDeps.provider = async (kind) => {
    assert.equal(kind, "dry", "only the dry provider is ever asked");
    return { ...dryProvider, purchase: async (a) => (bought.push(a.phoneNumber), dryProvider.purchase(a)) };
  };
  numberClaimDeps.alert = (async () => undefined) as unknown as typeof numberClaimDeps.alert;

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const n = async (q: ReturnType<typeof sql>) => Number((await rows<{ n: number }>(q))[0].n);
  const as = (uid: string) => (g.__campgateSession = { user: { id: uid, email: `${uid.slice(-6)}@example.test` } });
  const res = async (r: Response) => {
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Json };
  };

  type Seed = { site?: string; status?: string; products?: string | null; paidUntil?: Date | null; trialEndsAt?: Date | null; role?: string };
  const account = async (s: Seed = {}) => {
    const uid = id(0x1000 + next());
    const paid = s.paidUntil === undefined ? new Date(Date.now() + 20 * DAY) : s.paidUntil;
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, trial_ends_at, email_verified, locale, site, products)
      VALUES (${uid}, ${`${uid.slice(-6)}@number-unlimited.example.test`}, 'x', ${s.role ?? "user"}, 'premium', ${s.status ?? "active"}, 'monthly', ${paid ? paid.toISOString() : null}, ${s.trialEndsAt ? s.trialEndsAt.toISOString() : null}, true, 'fr', ${s.site ?? "vox"}, ${s.products === undefined ? CONNECT : s.products}::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
    return uid;
  };
  /** An agent written straight in the table (states the create route refuses). */
  const agent = async (uid: string) => {
    const [r] = await rows<{ id: string }>(sql`INSERT INTO connectors (user_id, name, url, mode) VALUES (${uid}, 'Mock', 'https://bot.example.com/hook', 'lead') RETURNING id`);
    return r.id;
  };
  const create = async (uid: string) => {
    as(uid);
    const k = next();
    return res(await collection.POST(new NextRequest("http://localhost/api/dashboard/connectors", { method: "POST", body: JSON.stringify({ name: `Bot ${k}`, url: `https://bot${k}.example.com/hook`, mode: "lead" }), headers: { "content-type": "application/json" } })));
  };
  const claim = async (uid: string, connectorId: string) => {
    as(uid);
    const k = next();
    const body = withOffer(uid, { e164: MOCK(k), country: "IL", idempotencyKey: `00000000-0000-4000-a000-${k.toString(16).padStart(12, "0")}`, connectorId });
    const r = await res(await claimRoute.POST(new NextRequest("http://localhost/api/dashboard/connectors/numbers/claim", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })));
    if (r.body !== null) return r;
    // A leads account: the route answers its neutral 404 (lib/api/site-guard.ts) before the claim. The claim's own refusal, then.
    assert.equal(r.status, 404);
    const o = await claimNumber({ userId: uid } as never, "dry", body as never);
    return { status: o.status, body: o.body as Json };
  };
  const setGrant = async (uid: string, on: boolean) => {
    as(ADMIN);
    const r = await res(await adminUser.PATCH(new NextRequest(`http://localhost/api/admin/users/${uid}`, { method: "PATCH", body: JSON.stringify({ freeUnlimited: on }), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ userId: uid }) }));
    assert.equal(r.status, 200, `the admin's grant ${on} (${JSON.stringify(r.body)})`);
  };
  const numbered = (uid: string) => n(sql`SELECT count(*) AS n FROM connectors WHERE user_id = ${uid} AND deleted_at IS NULL AND phone_number_id IS NOT NULL`);
  const state = async () => JSON.stringify(await rows(sql`SELECT (SELECT count(*) FROM connector_number_claims) c, (SELECT count(*) FROM phone_numbers) p, (SELECT count(*) FROM events) e, (SELECT max(updated_at) FROM connectors) u`));

  const seen = new Set<string>();
  /** The read, then the claim: they must agree; the read writes nothing. */
  const agree = async (what: string, uid: string, connectorId: string, want: string | "ok") => {
    const viewer = { userId: uid, sessionIsAdmin: false };
    const before = await state();
    const one = await numberAvailability(viewer, connectorId);
    const all = await numberAvailabilities(viewer);
    assert.equal(await state(), before, `${what}: the read writes nothing`);
    if (connectorId in all) assert.deepEqual(all[connectorId], one, `${what}: the list and the page agree`);
    const buys = bought.length;
    const c = await claim(uid, connectorId);
    if (want === "ok") {
      assert.deepEqual([one, c.status, bought.length], [{ ok: true }, 201, buys + 1], `${what}: ok, and the claim buys one (${JSON.stringify(c.body)})`);
    } else {
      assert.equal(c.body.error, want, `${what}: the claim's refusal`);
      assert.equal(bought.length, buys, `${what}: nothing bought`);
      const reason = REASON_OF_REFUSAL[want as keyof typeof REASON_OF_REFUSAL];
      assert.deepEqual(one, { ok: false, reason }, `${what}: the read says the same`);
      seen.add(reason);
    }
  };

  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, email_verified, locale, site) VALUES (${ADMIN}, 'admin@number-unlimited.example.test', 'x', 'admin', 'premium', 'active', true, 'fr', 'reception')`);

  // ── 1. Granted: five agents, five numbers, no sixth ────────────────────
  const U = await account();
  const first = await create(U);
  assert.equal(first.status, 201);
  assert.equal((await create(U)).body.error, "orders_closed", "CONTROL before the grant: a paid account's 2nd agent is refused, as today");
  await setGrant(U, true);
  const agents = [(first.body.connector as Json).id as string];
  for (let k = 2; k <= 5; k++) {
    const page = await loadConnectorsPage(U);
    assert.deepEqual(page!.canAdd, { ok: true, price: null }, `agent ${k}: may be added, no extra price`);
    const r = await create(U);
    assert.equal(r.status, 201, `agent ${k} → 201 (${JSON.stringify(r.body)})`);
    agents.push((r.body.connector as Json).id as string);
  }
  assert.deepEqual([(await create(U)).body.error, (await loadConnectorsPage(U))!.canAdd.reason], ["max_reached", "max_reached"], "the 6th agent is refused");
  for (const [k, a] of agents.entries()) {
    assert.deepEqual(await loadNumberStanding(U), { cost: "plan", refusal: null }, `number ${k + 1}: the wizard's step is not blocked`);
    await agree(`granted, number ${k + 1}`, U, a, "ok");
  }
  assert.equal(await numbered(U), 5);
  await agree("granted, an agent that has its number", U, agents[0], "connector_has_number");
  const sixth = await agent(U);
  await agree("granted, a 6th agent forced into the table", U, sixth, "max_reached");
  assert.deepEqual(await loadNumberStanding(U), { cost: null, refusal: "number_entitlement_plan_full" }, "five held: full");
  await db.execute(sql`DELETE FROM connectors WHERE id = ${sixth}`);
  // The fifth agent leaves while its number is still being given back: held = 5, so no replacement yet.
  await db.execute(sql`UPDATE connectors SET deleted_at = now(), phone_number_id = NULL WHERE id = ${agents[4]}`);
  await db.execute(sql`UPDATE connector_number_claims SET status = 'releasing' WHERE connector_id = ${agents[4]}`);
  const swap = await agent(U);
  await agree("granted, five numbers still held", U, swap, "number_entitlement_plan_full");
  console.log("ok: 1. granted by the real admin route: agents 2 to 5 and numbers 1 to 5; the 6th of each refused");

  // ── 2. Everyone else, exactly as before ────────────────────────────────
  const paid = await account();
  await agree("paid connect plan, 1st", paid, await agent(paid), "ok");
  const paid2 = await agent(paid);
  await agree("paid connect plan, 2nd", paid, paid2, "orders_closed");
  process.env.PRODUCT_ORDERS = "on";
  await agree("paid connect plan, 2nd, orders open", paid, paid2, "extra_number_unavailable");
  delete process.env.PRODUCT_ORDERS;
  const longPaid = await account({ paidUntil: new Date(Date.now() + 5 * 366 * DAY) });
  await agree("paid five years ahead, 1st", longPaid, await agent(longPaid), "ok");
  await agree("paid five years ahead is not a grant", longPaid, await agent(longPaid), "orders_closed");
  const noPlan = await account({ products: null });
  await agree("active vox account without a connect plan", noPlan, await agent(noPlan), "number_entitlement_none");
  const receptionOne = await account({ site: "reception", products: '{"base":"reception_multi","addons":["connect"]}' });
  await setGrant(receptionOne, true);
  await agree("granted on reception, 1st", receptionOne, await agent(receptionOne), "number_entitlement_none");
  await agree("granted on reception, 2nd", receptionOne, await agent(receptionOne), "orders_closed");
  const leads = await account({ site: "leads" });
  await setGrant(leads, true);
  await agree("granted on leads", leads, await agent(leads), "wrong_site");
  const trial = await account({ status: "trialing", paidUntil: null, trialEndsAt: new Date(Date.now() + 5 * DAY) });
  await agree("trial, 1st", trial, await agent(trial), "ok");
  await agree("trial, 2nd", trial, await agent(trial), "number_entitlement_trial_used");
  await agree("trial, a 3rd agent forced into the table", trial, await agent(trial), "trial_limit");
  const over = await account({ status: "trialing", paidUntil: null, trialEndsAt: new Date(Date.now() - DAY) });
  await agree("trial past its end", over, await agent(over), "account_inactive");
  const paused = await account({ status: "trial_paused", paidUntil: null });
  await agree("paused trial", paused, await agent(paused), "account_inactive");
  const other = await account();
  await agree("another account's agent", other, paid2, "not_found");
  const flight = await account();
  const flying = await agent(flight);
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, connector_id, e164, country_code, provider, status) VALUES (${flight}, 'vox', 'mock-flight', ${flying}, '+15559729999', 'IL', 'dry', 'pending')`);
  await agree("a purchase under way", flight, flying, "claim_in_progress");
  console.log("ok: 2. paid, trial, no plan, reception, leads: refused as before; the read and the claim agree everywhere");

  // ── 2b. The number the paid plan includes: counted on the numbers held, not on the agents ──
  const PAID_NOW = sql`subscription_status = 'active', paid_until = now() + interval '30 days', products = '{"base":"connect","addons":[]}'::jsonb`;
  {
    // Two agents in trial, one number; the trial ends (the number is given back); the plan is paid.
    const T = await account({ status: "trialing", products: null, paidUntil: null, trialEndsAt: new Date(Date.now() + 5 * DAY) });
    const [t1, t2] = [await agent(T), await agent(T)];
    await agree("back from a trial: the trial's number", T, t1, "ok");
    await db.execute(sql`UPDATE users SET subscription_status = 'trial_paused' WHERE id = ${T}`);
    assert.deepEqual(await releaseTrialEndedNumbers(T), { released: 1, failed: 0 });
    assert.equal(await numbered(T), 0, "presence: no agent has a number any more");
    await db.execute(sql`UPDATE users SET ${PAID_NOW} WHERE id = ${T}`);
    await agree("trial over, then paid, two agents: the included number, on either agent", T, t2, "ok");
    await agree("…and only one: orders closed", T, t1, "orders_closed");
    process.env.PRODUCT_ORDERS = "on";
    await agree("…and only one: orders open", T, t1, "extra_number_unavailable");

    // Expired for 30 days, the number given back, paid again (orders open: that is how it was paid).
    await db.execute(sql`UPDATE users SET subscription_status = 'expired', paid_until = now() - interval '31 days' WHERE id = ${T}`);
    await agree("expired: none", T, t1, "account_inactive");
    const back = await releaseAccountClaims(T, "subscription_expired", async () => true);
    assert.deepEqual([back.released, back.failed], [1, 0], "the number given back");
    await db.execute(sql`UPDATE users SET ${PAID_NOW} WHERE id = ${T}`);
    await agree("paid again after 30 days, two agents: one number again", T, t1, "ok");
    await agree("…and only one", T, t2, "extra_number_unavailable");
    delete process.env.PRODUCT_ORDERS;

    // Still being given back at the supplier = still held.
    await db.execute(sql`UPDATE connector_number_claims SET status = 'releasing' WHERE user_id = ${T} AND status = 'active'`);
    await db.execute(sql`UPDATE connectors SET phone_number_id = NULL WHERE user_id = ${T}`);
    await agree("a number still being given back", T, t2, "orders_closed");

    // A number an admin attached (no claim) is a number held.
    const A = await account();
    const [a1, a2] = [await agent(A), await agent(A)];
    const [num] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${A}, '+15559728888') RETURNING id`);
    await db.execute(sql`UPDATE connectors SET phone_number_id = ${num.id} WHERE id = ${a1}`);
    await agree("a number attached by an admin counts", A, a2, "orders_closed");

    // Both agents at the same moment: one number.
    const P = await account();
    const two = [await agent(P), await agent(P)];
    const had = bought.length;
    const both = await Promise.all(two.map((connectorId) => {
      const k = next();
      return claimNumber({ userId: P } as never, "dry", { e164: MOCK(k), country: "IL", idempotencyKey: `00000000-0000-4000-a000-${k.toString(16).padStart(12, "0")}`, connectorId, offerToken: offerFor(P, connectorId, MOCK(k)) });
    }));
    assert.deepEqual([both.filter((x) => x.ok).length, bought.length - had, await numbered(P)], [1, 1, 1], "two claims at once → one number");
    // No connect plan, two agents: nothing is included.
    const none = await account({ products: null });
    await agent(none);
    await agree("two agents, no connect plan", none, await agent(none), "orders_closed");
  }
  console.log("ok: 2b. a paid plan's number is counted on the numbers held: back from a trial, back after 30 days, one only, races");

  // ── 3. Races ───────────────────────────────────────────────────────────
  const R = await account();
  await setGrant(R, true);
  const five = [await agent(R), await agent(R), await agent(R), await agent(R)];
  const twins = await Promise.all([create(R), create(R)]);
  assert.deepEqual(twins.map((x) => x.status).sort(), [201, 409], "two creates at 4 agents → one 5th agent");
  five.push((twins.find((x) => x.status === 201)!.body.connector as Json).id as string);
  const race = (connectorId: string) => {
    const k = next();
    return claimNumber({ userId: R } as never, "dry", { e164: MOCK(k), country: "IL", idempotencyKey: `00000000-0000-4000-a000-${k.toString(16).padStart(12, "0")}`, connectorId, offerToken: offerFor(R, connectorId, MOCK(k)) });
  };
  let before = bought.length;
  const same = await Promise.all([race(five[0]), race(five[0])]);
  assert.deepEqual([same.filter((x) => x.ok).length, bought.length - before], [1, 1], "two claims for ONE agent → one purchase");
  before = bought.length;
  const four = await Promise.all([...five.slice(1), ...five.slice(1)].map(race));
  assert.deepEqual([four.filter((x) => x.ok).length, bought.length - before, await numbered(R)], [4, 4, 5], "8 claims at once for the 4 others → 4 purchases, 5 numbers in all");
  console.log("ok: 3. races: never past the limit, never two purchases for one agent");

  // ── 4. The daily cap ───────────────────────────────────────────────────
  const C = await account();
  await setGrant(C, true);
  const capped = await agent(C);
  process.env.CONNECTOR_NUMBER_DAILY_CAP = "5";
  await agree("granted, the cap reached", C, capped, "daily_purchase_cap");
  process.env.CONNECTOR_NUMBER_DAILY_CAP = "500";
  const keyId = process.env.SECRETS_KEY_ID!;
  for (const [k, v] of [["CONNECTOR_NUMBERS", "off"], ["CONNECTORS_WRITE", "off"], ["SECRETS_KEY", ""]] as const) {
    const was = process.env[k]!;
    if (v) process.env[k] = v;
    else {
      delete process.env[k];
      delete process.env.SECRETS_KEY_ID; // both unset = not configured (one alone raises an alert)
    }
    assert.deepEqual(await numberAvailability({ userId: C, sessionIsAdmin: false }, capped), { ok: false, reason: "numbers_closed" }, `${k} → closed`);
    if (v) assert.equal((await res(await claimRoute.POST(new NextRequest("http://localhost/x", { method: "POST", body: "{}" })))).status, 404, `${k} off → the claim route is closed too`);
    process.env[k] = was;
    process.env.SECRETS_KEY_ID = keyId;
  }
  seen.add("numbers_closed");
  assert.deepEqual(await numberAvailability({ userId: C, sessionIsAdmin: false }, capped), { ok: true }, "CONTROL: open again");
  assert.deepEqual([...seen].sort(), [...NUMBER_UNAVAILABLE_REASONS].sort(), "every reason was reached");
  console.log("ok: 4. the daily cap holds a granted account; switches closed; every reason reached");

  // ── 5. The grant removed ───────────────────────────────────────────────
  await setGrant(R, false);
  const spare = five[4];
  assert.deepEqual((await numberAvailabilities({ userId: R, sessionIsAdmin: false }))[spare], { ok: false, reason: "account_inactive" }, "no new number");
  await db.execute(sql`UPDATE users SET paid_until = now() - interval '60 days' WHERE id = ${R}`);
  await db.execute(sql`UPDATE connector_number_claims SET created_at = now() - interval '60 days', updated_at = now() - interval '60 days' WHERE user_id = ${R}`);
  await runConnectorNumberCleanup();
  assert.deepEqual([await numbered(R), await n(sql`SELECT count(*) AS n FROM connector_number_claims WHERE user_id = ${R} AND status = 'active'`)], [5, 5], "60 days later the 5 numbers are still held: nothing releases an expired account's numbers by itself");
  console.log("ok: 5. grant removed: no new number, the five stay until the agents are deleted");

  assert.deepEqual(network, [], "no network");
  assert.equal(JSON.stringify(fake).includes("+972"), false, "the fake provider never saw a real number");
  console.log("ALL NUMBER-UNLIMITED DB TESTS PASSED (mock purchases only)");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
