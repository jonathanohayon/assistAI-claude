// Connector numbers B5 against a THROWAWAY Postgres, through the real route
// handlers, with a FAKE Twilio and a FAKE LiveKit (module hooks: never a real
// request; the real provider module runs on top of the fakes):
//   1. switch unset → propose / claim 404 connector_numbers_off, nothing
//      written, the fakes never even loaded; CONNECTOR_NUMBERS=dry with
//      CONNECTORS_WRITE unset → 404 connectors_write_off;
//   2. dry, the WHOLE flow: a connector created WITHOUT a number (201; a
//      trial's 2nd create → 201, its 3rd → 409 trial_limit: the trial has 2 agents
//      since 16/12), tested (mocked agent), then
//      claim { connectorId } → the number attached (connectors.phone_number_id),
//      deterministic +1555 mock numbers, the same DB rows (sid ""), delete
//      releases; a deleted connector → 404; ZERO real calls: the fake
//      Twilio / LiveKit modules are never loaded;
//   3. propose never buys; FR → 400 country_unavailable; IL ok; exclude;
//   4. admin mode: a tenant 404, an admin the real path;
//   5. on: claim → 201, ONE purchase + ONE trunk add, the connector numbered;
//      the same key + connector again → the same result, no second purchase;
//      the same key with another connector → 409 idempotency_conflict; a
//      numbered connector → 409 connector_has_number; two concurrent claims
//      for ONE connector (different keys) → exactly one number bought, the
//      other 409; the same key twice at once → one purchase; paid: the first
//      included, a 2nd create 409 orders_closed, a 2nd number 409
//      extra_number_unavailable; trial_paused → 409 account_inactive;
//   6. failures after the purchase (trunk, DB, the connector gone at attach
//      time) → released (+ the trunk entry removed), no phone_numbers row,
//      the claim failed, the connector live and numberless, 502; a failed
//      purchase releases nothing;
//   7b. (B7) the card's deleteReleasesNumber: true for a number attached
//      through the claim { connectorId } (key "<key>:<connectorId>": the
//      release predicate ignores the key), in the list GET AND in the
//      claim's own card; false for a reception onboarding number and a
//      numberless connector (whose card shows setup_incomplete / no_number);
//      the DELETE's numberKept = !deleteReleasesNumber for the same connector;
//   7. DELETE: a B5-claimed number released (Twilio release once, LiveKit
//      removal once), numberKept false, its row gone; a non-claimed number
//      kept (numberKept true, no call); a failed release → 200, numberKept
//      false, numberRelease "pending", ONE admin alert naming the claim id
//      only, the number can't be attached (409 number_releasing), the
//      cleanup retries it → released;
//   8. ownership + sites: another user's connector → 404 not_found (nothing
//      claimed); B4's attach of an existing claimed number: same site → 201,
//      the claim's site ≠ the account's → 409 number_wrong_site, another user
//      → 404 number_not_found (the claim's own site refusal is defence in
//      depth, unit-tested: a connector's site is its owner's);
//   9. the cleanup: an unattached claim past 24 h → released; an attached
//      one kept; a pending claim past 1 h with no row → unknown → looked up
//      at the provider (nothing there) → failed + alert; BOTH
//      stored forms (0070: connector_id, and the old key "<key>:<connectorId>"
//      with connector_id NULL) handled alike, each logged with its connector;
//  10. (0070) connector_id: every claim writes it (the key = the client key
//      only, dry and on); the replay / conflict rules on an OLD-form row
//      (the same connector → the same result, another → 409
//      idempotency_conflict, pending → claim_in_progress, a pre-link key →
//      conflict); an old-form pending claim blocks another key for its
//      connector (claim_in_progress); unattachedClaimCount over both forms.
// Provoked DB states (declared): the active tenants' users.products hold a
// connect BASE (the number entitlement's paid connect plan); users.subscription_status flipped to
// 'canceled' so a FIRST connector becomes deletable (B4's rule) and back;
// one claim's site flipped to 'reception' (the cross-site case); two
// connectors' phone_number_id cleared (a claimed number left unattached: the
// cross-site attach and the cleanup cases); claims' created_at moved back
// (the cleanup delays); one pending claim inserted directly (a crash); one
// old-form active claim + its phone_numbers row and one new-form stale
// pending claim inserted directly (the cleanup over both forms); old-form /
// pre-link claims (active, pending) + a phone_numbers row inserted directly
// for OLDF / OLDP (rows only the pre-0070 code wrote); one
// connector soft-deleted INSIDE the claim's success transaction (rolled back
// with it: the attach-time failure).
// Plain `npm test` skips it. Run it with:  bash scripts/connector-numbers-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.
// Mock data only (example.com / example.test, +1555 / +97235550…).

import assert from "node:assert/strict";
import dns from "node:dns";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.CONNECTOR_NUMBERS_DB_TEST_URL;
if (!url) {
  console.log("skip: connector numbers DB part (no CONNECTOR_NUMBERS_DB_TEST_URL — see scripts/connector-numbers-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|PRODUCT_ORDERS|^CONNECTORS_WRITE$|^CONNECTOR_NUMBERS$|SECRETS_KEY|TAMARAVOX/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorNumbersHooks?: boolean }).__connectorNumbersHooks) throw new Error("module hooks missing: run through scripts/connector-numbers-db.sh");
process.env.DATABASE_URL = url;
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mocktest";
// Prod's value: a create needs connect OWNED, CLIENT_AGENT included (lib/connect-ownership.ts).
process.env.CLIENT_AGENT = "all";
// This suite buys far more than a day's cap: the cap has its own suite (connector-number-cap-db).
process.env.CONNECTOR_NUMBER_DAILY_CAP = "1000";

// Nothing leaves the process.
const network: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  network.push(u);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;
(dns.promises as { lookup: unknown }).lookup = async (hostname: string) => {
  if (hostname.endsWith(".example.com")) return [{ address: "8.8.4.4", family: 4 }];
  throw new Error("test: no DNS");
};

const fake = fakeState();
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const key = (n: number) => `00000000-0000-4000-a000-${n.toString(16).padStart(12, "0")}`;
const IL = (n: number) => `+9723555${String(n).padStart(4, "0")}`;

const ADMIN = id(0xad);
const TV = id(0x51); // trialing vox: dry flow
const T2 = id(0x52); // trialing vox: on, idempotency, trial 2nd
const TC = id(0x53); // trialing vox: concurrent different keys
const TK = id(0x54); // trialing vox: concurrent same key
const PAID = id(0x55); // active reception: first included, 2nd refused, delete releases
const PAID2 = id(0x56); // active vox: failed release on delete
const PAID3 = id(0x57); // active reception: non-claimed number kept
const ROLL = id(0x58); // active, a paid connect plan: rollbacks (a trial's rolled-back purchase uses up its one number: number-entitlement-db)
const SITE = id(0x59); // active vox: cross-site
const OTHER = id(0x5a); // active vox: another user's claim
const PAUSED = id(0x5b); // trial_paused
const CLEAN = id(0x5c); // active: cleanup
const CLEAN2 = id(0x5d); // active: cleanup, attached (kept)
const OLDF = id(0x5e); // active vox: replay of old-form rows (0070)
const OLDP = id(0x5f); // active vox: old-form pending in flight, unattachedClaimCount (0070)
const OFA = id(0x60); // active vox: the offer token (section 11)
const WORLD = id(0x62); // active vox: numbers outside Israel (section 12)
const OFB = id(0x61); // active vox: the offer token, another user (section 11)

type Json = Record<string, unknown> & { error?: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const propose = await import("../../app/api/dashboard/connectors/numbers/propose/route");
  const claimRoute = await import("../../app/api/dashboard/connectors/numbers/claim/route");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const item = await import("../../app/api/dashboard/connectors/[id]/route");
  const testRoute = await import("../../app/api/dashboard/connectors/[id]/test/route");
  const cron = await import("../../app/api/cron/connector-numbers/route");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
  const { claimAttachDeps } = await import("../../lib/connectors/numbers");
  const { unattachedClaimCount } = await import("../../lib/connectors/number-claims");
  const { oldLinkedKey } = await import("../../lib/connectors/claim-connector");
  const offerTok = await import("../../lib/connectors/offer-token");
  const { currentKeyForDerivation } = await import("../../lib/crypto/secret-box");
  // The claim needs propose's offer token: a claim sent without one gets a valid token for its own number (fixtures/connector-numbers/offer.ts);
  // section 11 sends its tokens explicitly.
  const { withOffer } = await import("./fixtures/connector-numbers/offer");
  /** The 0070 columns of a claim: [idempotency_key, connector_id]. */
  const claimCols = async (claimId: string) =>
    Object.values((await rows<{ k: string; c: string | null }>(sql`SELECT idempotency_key AS k, connector_id AS c FROM connector_number_claims WHERE id = ${claimId}`))[0]);
  /** The connector the cleanup / release logged for a claim, per event. */
  const loggedConnector = async (claimId: string) =>
    Object.fromEntries(
      (await rows<{ event: string; c: string | null }>(sql`SELECT event, metadata->>'connectorId' AS c FROM events WHERE metadata->>'claimId' = ${claimId} ORDER BY created_at`)).map((r) => [r.event, r.c]),
    );

  const alerts: Array<{ key: string; subject: string; body: string }> = [];
  numberClaimDeps.alert = async (a) => {
    alerts.push({ key: a.key, subject: a.subject, body: a.body });
    return true;
  };

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const n = async (q: ReturnType<typeof sql>) => Number((await rows<{ n: number }>(q))[0].n);
  const as = (uid: string | null) => {
    g.__campgateSession = uid ? { user: { id: uid, email: `${uid.slice(-4)}@example.test` } } : null;
  };
  const setEnv = (k: "CONNECTORS_WRITE" | "CONNECTOR_NUMBERS" | "PRODUCT_ORDERS", v: string | null) => {
    if (v === null) delete process.env[k];
    else process.env[k] = v;
  };
  const qs = (params: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined));
    return p.toString() ? `?${p}` : "";
  };
  const res = async (r: Response) => {
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const proposeNum = async (country: string | undefined, extra: { exclude?: string; asUserId?: string; connectorId?: string } = {}) =>
    res(await propose.GET(new NextRequest(`http://localhost/api/dashboard/connectors/numbers/propose${qs({ country, ...extra })}`)));
  /** propose's answer as the older clients read it: the status and `number` alone. */
  const first = (r: { status: number; body: Json }) => ({ status: r.status, number: r.body.number });
  const claim = async (body: unknown, asUserId?: string) =>
    res(
      await claimRoute.POST(
        new NextRequest(`http://localhost/api/dashboard/connectors/numbers/claim${qs({ asUserId })}`, {
          method: "POST",
          body: JSON.stringify(withOffer(asUserId ?? g.__campgateSession?.user.id ?? "", body)),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  const createConnector = async (phoneNumberId: string, k: number) =>
    res(
      await collection.POST(
        new NextRequest("http://localhost/api/dashboard/connectors", {
          method: "POST",
          body: JSON.stringify({ name: `Bot ${k}`, url: `https://bot${k}.example.com/hook`, mode: "lead", phoneNumberId }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  /** A connector WITHOUT a number (the agent first; its number attached by the claim). */
  const createDraft = async (k: number) =>
    res(
      await collection.POST(
        new NextRequest("http://localhost/api/dashboard/connectors", {
          method: "POST",
          body: JSON.stringify({ name: `Bot ${k}`, url: `https://bot${k}.example.com/hook`, mode: "lead" }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  const draftId = (r: { status: number; body: Json }) => {
    assert.equal(r.status, 201, `numberless create → 201 (${JSON.stringify(r.body)})`);
    return (r.body.connector as Json).id as string;
  };
  const claimFor = (connectorId: string, e164: string, k: number, country = "IL") => claim({ e164, country, idempotencyKey: key(k), connectorId });
  const testConn = async (cid: string) =>
    res(
      await testRoute.POST(new NextRequest(`http://localhost/api/dashboard/connectors/${cid}/test`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } }), {
        params: Promise.resolve({ id: cid }),
      }),
    );
  const connOf = async (cid: string) =>
    (await rows<{ phone_number_id: string | null; deleted_at: Date | null }>(sql`SELECT phone_number_id, deleted_at FROM connectors WHERE id = ${cid}`))[0];
  const agentTests = () => ((globalThis as { __agentTests?: Array<{ url: string }> }).__agentTests ??= []);
  const nextSid = () => `PNfake${String(fake.sidSeq + 1).padStart(4, "0")}`;
  const del = async (cid: string) =>
    res(await item.DELETE(new NextRequest(`http://localhost/api/dashboard/connectors/${cid}`, { method: "DELETE" }), { params: Promise.resolve({ id: cid }) }));
  // B7: the card's deleteReleasesNumber, as the list GET sends it (the session's account).
  const releasesFlag = async (cid: string) => {
    const page = await res(await collection.GET(new NextRequest("http://localhost/api/dashboard/connectors")));
    const card = (page.body.connectors as Json[]).find((c) => c.id === cid);
    assert.ok(card, `card ${cid} listed`);
    return card!.deleteReleasesNumber;
  };
  const runCron = async () => {
    process.env.INTERNAL_SECRET = "mock-internal-secret";
    return res(await cron.GET(new NextRequest("http://localhost/api/cron/connector-numbers", { headers: { "x-internal-secret": "mock-internal-secret" } })));
  };
  const claimsOf = (uid: string) =>
    rows<{ id: string; status: string; site: string; provider: string; e164: string; twilio_sid: string; phone_number_id: string | null; released_at: Date | null }>(
      sql`SELECT id, status, site, provider, e164, twilio_sid, phone_number_id, released_at FROM connector_number_claims WHERE user_id = ${uid} ORDER BY created_at, id`,
    );
  const numbersOf = (uid: string) =>
    rows<{ id: string; phone_number: string; twilio_sid: string; country_code: string; label: string }>(
      sql`SELECT id, phone_number, twilio_sid, country_code, label FROM phone_numbers WHERE user_id = ${uid} ORDER BY created_at, id`,
    );
  const md5 = async (table: string) =>
    (await rows<{ m: string }>(sql.raw(`SELECT count(*) || ':' || md5(coalesce(string_agg(t::text, E'\\n' ORDER BY t::text), '')) AS m FROM ${table} t`)))[0].m;
  const snapshot = async () => [await md5("connector_number_claims"), await md5("phone_numbers"), await md5("connectors")].join("|");
  const purchases = () => fake.calls.filter((c) => c.startsWith("purchase")).length;

  // ── Seed (mock only) ───────────────────────────────────────────────────
  const paidUntil = new Date(Date.now() + 10 * 86400_000).toISOString();
  for (const [uid, role, status, site] of [
    [ADMIN, "admin", "active", "reception"],
    [TV, "user", "trialing", "vox"],
    [T2, "user", "trialing", "vox"],
    [TC, "user", "trialing", "vox"],
    [TK, "user", "trialing", "vox"],
    [PAID, "user", "active", "reception"],
    [PAID2, "user", "active", "vox"],
    [PAID3, "user", "active", "reception"],
    [ROLL, "user", "active", "vox"],
    [SITE, "user", "active", "vox"],
    [OTHER, "user", "active", "vox"],
    [PAUSED, "user", "trial_paused", "vox"],
    [CLEAN, "user", "active", "vox"],
    [CLEAN2, "user", "active", "vox"],
    [OLDF, "user", "active", "vox"],
    [OLDP, "user", "active", "vox"],
    [OFA, "user", "active", "vox"],
    [OFB, "user", "active", "vox"],
    [WORLD, "user", "active", "vox"],
  ] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@connector-numbers.example.test`}, 'x', ${role}, 'premium', ${status}, 'monthly', ${paidUntil}, true, 'fr', ${site})`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
  }
  // Creating a connector needs the connect product (409 connect_not_owned): every seeded tenant holds it ({ products } keeps its former grandfathered entries, adds connect).
  // A paid account buys a number only on a paid CONNECT plan (the number entitlement, lib/connectors/number-entitlement.ts):
  // provoked, the active tenants hold a connect BASE (a state no route can write today).
  await db.execute(sql`UPDATE users SET products = CASE WHEN subscription_status IN ('trialing', 'trial_paused') THEN '{"base":"reception_multi","addons":["connect"]}'::jsonb ELSE '{"base":"connect","addons":["reception_multi","sales"]}'::jsonb END WHERE products IS NULL AND role <> 'admin'`);
  // PAID3: a reception (onboarding-style) number, NOT claimed through B5.
  const RECEPTION_NUM = id(0x700);
  await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, twilio_sid, country_code) VALUES (${RECEPTION_NUM}, ${PAID3}, '+15550000700', 'Numéro principal', 'PNmockreception', 'IL')`);

  // ── 1. Switch unset → 404, nothing written, the fakes never loaded ────
  setEnv("CONNECTOR_NUMBERS", null);
  setEnv("CONNECTORS_WRITE", "on");
  const before = await snapshot();
  for (const who of [ADMIN, TV]) {
    as(who);
    for (const r of [await proposeNum("IL"), await proposeNum("FR"), await claim({ e164: IL(1), country: "IL", idempotencyKey: key(1), connectorId: id(0xc1) })]) {
      assert.deepEqual([r.status, r.body], [404, { error: "connector_numbers_off" }], "CONNECTOR_NUMBERS unset → 404 connector_numbers_off");
    }
  }
  for (const v of ["", "true", "yes", "1"]) {
    setEnv("CONNECTOR_NUMBERS", v);
    as(ADMIN);
    assert.equal((await proposeNum("IL")).body.error, "connector_numbers_off", `CONNECTOR_NUMBERS=${JSON.stringify(v)} = off`);
  }
  setEnv("CONNECTOR_NUMBERS", "dry");
  setEnv("CONNECTORS_WRITE", null);
  as(TV);
  assert.deepEqual(await proposeNum("IL"), { status: 404, body: { error: "connectors_write_off" } }, "numbers allowed but CONNECTORS_WRITE closed → connectors_write_off");
  setEnv("CONNECTOR_NUMBERS", null);
  as(null);
  assert.equal((await proposeNum("IL")).status, 401, "signed out → 401");
  as(TV);
  assert.equal((await proposeNum("IL", { asUserId: T2 })).status, 403, "a tenant with a foreign asUserId → 403");
  assert.equal(await snapshot(), before, "switch off: nothing written");
  assert.deepEqual([fake.loaded, fake.calls, network], [[], [], []], "switch off: no provider module loaded, no call, no network");
  console.log("ok: switch off (404 connector_numbers_off, nothing written, nothing called)");

  // ── 2. Dry: the whole flow (create → test → claim → delete), zero real calls ─
  setEnv("CONNECTOR_NUMBERS", "dry");
  setEnv("CONNECTORS_WRITE", "on");
  as(TV);
  // The agent first: a numberless connector (propose is for a connector), tested, THEN its number.
  const tvDraft = await createDraft(1);
  assert.equal(tvDraft.status, 201, "dry: a connector created without a number");
  const tvConn = draftId(tvDraft);
  const p1 = await proposeNum("IL", { connectorId: tvConn });
  assert.deepEqual(first(p1), { status: 200, number: { e164: "+15559720001", label: "Mock" } }, "dry: the first deterministic mock number");
  assert.deepEqual(
    (p1.body.numbers as Json[]).map((x) => x.e164),
    ["+15559720001", "+15559720002", "+15559720003", "+15559720004", "+15559720005"],
    "dry: five numbers, the first one = `number`",
  );
  const p2 = await proposeNum("IL", { exclude: "+15559720001", connectorId: tvConn });
  assert.deepEqual(p2.body.number, { e164: "+15559720002", label: "Mock" }, "« En voir un autre » = ?exclude");
  assert.deepEqual(await proposeNum("FR", { connectorId: tvConn }), { status: 400, body: { error: "country_unavailable" } }, "FR → 400 country_unavailable");
  assert.deepEqual(await proposeNum(undefined, { connectorId: tvConn }), { status: 400, body: { error: "country_unavailable" } });
  assert.equal(await n(sql`SELECT count(*) AS n FROM connector_number_claims`), 0, "propose never claims");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE user_id = ${TV}`), 0, "propose never buys");
  assert.equal((await connOf(tvConn)).phone_number_id, null, "numberless");
  assert.deepEqual(
    [(tvDraft.body.connector as Json).state, (tvDraft.body.connector as Json).setupIssue, (tvDraft.body.connector as Json).deleteReleasesNumber],
    ["setup_incomplete", "no_number", false],
    "B7: a connector created without a number shows setup_incomplete / no_number (never online), nothing to release",
  );
  // The trial has 2 agents (Jonathan 16/12): the numberless ones count, the 3rd create is refused.
  draftId(await createDraft(2));
  assert.deepEqual(await createDraft(24), { status: 409, body: { error: "trial_limit" } }, "the numberless ones count: a trial's 3rd create → 409 trial_limit");
  agentTests().length = 0;
  const tvTest = await testConn(tvConn);
  assert.deepEqual([tvTest.status, tvTest.body.ok], [200, true], "the test works on the numberless connector (mocked agent)");
  assert.deepEqual(agentTests().map((t) => t.url), ["https://bot1.example.com/hook"]);
  assert.deepEqual(
    await claim({ e164: "+15559720001", country: "IL", idempotencyKey: key(0x10) }),
    { status: 400, body: { error: "invalid_body", fields: ["connectorId"] } },
    "the claim needs its connectorId",
  );
  assert.deepEqual(
    await claimFor(tvConn, IL(1), 0x10),
    { status: 400, body: { error: "invalid_body", fields: ["e164"] } },
    "dry: a real-looking number is not a dry mock",
  );
  const dc = await claimFor(tvConn, "+15559720001", 0x11);
  assert.equal(dc.status, 201, "dry claim → 201");
  const [dryRow] = await numbersOf(TV);
  assert.deepEqual([dc.body.phoneNumberId, dc.body.e164, dc.body.connectorId], [dryRow.id, "+15559720001", tvConn]);
  assert.equal((dc.body.connector as Json).numberE164, "+15559720001", "the answer carries the numbered connector");
  assert.ok(Array.isArray((dc.body.page as Json).connectors), "…and the page");
  assert.equal((await connOf(tvConn)).phone_number_id, dryRow.id, "the number attached: the connector now has phone_number_id");
  assert.notEqual((dc.body.connector as Json).setupIssue, "no_number", "B7: once numbered, no longer no_number");
  assert.equal((dc.body.connector as Json).deleteReleasesNumber, true, "B7: a dry-claimed number → deleteReleasesNumber true");
  assert.equal(await releasesFlag(tvConn), true, "…in the list GET too");
  assert.deepEqual([dryRow.phone_number, dryRow.twilio_sid, dryRow.country_code, dryRow.label], ["+15559720001", "", "IL", "Agent"], "dry: the same phone_numbers row, no Twilio SID");
  const [dryClaim] = await claimsOf(TV);
  assert.deepEqual([dryClaim.status, dryClaim.provider, dryClaim.site, dryClaim.phone_number_id], ["active", "dry", "vox", dryRow.id], "the claim: active, dry, the claimer's site");
  assert.deepEqual(await claimCols(dryClaim.id), [key(0x11), tvConn], "0070, dry: the claim writes connector_id; its key is the client key only");
  assert.deepEqual((await proposeNum("IL", { connectorId: tvConn })).body.number, { e164: "+15559720002", label: "Mock" }, "a taken mock number is never proposed again");
  await db.execute(sql`UPDATE users SET subscription_status = 'canceled' WHERE id = ${TV}`); // provoked: the first connector becomes deletable
  const dDel = await del(tvConn);
  assert.deepEqual([dDel.status, dDel.body.numberKept, dDel.body.numberRelease], [200, false, "released"], "dry: the claimed number released on delete");
  assert.equal((await numbersOf(TV)).length, 0, "its phone_numbers row is gone");
  assert.equal((await claimsOf(TV))[0].status, "released");
  await db.execute(sql`UPDATE users SET subscription_status = 'trialing' WHERE id = ${TV}`); // provoked back
  assert.deepEqual(await claimFor(tvConn, "+15559720002", 0x12), { status: 404, body: { error: "not_found" } }, "a deleted connector → 404 not_found");
  assert.deepEqual([fake.loaded, fake.calls, network], [[], [], []], "dry: the fake Twilio / LiveKit modules were NEVER loaded, no call, no network");
  console.log("ok: dry (create numberless → test → claim attaches → delete releases; zero real calls, no client loaded)");

  // ── 3/4. Admin mode, then on ───────────────────────────────────────────
  as(T2);
  const t2Conn = draftId(await createDraft(3)); // before admin mode: propose is for a connector
  fake.available = ["+15550009999", IL(1), IL(2), IL(3), IL(4), IL(5), IL(6), IL(7), IL(8), IL(9), IL(10), IL(11), IL(12), IL(13), IL(14), IL(15), IL(16), IL(17), IL(18), IL(19), IL(20)];
  setEnv("CONNECTOR_NUMBERS", "admin");
  as(T2);
  assert.deepEqual(await proposeNum("IL"), { status: 404, body: { error: "connector_numbers_off" } }, "admin mode: a tenant is refused");
  assert.deepEqual(fake.loaded, [], "admin mode, tenant: nothing loaded");
  as(ADMIN);
  const ap = await proposeNum("IL", { asUserId: T2, connectorId: t2Conn });
  assert.deepEqual(first(ap), { status: 200, number: { e164: IL(1), label: "Mock City" } }, "admin mode: an admin gets the real path (non-IL numbers filtered)");
  assert.deepEqual(fake.calls, ["search IL 20"], "propose: a search, never a purchase");
  fake.calls.length = 0;

  setEnv("CONNECTOR_NUMBERS", "on");
  as(T2);
  assert.deepEqual((await proposeNum("IL", { exclude: `${IL(1)},${IL(2)}`, connectorId: t2Conn })).body.number, { e164: IL(3), label: "Mock City" }, "exclude several");
  assert.equal(purchases(), 0, "propose never buys");
  const c1 = await claimFor(t2Conn, IL(1), 0x21);
  assert.equal(c1.status, 201, "on: claim { connectorId } → 201");
  const [t2Num] = await numbersOf(T2);
  assert.deepEqual([c1.body.phoneNumberId, c1.body.e164, c1.body.connectorId], [t2Num.id, IL(1), t2Conn]);
  assert.equal((await connOf(t2Conn)).phone_number_id, t2Num.id, "the number attached to the connector");
  assert.deepEqual([t2Num.twilio_sid.startsWith("PNfake"), t2Num.country_code], [true, "IL"]);
  assert.deepEqual(fake.calls.filter((c) => !c.startsWith("search")), [`purchase ${IL(1)}`, `trunk+ ${IL(1)}`], "ONE purchase (no explicit trunkSid), ONE LiveKit add");
  assert.deepEqual(await claimCols((await claimsOf(T2))[0].id), [key(0x21), t2Conn], "0070, on: connector_id written by the claim, the key alone (no \":<connectorId>\")");
  const c1again = await claimFor(t2Conn, IL(1), 0x21);
  assert.deepEqual(c1again, c1, "new form: the same key + the same connector → the same result");
  const c1other = await claim({ e164: IL(5), country: "IL", idempotencyKey: key(0x21).toUpperCase(), connectorId: t2Conn.toUpperCase() });
  assert.deepEqual(c1other, c1, "the same key + connector (any case, any number) → the same result, never a second purchase");
  assert.deepEqual(await claimFor(id(0xc0ffee), IL(5), 0x21), { status: 409, body: { error: "idempotency_conflict" } }, "new form: the same key with ANOTHER connector → 409 idempotency_conflict");
  assert.equal(purchases(), 1, "idempotent: still one purchase");
  assert.deepEqual(await claimFor(t2Conn, IL(2), 0x22), { status: 409, body: { error: "connector_has_number" } }, "an already numbered connector → 409 connector_has_number");
  assert.deepEqual(await claimFor(t2Conn, "+33612345678", 0x23, "FR"), { status: 400, body: { error: "country_unavailable" } }, "claim FR → 400 country_unavailable");
  assert.deepEqual(await claimFor(t2Conn, "+15550009999", 0x24), { status: 400, body: { error: "invalid_body", fields: ["e164"] } }, "a number outside the country's prefix");
  assert.equal(purchases(), 1);
  console.log("ok: admin mode + on (propose never buys; claim attaches; idempotent; other connector 409; numbered 409; FR refused)");

  // Two concurrent claims for the SAME connector, different keys → ONE number bought.
  as(TC);
  const tcConn = draftId(await createDraft(4));
  const [ca, cb] = await Promise.all([claimFor(tcConn, IL(3), 0x31), claimFor(tcConn, IL(4), 0x32)]);
  assert.deepEqual([ca.status, cb.status].sort(), [201, 409], "two concurrent claims for one connector: one wins");
  const lost = [ca, cb].find((r) => r.status === 409)!;
  assert.ok(["claim_in_progress", "connector_has_number"].includes(lost.body.error!), `the other: 409 (${lost.body.error})`);
  assert.equal((await numbersOf(TC)).length, 1, "exactly one number bought");
  assert.equal(purchases(), 2);
  assert.equal((await connOf(tcConn)).phone_number_id, (await numbersOf(TC))[0].id, "the connector holds the one bought");
  assert.deepEqual(
    (await rows<{ c: string }>(sql`SELECT connector_id AS c FROM connector_number_claims WHERE user_id = ${TC} AND status = 'active'`)).map((r) => r.c),
    [tcConn],
    "0070: the one active claim records its connector",
  );
  // The same key twice at once → one purchase.
  as(TK);
  const tkConn = draftId(await createDraft(5));
  const same = await Promise.all([1, 2].map(() => claimFor(tkConn, IL(6), 0x41)));
  assert.equal(purchases(), 3, "the same key concurrently: ONE purchase");
  assert.ok(same.some((r) => r.status === 201), "one of them 201");
  for (const r of same) assert.ok(r.status === 201 || (r.status === 409 && r.body.error === "claim_in_progress"), `the other: the same 201 or 409 claim_in_progress (${r.status})`);
  const settled = await claimFor(tkConn, IL(6), 0x41);
  assert.deepEqual(settled, same.find((r) => r.status === 201), "a retry after → the same result");
  console.log("ok: concurrency (one connector, different keys: one number; same key: one purchase)");

  // Paid: the first included; a 2nd connector, a 2nd number refused (B6).
  as(PAID);
  const paidConn = draftId(await createDraft(7));
  const pc = await claimFor(paidConn, IL(7), 0x51);
  assert.equal(pc.status, 201, "paid: the first number is included");
  assert.deepEqual(await createDraft(8), { status: 409, body: { error: "orders_closed" } }, "paid 2nd create, PRODUCT_ORDERS off → orders_closed");
  setEnv("PRODUCT_ORDERS", "on");
  const paid2Conn = draftId(await createDraft(9));
  assert.deepEqual(await claimFor(paid2Conn, IL(8), 0x53), { status: 409, body: { error: "extra_number_unavailable" } }, "a 2nd number, orders open → extra_number_unavailable (B6)");
  assert.equal((await connOf(paid2Conn)).phone_number_id, null, "…the connector stays numberless");
  setEnv("PRODUCT_ORDERS", null);
  as(PAUSED);
  const pausedConn = draftId(await createDraft(10));
  assert.deepEqual(await claimFor(pausedConn, IL(8), 0x54), { status: 409, body: { error: "account_inactive" } }, "trial_paused → account_inactive");
  assert.equal(purchases(), 4);
  console.log("ok: limits (paid: first included, 2nd refused; paused refused)");

  // ── 6. Failures after the purchase → released, no row, connector numberless ─
  as(ROLL);
  const rollConn = draftId(await createDraft(11));
  const numberless = async () => {
    const c = await connOf(rollConn);
    assert.deepEqual([c.phone_number_id, c.deleted_at], [null, null], "the connector stays live and numberless");
  };
  fake.calls.length = 0;
  fake.fail.addToTrunk = true;
  const sid5 = nextSid();
  const r1 = await claimFor(rollConn, IL(9), 0x61);
  fake.fail.addToTrunk = false;
  assert.deepEqual([r1.status, r1.body], [502, { error: "purchase_failed" }], "trunk failure → 502 purchase_failed");
  assert.deepEqual(fake.calls, [`purchase ${IL(9)}`, `trunk+ ${IL(9)}`, `release ${sid5}`], "released (not trunked: no trunk removal)");
  assert.equal((await numbersOf(ROLL)).length, 0, "no phone_numbers row");
  await numberless();
  assert.equal((await claimsOf(ROLL))[0].status, "failed");
  assert.deepEqual(await claimFor(rollConn, IL(9), 0x61), r1, "the failed key replayed → the same 502, no purchase");
  assert.equal(fake.calls.length, 3);
  // A DB failure after the trunk: the purchase answers a number already on another account (UNIQUE).
  fake.calls.length = 0;
  fake.purchaseAnswers = IL(1);
  const sid6 = nextSid();
  const r2 = await claimFor(rollConn, IL(10), 0x62);
  fake.purchaseAnswers = undefined;
  assert.deepEqual([r2.status, r2.body.error], [502, "purchase_failed"]);
  assert.deepEqual(fake.calls, [`purchase ${IL(10)}`, `trunk+ ${IL(1)}`, `trunk- ${IL(1)}`, `release ${sid6}`], "DB failure → trunk entry removed, number released");
  assert.equal((await numbersOf(ROLL)).length, 0, "no row");
  await numberless();
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE phone_number = ${IL(1)}`), 1, "the other account's row untouched");
  // A failed purchase releases nothing.
  fake.calls.length = 0;
  fake.fail.purchase = true;
  const r3 = await claimFor(rollConn, IL(11), 0x63);
  fake.fail.purchase = false;
  assert.deepEqual([r3.status, fake.calls], [502, [`purchase ${IL(11)}`]], "a failed purchase: nothing to release");
  // Release failing during a rollback → one alert naming the claim id and the number (admin-only), never the account.
  fake.calls.length = 0;
  fake.fail.addToTrunk = true;
  fake.fail.release = true;
  const r4 = await claimFor(rollConn, IL(12), 0x64);
  fake.fail.addToTrunk = false;
  fake.fail.release = false;
  assert.equal(r4.status, 502);
  // The connector deleted while the number was being bought: the attach finds
  // no live numberless row (here: soft-deleted inside the success transaction,
  // so the delete rolls back with it) → the whole claim rolls back, released.
  const realAttach = claimAttachDeps.attach;
  claimAttachDeps.attach = async (tx, t) => {
    await tx.execute(sql`UPDATE connectors SET deleted_at = now() WHERE id = ${t.connectorId}`);
    return realAttach(tx, t);
  };
  fake.calls.length = 0;
  const sidA = nextSid();
  const rA = await claimFor(rollConn, IL(20), 0x66);
  claimAttachDeps.attach = realAttach;
  assert.deepEqual([rA.status, rA.body], [502, { error: "purchase_failed" }], "the connector no longer numberless at attach time → 502");
  assert.deepEqual(fake.calls, [`purchase ${IL(20)}`, `trunk+ ${IL(20)}`, `trunk- ${IL(20)}`, `release ${sidA}`], "bought → trunk entry removed → released");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE phone_number = ${IL(20)}`), 0, "no phone_numbers row");
  await numberless();
  const rollClaims = await claimsOf(ROLL);
  assert.deepEqual(rollClaims.map((c) => c.status), ["failed", "failed", "failed", "failed", "failed"], "every failed claim recorded failed; none uses a slot");
  const rollAlert = alerts.find((a) => a.key === `connector_number_release_failed:${rollClaims[3].id}`);
  assert.ok(rollAlert && rollAlert.body.includes(rollClaims[3].id) && rollAlert.body.includes("provider reference PNfake") && !rollAlert.body.includes(IL(12)) && !rollAlert.body.includes(ROLL), "the alert names the claim id and the provider's reference, not the account or the whole number");
  // After failures the connector can still get its number.
  const r5 = await claimFor(rollConn, IL(13), 0x65);
  assert.equal(r5.status, 201, "failed claims never use a slot");
  assert.equal((await connOf(rollConn)).phone_number_id, r5.body.phoneNumberId);
  console.log("ok: rollback (released + no row + connector numberless, failed claim, replay identical, alert = claim id + number)");

  // ── 7. DELETE releases a B5-claimed number ─────────────────────────────
  as(PAID);
  const paidNum = pc.body.phoneNumberId as string;
  await db.execute(sql`UPDATE users SET subscription_status = 'canceled' WHERE id = ${PAID}`); // provoked: first connector deletable
  fake.calls.length = 0;
  const [paidClaim] = await claimsOf(PAID);
  const pFlag = await releasesFlag(paidConn);
  assert.equal(pFlag, true, "B7: a number claimed through { connectorId } → deleteReleasesNumber true (list GET)");
  assert.equal((pc.body.connector as Json).deleteReleasesNumber, true, "B7: …and in the claim response's card");
  const pDel = await del(paidConn);
  assert.deepEqual([pDel.status, pDel.body.numberKept, pDel.body.numberRelease], [200, false, "released"], "B5 number: numberKept false");
  assert.equal(pDel.body.numberKept, !pFlag, "B7: the DELETE's numberKept = !deleteReleasesNumber");
  assert.deepEqual(fake.calls, [`release ${paidClaim.twilio_sid}`, `trunk- ${IL(7)}`], "Twilio release ONCE, LiveKit removal ONCE");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE id = ${paidNum}`), 0, "its phone_numbers row deleted");
  const [paidAfter] = await claimsOf(PAID);
  assert.deepEqual([paidAfter.status, paidAfter.released_at !== null], ["released", true]);
  assert.deepEqual(await claimFor(paidConn, IL(7), 0x51), { status: 409, body: { error: "claim_released" } }, "a released claim's key → claim_released");

  // A non-claimed number is kept.
  as(PAID3);
  const kCreate = await createConnector(RECEPTION_NUM, 70);
  assert.equal(kCreate.status, 201, "a create on an existing number: unchanged");
  await db.execute(sql`UPDATE users SET subscription_status = 'canceled' WHERE id = ${PAID3}`); // provoked
  fake.calls.length = 0;
  const kFlag = await releasesFlag((kCreate.body.connector as Json).id as string);
  assert.equal(kFlag, false, "B7: a reception onboarding number → deleteReleasesNumber false");
  // B7, provoked state (declared): a numberless live connector, inserted directly (no number = nothing to release).
  const NUMBERLESS = id(0x7b7);
  await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, phone_number_id) VALUES (${NUMBERLESS}, ${PAID3}, 'Mock numberless', 'https://numberless.example.com/hook', 'lead', NULL)`);
  assert.equal(await releasesFlag(NUMBERLESS), false, "B7: a numberless connector → deleteReleasesNumber false");
  const kDel = await del((kCreate.body.connector as Json).id as string);
  assert.deepEqual([kDel.status, kDel.body.numberKept, "numberRelease" in kDel.body], [200, true, false], "a non-claimed number: numberKept true");
  assert.equal(kDel.body.numberKept, !kFlag, "B7: the DELETE's numberKept = !deleteReleasesNumber");
  const nDel = await del(NUMBERLESS);
  assert.deepEqual([nDel.status, nDel.body.numberKept], [200, true], "B7: the numberless connector's DELETE keeps (releases nothing)");
  assert.deepEqual(fake.calls, [], "…and no provider call");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE id = ${RECEPTION_NUM}`), 1, "…and its row kept");

  // A failed release → 200, an alert, retried by the cleanup.
  as(PAID2);
  const fConn = draftId(await createDraft(14));
  const f = await claimFor(fConn, IL(14), 0x71);
  assert.equal(f.status, 201);
  const fNum = f.body.phoneNumberId as string;
  await db.execute(sql`UPDATE users SET subscription_status = 'canceled' WHERE id = ${PAID2}`); // provoked
  fake.calls.length = 0;
  fake.fail.release = true;
  const alertsBefore = alerts.length;
  const fFlag = await releasesFlag(fConn);
  const fDel = await del(fConn);
  assert.deepEqual([fDel.status, fDel.body.numberKept, fDel.body.numberRelease], [200, false, "pending"], "a failed release never fails the DELETE");
  assert.deepEqual([fFlag, fDel.body.numberKept], [true, false], "B7: numberKept = !deleteReleasesNumber (release pending)");
  const [fClaim] = await claimsOf(PAID2);
  assert.equal(fClaim.status, "releasing", "left releasing for the retry");
  assert.equal(alerts.length, alertsBefore + 1, "ONE admin alert");
  const fa = alerts[alerts.length - 1];
  assert.equal(fa.key, `connector_number_release_failed:${fClaim.id}`);
  assert.ok(fa.body.includes(fClaim.id) && fa.body.includes("provider reference PNfake") && !fa.body.includes(PAID2) && !fa.body.includes(IL(14)), "the alert names the claim id and the provider's reference, not the account or the whole number");
  await db.execute(sql`UPDATE users SET subscription_status = 'active' WHERE id = ${PAID2}`); // provoked back: may create again
  const reattach = await createConnector(fNum, 15);
  assert.deepEqual([reattach.status, reattach.body.error], [409, "number_releasing"], "a number being released can't be attached");
  fake.fail.release = false;
  const cr = await runCron();
  assert.equal(cr.status, 200);
  assert.equal((await claimsOf(PAID2))[0].status, "released", "the cleanup retried the release");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE id = ${fNum}`), 0);
  console.log("ok: DELETE (claimed released once, numberKept false; non-claimed kept; failed release → 200 + alert + retry)");

  // The VP's real-test path, on the fakes: an admin account with a first
  // connector on an existing number creates a 2nd one WITHOUT a number
  // (PRODUCT_ORDERS=admin), tests it, claims its number, deletes it → released.
  setEnv("CONNECTOR_NUMBERS", "admin");
  setEnv("PRODUCT_ORDERS", "admin");
  as(ADMIN);
  const ADMIN_NUM = id(0x7ad);
  await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, twilio_sid, country_code) VALUES (${ADMIN_NUM}, ${ADMIN}, '+15550000701', '', 'PNmockadmin', 'IL')`);
  assert.equal((await createConnector(ADMIN_NUM, 80)).status, 201, "the admin's first connector, on its existing number");
  const adminConn = draftId(await createDraft(81));
  assert.equal((await testConn(adminConn)).body.ok, true, "tested before its number");
  fake.calls.length = 0;
  const ac = await claimFor(adminConn, IL(19), 0xa1);
  assert.equal(ac.status, 201, "admin account: a number past the first (orders admin)");
  const aDel = await del(adminConn);
  assert.deepEqual([aDel.status, aDel.body.numberKept, aDel.body.numberRelease], [200, false, "released"], "the 2nd connector deleted → its number released");
  const [aClaim] = await claimsOf(ADMIN);
  assert.deepEqual(fake.calls, [`purchase ${IL(19)}`, `trunk+ ${IL(19)}`, `release ${aClaim.twilio_sid}`, `trunk- ${IL(19)}`], "buy → trunk → release → trunk removal, once each");
  setEnv("PRODUCT_ORDERS", null);
  setEnv("CONNECTOR_NUMBERS", "on");
  console.log("ok: the VP test path (admin: existing first connector, numberless 2nd, test, claim, delete → released)");

  // ── 8. Ownership and sites ─────────────────────────────────────────────
  as(SITE);
  const siteConn = draftId(await createDraft(15));
  as(OTHER);
  assert.deepEqual(await claimFor(siteConn, IL(15), 0x80), { status: 404, body: { error: "not_found" } }, "another user's connector → 404 not_found");
  assert.equal(await n(sql`SELECT count(*) AS n FROM connector_number_claims WHERE user_id = ${OTHER}`), 0, "…nothing claimed");
  as(SITE);
  const s1 = await claimFor(siteConn, IL(15), 0x81);
  assert.equal(s1.status, 201);
  const sNum = s1.body.phoneNumberId as string;
  assert.equal((await claimsOf(SITE))[0].site, "vox", "the claim records the claimer's site");
  // B4's attach of an existing claimed number keeps B5's site rules.
  await db.execute(sql`UPDATE connectors SET phone_number_id = NULL WHERE id = ${siteConn}`); // provoked: the claimed number unattached
  await db.execute(sql`UPDATE connector_number_claims SET site = 'reception' WHERE user_id = ${SITE}`); // provoked: cross-site
  assert.deepEqual(await createConnector(sNum, 16), { status: 409, body: { error: "number_wrong_site" } }, "a claim of another site → 409 number_wrong_site");
  await db.execute(sql`UPDATE connector_number_claims SET site = 'vox' WHERE user_id = ${SITE}`);
  as(OTHER);
  assert.deepEqual(await createConnector(sNum, 17), { status: 404, body: { error: "number_not_found" } }, "another user's claimed number → 404 number_not_found");
  as(SITE);
  setEnv("PRODUCT_ORDERS", "on");
  assert.equal((await createConnector(sNum, 18)).status, 201, "same user, same site → 201");
  setEnv("PRODUCT_ORDERS", null);
  console.log("ok: ownership + sites (another user's connector 404; cross-site 409 number_wrong_site; another user 404; same site 201)");

  // ── 9. The cleanup ─────────────────────────────────────────────────────
  as(CLEAN);
  const cleanConn = draftId(await createDraft(16));
  const u1 = await claimFor(cleanConn, IL(16), 0x91);
  await db.execute(sql`UPDATE connectors SET phone_number_id = NULL WHERE id = ${cleanConn}`); // provoked: an unattached claimed number
  as(CLEAN2);
  const clean2Conn = draftId(await createDraft(17));
  assert.equal((await claimFor(clean2Conn, IL(17), 0x92)).status, 201);
  await db.execute(sql`UPDATE connector_number_claims SET created_at = now() - interval '25 hours' WHERE user_id IN (${CLEAN}, ${CLEAN2})`); // provoked: past 24 h
  const stuckId = id(0x9ff);
  await db.execute(sql`INSERT INTO connector_number_claims (id, user_id, site, idempotency_key, e164, country_code, provider, status, created_at)
    VALUES (${stuckId}, ${CLEAN}, 'vox', ${`${key(0x93)}:${cleanConn}`}, ${IL(18)}, 'IL', 'twilio', 'pending', now() - interval '2 hours')`); // provoked: a crashed claim
  fake.calls.length = 0;
  const cleaned = await runCron();
  assert.equal(cleaned.status, 200);
  assert.equal(cleaned.body.released, 1);
  assert.equal(cleaned.body.failedPending, 1);
  const cleanClaims = await claimsOf(CLEAN);
  assert.deepEqual(Object.fromEntries(cleanClaims.map((c) => [c.e164, c.status])), { [IL(16)]: "released", [IL(18)]: "failed" });
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE id = ${u1.body.phoneNumberId as string}`), 0, "the unattached number released");
  // VP 04/12: the crashed claim's outcome is unknown → looked up at the provider by its friendly name (nothing there → failed).
  assert.deepEqual(fake.calls.sort(), [`release ${(await claimsOf(CLEAN)).find((c) => c.e164 === IL(16))!.twilio_sid}`, `trunk- ${IL(16)}`, `list connector claim ${stuckId}`].sort());
  assert.equal((await claimsOf(CLEAN2))[0].status, "active", "an attached claim is kept");
  assert.ok(alerts.some((a) => a.key === `connector_number_reconciled:${stuckId}`), "a crashed claim → checked at the provider + an alert (claim id)");
  assert.equal((await runCron()).body.released, 0, "a re-run does nothing more");
  assert.equal((await res(await cron.GET(new NextRequest("http://localhost/api/cron/connector-numbers")))).status, 401, "the cron needs the internal secret");
  // 0070: the cleanup over BOTH stored forms, each logged with its connector.
  const u1Claim = (await claimsOf(CLEAN)).find((c) => c.e164 === IL(16))!.id;
  assert.deepEqual(await claimCols(u1Claim), [key(0x91), cleanConn], "new form (column)");
  assert.deepEqual(await claimCols(stuckId), [oldLinkedKey(key(0x93), cleanConn), null], "old form (key, column NULL)");
  assert.deepEqual(await loggedConnector(u1Claim), { connector_number_claimed: cleanConn, connector_number_release_queued: cleanConn, connector_number_released: cleanConn }, "new form: queued + released, logged with its connector");
  assert.deepEqual(
    await loggedConnector(stuckId),
    { connector_number_pending_unknown: cleanConn, connector_number_unknown_nothing: cleanConn },
    "old form: the crashed claim → unknown → nothing bought (failed), its connector read from the key",
  );
  const OLD_NUM = id(0x9a0);
  const oldActive = id(0x9a1);
  const newPending = id(0x9a2);
  await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, twilio_sid, country_code) VALUES (${OLD_NUM}, ${CLEAN}, ${IL(90)}, 'Agent', 'PNmockold90', 'IL')`);
  await db.execute(sql`INSERT INTO connector_number_claims (id, user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, phone_number_id, status, created_at)
    VALUES (${oldActive}, ${CLEAN}, 'vox', ${oldLinkedKey(key(0x94), cleanConn)}, ${IL(90)}, 'IL', 'twilio', 'PNmockold90', ${OLD_NUM}, 'active', now() - interval '25 hours')`); // provoked: an old-form claim, unattached
  await db.execute(sql`INSERT INTO connector_number_claims (id, user_id, site, idempotency_key, connector_id, e164, country_code, provider, status, created_at)
    VALUES (${newPending}, ${CLEAN}, 'vox', ${key(0x95)}, ${cleanConn}, ${IL(89)}, 'IL', 'twilio', 'pending', now() - interval '2 hours')`); // provoked: a new-form crashed claim
  fake.calls.length = 0;
  const both = await runCron();
  assert.deepEqual([both.status, both.body.released, both.body.failedPending, both.body.queued], [200, 1, 1, 1], "the cleanup handles the old-form active and the new-form pending");
  assert.deepEqual(fake.calls.sort(), ["release PNmockold90", `trunk- ${IL(90)}`, `list connector claim ${newPending}`].sort(), "the old-form number released once (+ the crashed claim's lookup)");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE id = ${OLD_NUM}`), 0, "…its row gone");
  assert.deepEqual(
    Object.fromEntries((await claimsOf(CLEAN)).filter((c) => [oldActive, newPending].includes(c.id)).map((c) => [c.id, c.status])),
    { [oldActive]: "released", [newPending]: "failed" },
  );
  assert.deepEqual(await loggedConnector(oldActive), { connector_number_release_queued: cleanConn, connector_number_released: cleanConn }, "old form: queued + released, its connector read from the key");
  assert.deepEqual(
    await loggedConnector(newPending),
    { connector_number_pending_unknown: cleanConn, connector_number_unknown_nothing: cleanConn },
    "new form: unknown → failed, its connector read from the column",
  );
  assert.ok(alerts.some((a) => a.key === `connector_number_reconciled:${newPending}`), "the new-form crashed claim → an alert (claim id)");
  console.log("ok: cleanup (unattached past 24 h released; attached kept; crashed pending → checked at the provider → failed + alert; both stored forms, logged with their connector)");

  // ── 10. (0070) Old-form rows: replay / conflict, in flight, slots ──────
  fake.calls.length = 0;
  const buys = purchases();
  as(OLDF);
  const oldConn = draftId(await createDraft(20));
  const OLDF_NUM = id(0xa01);
  await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, twilio_sid, country_code) VALUES (${OLDF_NUM}, ${OLDF}, ${IL(91)}, 'Agent', 'PNmockold91', 'IL')`);
  await db.execute(sql`UPDATE connectors SET phone_number_id = ${OLDF_NUM} WHERE id = ${oldConn}`); // provoked: attached as the pre-0070 claim did
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, phone_number_id, status)
    VALUES (${OLDF}, 'vox', ${oldLinkedKey(key(0xb1), oldConn)}, ${IL(91)}, 'IL', 'twilio', 'PNmockold91', ${OLDF_NUM}, 'active')`); // provoked: an old-form active claim
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status)
    VALUES (${OLDF}, 'vox', ${oldLinkedKey(key(0xb2), oldConn)}, ${IL(92)}, 'IL', 'twilio', 'pending')`); // provoked: an old-form pending claim
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status)
    VALUES (${OLDF}, 'vox', ${key(0xb3)}, ${IL(93)}, 'IL', 'twilio', 'failed')`); // provoked: a pre-link claim (no connector)
  const oldReplay = await claimFor(oldConn, IL(94), 0xb1);
  assert.deepEqual([oldReplay.status, oldReplay.body.phoneNumberId, oldReplay.body.e164, oldReplay.body.connectorId], [201, OLDF_NUM, IL(91), oldConn], "old form: the same key + the same connector → the same result");
  const oldReplayUpper = await claim({ e164: IL(94), country: "IL", idempotencyKey: key(0xb1).toUpperCase(), connectorId: oldConn.toUpperCase() });
  assert.deepEqual(oldReplayUpper, oldReplay, "old form: any case → the same result");
  assert.deepEqual(await claimFor(id(0xbeef), IL(94), 0xb1), { status: 409, body: { error: "idempotency_conflict" } }, "old form: the same key + ANOTHER connector → 409 idempotency_conflict");
  assert.deepEqual(await claimFor(oldConn, IL(94), 0xb2), { status: 409, body: { error: "claim_in_progress" } }, "old form, pending: the same connector → claim_in_progress");
  assert.deepEqual(await claimFor(id(0xbeef), IL(94), 0xb2), { status: 409, body: { error: "idempotency_conflict" } }, "old form, pending: another connector → idempotency_conflict");
  assert.deepEqual(await claimFor(oldConn, IL(94), 0xb3), { status: 409, body: { error: "idempotency_conflict" } }, "a pre-link key (no connector) → idempotency_conflict");
  assert.equal(await n(sql`SELECT count(*) AS n FROM connector_number_claims WHERE user_id = ${OLDF}`), 3, "no new claim row: every replay read the old ones");

  as(OLDP);
  const pConn = draftId(await createDraft(21));
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status)
    VALUES (${OLDP}, 'vox', ${oldLinkedKey(key(0xc1), pConn)}, ${IL(95)}, 'IL', 'twilio', 'pending')`); // provoked: an old-form claim in flight for pConn
  assert.deepEqual(await claimFor(pConn, IL(96), 0xc2), { status: 409, body: { error: "claim_in_progress" } }, "an old-form pending claim blocks another key for its connector");
  assert.equal(await unattachedClaimCount(db, OLDP), 0, "slots: an old-form pending claim linked to a connector is not counted");
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, connector_id, e164, country_code, provider, status)
    VALUES (${OLDP}, 'vox', ${key(0xc3)}, ${pConn}, ${IL(97)}, 'IL', 'twilio', 'pending')`); // provoked: a new-form pending claim
  assert.equal(await unattachedClaimCount(db, OLDP), 0, "slots: a new-form pending claim (connector_id) is not counted");
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status)
    VALUES (${OLDP}, 'vox', ${key(0xc4)}, ${IL(98)}, 'IL', 'twilio', 'pending')`); // provoked: a pre-link pending claim
  assert.equal(await unattachedClaimCount(db, OLDP), 1, "slots: a pre-link pending claim (no connector) is counted");
  assert.deepEqual([purchases(), fake.calls], [buys, []], "0070 replays and refusals: never a purchase, never a provider call");
  console.log("ok: 0070 (connector_id written; old-form replay / conflict / in flight; unattachedClaimCount over both forms)");


  // ── 11. The offer: propose → ≤ 5 numbers + a signed token; the claim buys only an offered number ─
  // Provoked DB state (declared): one connector of OFA inserted directly and soft-deleted (a 2nd connector of a paid
  // account, which no route creates: the "another connector" case).
  setEnv("CONNECTOR_NUMBERS", "on");
  fake.available = Array.from({ length: 20 }, (_, k) => IL(60 + k));
  const IL_TERMS = { country: "IL", type: "local" } as const;
  const T0 = Date.parse("2026-12-01T10:00:00.000Z");
  offerTok.offerTokenDeps.now = () => T0;
  as(OFA);
  const xa = draftId(await createDraft(22));
  const ya = id(0x6a1);
  await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, deleted_at) VALUES (${ya}, ${OFA}, 'Bot Y', 'https://boty.example.com/hook', 'lead', now())`);
  as(OFB);
  const xb = draftId(await createDraft(23));
  as(OFA);
  fake.calls.length = 0;
  assert.deepEqual(await proposeNum("IL"), { status: 400, body: { error: "invalid_query", fields: ["connectorId"] } }, "propose needs its connectorId");
  assert.deepEqual(await proposeNum("IL", { connectorId: "nope" }), { status: 400, body: { error: "invalid_query", fields: ["connectorId"] } });
  assert.deepEqual(await proposeNum("IL", { connectorId: xb }), { status: 404, body: { error: "not_found" } }, "another account's connector → 404, no oracle");
  assert.deepEqual(await proposeNum("IL", { connectorId: ya }), { status: 404, body: { error: "not_found" } }, "a deleted connector → 404");
  assert.deepEqual(fake.calls, [], "refused proposals never search");

  const o1 = await proposeNum("IL", { connectorId: xa });
  assert.equal(o1.status, 200);
  const n1 = (o1.body.numbers as Json[]).map((x) => x.e164 as string);
  assert.deepEqual(n1, [IL(60), IL(61), IL(62), IL(63), IL(64)], "propose → FIVE numbers (the search still asks for 20)");
  assert.deepEqual(fake.calls, ["search IL 20"]);
  assert.deepEqual(o1.body.number, (o1.body.numbers as Json[])[0], "`number` = numbers[0] (older clients)");
  const tok1 = o1.body.offerToken as string;
  assert.match(tok1, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, "a base64url body.mac token");
  const before11 = [await snapshot(), purchases()];

  const offerClaim = (connectorId: string, e164: string, k: number, offerToken?: string) =>
    claim({ e164, country: "IL", idempotencyKey: key(k), connectorId, offerToken: offerToken ?? "" });
  const INVALID = { status: 400, body: { error: "offer_invalid" } };
  assert.deepEqual(await offerClaim(xa, IL(150), 0xd1, tok1), INVALID, "an UNPROPOSED +972 number → 400 offer_invalid (today's probe: bought)");
  assert.deepEqual(await offerClaim(xa, n1[0], 0xd2), INVALID, "no token → 400 offer_invalid");
  assert.deepEqual(await offerClaim(xa, n1[0], 0xd2, "x.y"), INVALID, "garbage → offer_invalid");
  // Tampered: the body re-encoded naming another number, the old MAC kept; and the MAC altered.
  const [body1, mac1] = tok1.split(".");
  const claims1 = JSON.parse(Buffer.from(body1, "base64url").toString("utf8")) as Record<string, unknown>;
  const forged = Buffer.from(JSON.stringify({ ...claims1, n: [IL(150)] }), "utf8").toString("base64url");
  assert.deepEqual(await offerClaim(xa, IL(150), 0xd3, `${forged}.${mac1}`), INVALID, "a tampered body → offer_invalid");
  const flipped = `${body1}.${mac1.slice(0, -2)}${mac1.endsWith("AA") ? "BB" : "AA"}`;
  assert.deepEqual(await offerClaim(xa, n1[0], 0xd3, flipped), INVALID, "a tampered MAC → offer_invalid");
  // Signed with the RAW SECRETS_KEY (no derivation label): refused; the same claims under the derived key pass below.
  const raw = currentKeyForDerivation()!;
  const exp1 = claims1.exp as number;
  const rawTok = offerTok.signOffer({ userId: OFA, connectorId: xa, e164s: n1, terms: IL_TERMS, exp: exp1 }, raw);
  assert.deepEqual(await offerClaim(xa, n1[0], 0xd4, rawTok), INVALID, "a token signed with the raw secret → offer_invalid");
  assert.equal(offerTok.signOffer({ userId: OFA, connectorId: xa, e164s: n1, terms: IL_TERMS, exp: exp1 }, offerTok.offerKey()!), tok1, "the derived key re-signs the same token");
  // Another connector of the SAME account: refused with A/X's token; its own token passes the offer (then 404: deleted).
  assert.deepEqual(await offerClaim(ya, n1[0], 0xd5, tok1), INVALID, "A/X's token for connector Y → offer_invalid");
  const tokY = offerTok.signOffer({ userId: OFA, connectorId: ya, e164s: n1, terms: IL_TERMS, exp: exp1 }, offerTok.offerKey()!);
  assert.deepEqual(await offerClaim(ya, n1[0], 0xd5, tokY), { status: 404, body: { error: "not_found" } }, "PRESENCE: Y's own token passes the offer check (404 = the connector check after it)");
  // Another account: A/X's token refused for B, on A's connector and on B's own.
  as(OFB);
  assert.deepEqual(await offerClaim(xa, n1[0], 0xd6, tok1), INVALID, "A/X's token used by user B (connector X) → offer_invalid");
  assert.deepEqual(await offerClaim(xb, n1[0], 0xd6, tok1), INVALID, "A/X's token used by user B on B's connector → offer_invalid");
  const ob = await proposeNum("IL", { connectorId: xb, exclude: n1.join(",") }); // B's own offer, not A's numbers (both are bought below)
  assert.deepEqual(await offerClaim(xa, (ob.body.number as Json).e164 as string, 0xd7, ob.body.offerToken as string), INVALID, "B's own token (for B's connector) on A's connector → offer_invalid");
  assert.deepEqual([await snapshot(), purchases()], before11, "every refusal: nothing written, nothing bought");

  // « Voir d'autres numéros »: a FRESH token naming the new numbers only; the old one stays valid for its own until it expires.
  as(OFA);
  const o2 = await proposeNum("IL", { connectorId: xa, exclude: n1.join(",") });
  const n2 = (o2.body.numbers as Json[]).map((x) => x.e164 as string);
  assert.deepEqual(n2, [IL(65), IL(66), IL(67), IL(68), IL(69)], "see others → the next five");
  assert.notEqual(o2.body.offerToken, tok1, "a fresh token");
  assert.deepEqual(await offerClaim(xa, n1[0], 0xd8, o2.body.offerToken as string), INVALID, "the new token does not name the old numbers");
  // Expiry at fixed instants (the clock injected): exp = T0 + 10 min.
  offerTok.offerTokenDeps.now = () => T0 + offerTok.OFFER_TTL_MS;
  assert.deepEqual(await offerClaim(xa, n1[0], 0xd9, tok1), { status: 400, body: { error: "offer_expired" } }, "at T0 + 10 min → 400 offer_expired");
  assert.deepEqual([await snapshot(), purchases()], before11, "expired: nothing written, nothing bought");
  offerTok.offerTokenDeps.now = () => T0 + offerTok.OFFER_TTL_MS - 1;
  const okA = await offerClaim(xa, n1[0], 0xd9, tok1);
  assert.equal(okA.status, 201, `PRESENCE: A/X's own token, 1 ms before expiry, for a number it names → 201 (${JSON.stringify(okA.body)})`);
  assert.equal(okA.body.e164, n1[0]);
  assert.equal(purchases(), (before11[1] as number) + 1, "one purchase");
  as(OFB);
  const okB = await offerClaim(xb, (ob.body.number as Json).e164 as string, 0xda, ob.body.offerToken as string);
  assert.equal(okB.status, 201, "PRESENCE: B's own token on B's own connector → 201");

  // The search timeout → 502 search_failed, no token.
  offerTok.offerTokenDeps.now = () => Date.now();
  as(OFA);
  fake.fail.searchTimeout = true;
  assert.deepEqual(await proposeNum("IL", { connectorId: xa }), { status: 502, body: { error: "search_failed" } }, "a search timeout → 502 search_failed");
  fake.fail.searchTimeout = false;
  console.log("ok: 11. offer: ≤ 5 numbers + a token; unproposed / tampered / raw-secret / other user / other connector → offer_invalid; expired → offer_expired; fresh token on see-others; search timeout → 502");

  // ── 12. Numbers outside Israel ─────────────────────────────────────────
  {
    const C = await import("../../lib/connectors/number-countries");
    const { appSettings } = await import("../../lib/db/schema");
    const US = (i: number) => `+1212555${String(1000 + i)}`;
    const PR = "+17875551000";
    const num = (e164: string, country: string, needsAddress = false) => ({ e164, country, voice: true, needsAddress });
    fake.countries = {
      IL: { prices: { local: 5.5 }, numbers: [] },
      US: { prices: { local: 1.15 }, numbers: [num(PR, "PR"), ...[1, 2, 3].map((i) => num(US(i), "US"))] },
      FR: { prices: { local: 1.35, national: 1.35 }, rules: 2, numbers: [num("+33155501000", "FR", true)] },
      BB: { prices: { local: 27 }, numbers: [num("+12465551000", "BB")] },
      DE: { prices: {}, numbers: [], unreadable: true },
      CA: { prices: { local: 1.15 }, numbers: [num("+14165551000", "CA")] },
      XK: { prices: { local: 1 }, numbers: [] },
    };
    const saved = { ...C.numberCountryDeps };
    let clock = Date.now();
    C.numberCountryDeps.now = () => new Date(clock);
    const lines = async () => (await db.execute(sql`SELECT event, message, metadata FROM events WHERE event = 'number_countries_read' ORDER BY created_at`)) as unknown as Json[];

    // The read: one line, stored, not read again while fresh.
    assert.equal(await C.refreshNumberCountries(), "read");
    assert.equal(await C.refreshNumberCountries(), "fresh");
    const [line, ...more] = await lines();
    assert.equal(more.length, 0, "one line");
    assert.equal(line.message, "Open: IL CA US | documents: FR | price: BB | unavailable: DE | of which not readable: DE | no dialling code: XK");
    assert.ok(!/[+@]|\$|1\.15/.test(JSON.stringify(line)), "country codes and reasons only");

    const closedBy = { address: ["FR local"], regulation: [], price: ["BB local"], no_number: [], no_price: [], unread: ["DE"] };
    assert.deepEqual((line.metadata as Json).closedBy, closedBy, "the test that closed each country");
    const shown = async () => (await C.numberCountriesForAdmin())!;
    assert.deepEqual((await shown()).closed.map((c) => [c.code, c.reason, c.test, c.type]), [["FR", "documents", "address", "local"], ["BB", "price", "price", "local"], ["DE", "unavailable", "unread", undefined]]);
    assert.deepEqual([(await shown()).inUse, (await shown()).at], [true, clock]);

    // A list stored under the older rule: served as it is, read again at once,
    // and kept when that read fails (Israel's price with it).
    const [{ value }] = await db.select().from(appSettings).where(sql`${appSettings.key} = ${C.NUMBER_COUNTRIES_KEY}`);
    const { v: _v, ...old } = JSON.parse(value) as Json;
    void _v;
    old.closed = (old.closed as Json[]).map(({ code, reason }) => ({ code, reason }));
    await db.update(appSettings).set({ value: JSON.stringify(old) }).where(sql`${appSettings.key} = ${C.NUMBER_COUNTRIES_KEY}`);
    const supplier = fake.countries;
    fake.countries = undefined;
    assert.equal(await C.refreshNumberCountries(), "failed", "an older rule's list is read again");
    assert.equal((await C.numberTerms("IL", "vox"))?.monthlyUsd, 5.5, "and kept when that fails");
    assert.deepEqual((await shown()).closed.map((c) => c.test), [undefined, undefined, undefined]);
    fake.countries = supplier;
    assert.equal(await C.refreshNumberCountries(), "read");
    assert.equal(await C.refreshNumberCountries(), "fresh");

    // The switch in the code is off: the list is read and nothing else changes.
    as(WORLD);
    const wa = draftId(await createDraft(0x50));
    const only = { countries: [{ code: "IL", dialCode: "972", available: true }], defaultCountry: "IL" };
    assert.deepEqual(await C.loadNumberCountries(WORLD), only, "switch off: Israel alone");
    for (const [zone, missing] of [["Europe/Paris", true], ["Europe/Madrid", true], ["Asia/Jerusalem", false], ["UTC", false], ["nowhere", false]] as const) {
      await db.execute(sql`UPDATE users SET time_zone = ${zone} WHERE id = ${WORLD}`);
      assert.deepEqual(await C.loadNumberCountries(WORLD), missing ? { ...only, ownCountryMissing: true } : only, `switch off, ${zone}`);
    }
    const CLOSED = { status: 400, body: { error: "country_unavailable" } };
    assert.deepEqual(await proposeNum("US", { connectorId: wa }), CLOSED, "switch off: US closed");
    const good = offerTok.issueOffer({ userId: WORLD, connectorId: wa, e164s: [US(1)], terms: { country: "US", type: "local" } })!;
    const before = purchases();
    assert.deepEqual(await claim({ e164: US(1), country: "US", idempotencyKey: key(0xe0), connectorId: wa, offerToken: good }), CLOSED, "switch off: a valid offer buys nothing either");
    assert.equal(purchases(), before);

    C.numberCountryDeps.worldOpen = () => true;
    await db.execute(sql`UPDATE users SET time_zone = 'America/New_York' WHERE id = ${WORLD}`);
    assert.deepEqual(await C.loadNumberCountries(WORLD), {
      countries: [
        { code: "BB", dialCode: "1", available: false, reason: "price" },
        { code: "CA", dialCode: "1", available: true },
        { code: "DE", dialCode: "49", available: false, reason: "unavailable" },
        { code: "FR", dialCode: "33", available: false, reason: "documents" },
        { code: "IL", dialCode: "972", available: true },
        { code: "US", dialCode: "1", available: true },
      ],
      defaultCountry: "US",
    });
    await db.execute(sql`UPDATE users SET time_zone = 'Europe/Paris' WHERE id = ${WORLD}`);
    const paris = await C.loadNumberCountries(WORLD);
    assert.deepEqual([paris.defaultCountry, paris.ownCountryMissing], ["IL", true], "a closed country is never the default, and it is said");
    await db.execute(sql`UPDATE users SET site = 'reception' WHERE id = ${WORLD}`);
    assert.deepEqual(await C.loadNumberCountries(WORLD), only, "a reception account: Israel alone");
    assert.deepEqual(await proposeNum("US", { connectorId: wa }), CLOSED);
    await db.execute(sql`UPDATE users SET site = 'vox' WHERE id = ${WORLD}`);

    assert.deepEqual(await proposeNum("FR", { connectorId: wa }), CLOSED, "FR asks for documents");
    const us = await proposeNum("US", { connectorId: wa });
    assert.deepEqual((us.body.numbers as Json[]).map((x) => x.e164), [US(1), US(2), US(3)], "never the Puerto Rico number, though it is +1 too");
    const token = us.body.offerToken as string;
    const readable = JSON.stringify(us.body) + Buffer.from(token.split(".")[0], "base64url").toString("utf8");
    assert.ok(!/1\.15|usd|price/i.test(readable), "our price is neither in the answer nor in the decoded offer");
    const take = (k: number, e164 = US(1), country = "US", offerToken = token) => claim({ e164, country, idempotencyKey: key(k), connectorId: wa, offerToken });
    const bought = purchases();
    assert.deepEqual(await take(0xe1, US(1), "CA"), INVALID, "the US offer does not buy as Canada");

    // Asked again at purchase: each change refuses, and buys nothing.
    fake.countries.US.rules = 1;
    assert.deepEqual(await take(0xe2), CLOSED, "documents asked since");
    fake.countries.US.rules = 0;
    fake.countries.US.prices.local = 2;
    assert.deepEqual(await take(0xe3), { status: 400, body: { error: "offer_expired" } }, "dearer than our list");
    fake.countries.US.prices.local = 7;
    assert.deepEqual(await take(0xe4), CLOSED, "over the ceiling");
    fake.countries.US.prices.local = 1.15;
    fake.countries.US.numbers[1].needsAddress = true;
    assert.deepEqual(await take(0xe5), { status: 409, body: { error: "number_taken" } }, "this number now needs an address");
    fake.countries.US.numbers[1].needsAddress = false;
    fake.countries.US.unreadable = true;
    assert.deepEqual(await take(0xe6), { status: 502, body: { error: "purchase_failed" } }, "not readable → nothing bought");
    fake.countries.US.unreadable = false;
    assert.equal(purchases(), bought, "nothing bought by any of them");

    // The supplier refuses the purchase itself: one alert, a clear refusal.
    fake.fail.purchase = true;
    assert.deepEqual(await take(0xe7), { status: 502, body: { error: "purchase_failed" } });
    fake.fail.purchase = false;
    assert.ok(alerts.some((x) => x.key === "number_purchase_refused:US"), "an alert to us");

    const got = await take(0xe8);
    assert.equal(got.status, 201, JSON.stringify(got.body));
    const [{ metadata: took }] = (await db.execute(sql`SELECT metadata FROM events WHERE event = 'connector_number_claimed' AND user_id = ${WORLD} ORDER BY created_at DESC LIMIT 1`)) as unknown as Array<{ metadata: { recheckMs?: unknown } }>;
    assert.ok(Number.isInteger(took.recheckMs), "the time of the second check, for the admin");
    const [row] = (await db.execute(sql`SELECT country_code FROM phone_numbers WHERE phone_number = ${US(1)}`)) as unknown as Array<{ country_code: string }>;
    assert.equal(row.country_code, "US");
    const told = alerts[alerts.length - 1];
    assert.ok(told.body.includes("Country: US") && told.body.includes("Price: $1.15 a month"), told.body);
    fake.countries.US.rules = 1;
    assert.equal((await take(0xe8)).status, 201, "the same key again: the same answer, whatever the country became");
    fake.countries.US.rules = 0;

    // Stale or failed: the list is kept for a day, then Israel alone.
    const all = fake.countries;
    clock += 21 * 3600_000;
    fake.countries = undefined;
    assert.equal(await C.refreshNumberCountries(), "failed");
    assert.equal((await C.loadNumberCountries(WORLD)).countries.length, 6, "a failed read keeps the list until it expires");
    fake.countries = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, { ...v, unreadable: true }]));
    assert.equal(await C.refreshNumberCountries(), "failed", "too many countries unread = a failed read");
    clock += 4 * 3600_000;
    assert.deepEqual(await C.loadNumberCountries(WORLD), only, "older than a day → Israel alone");
    assert.equal((await shown()).inUse, false, "the admin still sees it, marked as too old");
    assert.deepEqual(await proposeNum("US", { connectorId: wa }), CLOSED);
    fake.countries = all;
    assert.equal(await C.refreshNumberCountries(), "read");
    await db.update(appSettings).set({ value: "not json" }).where(sql`${appSettings.key} = ${C.NUMBER_COUNTRIES_KEY}`);
    assert.deepEqual(await C.loadNumberCountries(WORLD), only, "an unreadable row → Israel alone");
    assert.equal(await C.numberCountriesForAdmin(), null);
    setEnv("CONNECTOR_NUMBERS", "dry");
    assert.equal(await C.refreshNumberCountries(), "dry", "dry: the supplier is not asked");
    setEnv("CONNECTOR_NUMBERS", "on");
    Object.assign(C.numberCountryDeps, saved);
    console.log("ok: 12. outside Israel: read once a day (one line), asked again at purchase, country bound to the offer, Israel alone when not read");
  }

  assert.deepEqual(network, [], "no network at all");
  console.log("connector-numbers-db: ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
