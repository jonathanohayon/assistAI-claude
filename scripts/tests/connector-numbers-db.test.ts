// Connector numbers B5 against a THROWAWAY Postgres, through the real route
// handlers, with a FAKE Twilio and a FAKE LiveKit (module hooks: never a real
// request; the real provider module runs on top of the fakes):
//   1. switch unset → propose / claim 404 connector_numbers_off, nothing
//      written, the fakes never even loaded; CONNECTOR_NUMBERS=dry with
//      CONNECTORS_WRITE unset → 404 connectors_write_off;
//   2. dry: deterministic +1555 mock numbers, the same DB rows (sid ""),
//      claim → B4 create → delete releases (dry), ZERO real calls: the fake
//      Twilio / LiveKit modules are never loaded;
//   3. propose never buys; FR → 400 country_unavailable; IL ok; exclude;
//   4. admin mode: a tenant 404, an admin the real path;
//   5. on: claim → 201, ONE purchase + ONE trunk add; the same key again →
//      the same result, no second purchase; a trial 2nd → 409 trial_limit;
//      two concurrent claims (different keys) → one wins; the same key twice
//      at once → one purchase; paid: the first included, a 2nd 409
//      orders_closed; trial_paused → 409 account_inactive;
//   6. failures after the purchase → released (+ the trunk entry removed),
//      no phone_numbers row, the claim failed, 502; a failed purchase
//      releases nothing;
//   7b. (B7) the card's deleteReleasesNumber: true for a B5-claimed number,
//      false for a reception onboarding number and a numberless connector;
//      the DELETE's numberKept = !deleteReleasesNumber for the same connector;
//   7. DELETE: a B5-claimed number released (Twilio release once, LiveKit
//      removal once), numberKept false, its row gone; a non-claimed number
//      kept (numberKept true, no call); a failed release → 200, numberKept
//      false, numberRelease "pending", ONE admin alert naming the claim id
//      only, the number can't be attached (409 number_releasing), the
//      cleanup retries it → released;
//   8. sites: a claimed number attached by its claimer on the same site →
//      201; the claim's site ≠ the account's → 409 number_wrong_site; another
//      user → 404 number_not_found;
//   9. the cleanup: an unattached claim past 24 h → released; an attached
//      one kept; a pending claim past 1 h with no row → failed + alert.
// Provoked DB states (declared): users.subscription_status flipped to
// 'canceled' so a FIRST connector becomes deletable (B4's rule); one claim's
// site flipped to 'reception' (the cross-site case); claims' created_at moved
// back (the cleanup delays); one pending claim inserted directly (a crash).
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
const ROLL = id(0x58); // trialing: rollbacks
const SITE = id(0x59); // active vox: cross-site
const OTHER = id(0x5a); // active vox: another user's claim
const PAUSED = id(0x5b); // trial_paused
const CLEAN = id(0x5c); // active: cleanup
const CLEAN2 = id(0x5d); // active: cleanup, attached (kept)

type Json = Record<string, unknown> & { error?: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const propose = await import("../../app/api/dashboard/connectors/numbers/propose/route");
  const claimRoute = await import("../../app/api/dashboard/connectors/numbers/claim/route");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const item = await import("../../app/api/dashboard/connectors/[id]/route");
  const cron = await import("../../app/api/cron/connector-numbers/route");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
  const { voxCheckDeps } = await import("../../lib/connectors/tamaravox-numbers");

  const alerts: Array<{ key: string; subject: string; body: string }> = [];
  numberClaimDeps.alert = async (a) => {
    alerts.push({ key: a.key, subject: a.subject, body: a.body });
    return true;
  };
  voxCheckDeps.alert = async () => true;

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
  const proposeNum = async (country: string | undefined, extra: { exclude?: string; asUserId?: string } = {}) =>
    res(await propose.GET(new NextRequest(`http://localhost/api/dashboard/connectors/numbers/propose${qs({ country, ...extra })}`)));
  const claim = async (body: unknown, asUserId?: string) =>
    res(
      await claimRoute.POST(
        new NextRequest(`http://localhost/api/dashboard/connectors/numbers/claim${qs({ asUserId })}`, {
          method: "POST",
          body: JSON.stringify(body),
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
    [ROLL, "user", "trialing", "vox"],
    [SITE, "user", "active", "vox"],
    [OTHER, "user", "active", "vox"],
    [PAUSED, "user", "trial_paused", "vox"],
    [CLEAN, "user", "active", "vox"],
    [CLEAN2, "user", "active", "vox"],
  ] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@connector-numbers.example.test`}, 'x', ${role}, 'premium', ${status}, 'monthly', ${paidUntil}, true, 'fr', ${site})`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
  }
  // PAID3: a reception (onboarding-style) number, NOT claimed through B5.
  const RECEPTION_NUM = id(0x700);
  await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, twilio_sid, country_code) VALUES (${RECEPTION_NUM}, ${PAID3}, '+15550000700', 'Numéro principal', 'PNmockreception', 'IL')`);

  // ── 1. Switch unset → 404, nothing written, the fakes never loaded ────
  setEnv("CONNECTOR_NUMBERS", null);
  setEnv("CONNECTORS_WRITE", "on");
  const before = await snapshot();
  for (const who of [ADMIN, TV]) {
    as(who);
    for (const r of [await proposeNum("IL"), await proposeNum("FR"), await claim({ e164: IL(1), country: "IL", idempotencyKey: key(1) })]) {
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

  // ── 2. Dry: mock numbers, same rows, zero real calls ──────────────────
  setEnv("CONNECTOR_NUMBERS", "dry");
  setEnv("CONNECTORS_WRITE", "on");
  as(TV);
  const p1 = await proposeNum("IL");
  assert.deepEqual(p1, { status: 200, body: { number: { e164: "+15559720001", label: "Mock" } } }, "dry: the first deterministic mock number");
  const p2 = await proposeNum("IL", { exclude: "+15559720001" });
  assert.deepEqual(p2.body, { number: { e164: "+15559720002", label: "Mock" } }, "« En voir un autre » = ?exclude");
  assert.deepEqual(await proposeNum("FR"), { status: 400, body: { error: "country_unavailable" } }, "FR → 400 country_unavailable");
  assert.deepEqual(await proposeNum(undefined), { status: 400, body: { error: "country_unavailable" } });
  assert.equal(await n(sql`SELECT count(*) AS n FROM connector_number_claims`), 0, "propose never claims");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE user_id = ${TV}`), 0, "propose never buys");
  assert.deepEqual(
    await claim({ e164: IL(1), country: "IL", idempotencyKey: key(0x10) }),
    { status: 400, body: { error: "invalid_body", fields: ["e164"] } },
    "dry: a real-looking number is not a dry mock",
  );
  const dc = await claim({ e164: "+15559720001", country: "IL", idempotencyKey: key(0x11) });
  assert.equal(dc.status, 201, "dry claim → 201");
  const [dryRow] = await numbersOf(TV);
  assert.deepEqual(dc.body, { phoneNumberId: dryRow.id, e164: "+15559720001" });
  assert.deepEqual([dryRow.phone_number, dryRow.twilio_sid, dryRow.country_code, dryRow.label], ["+15559720001", "", "IL", "Agent"], "dry: the same phone_numbers row, no Twilio SID");
  const [dryClaim] = await claimsOf(TV);
  assert.deepEqual([dryClaim.status, dryClaim.provider, dryClaim.site, dryClaim.phone_number_id], ["active", "dry", "vox", dryRow.id], "the claim: active, dry, the claimer's site");
  assert.deepEqual((await proposeNum("IL")).body, { number: { e164: "+15559720002", label: "Mock" } }, "a taken mock number is never proposed again");
  const dCreate = await createConnector(dryRow.id, 1);
  assert.equal(dCreate.status, 201, "B4 creates the connector on the claimed number (same user, same site)");
  const dConn = (dCreate.body.connector as Json).id as string;
  await db.execute(sql`UPDATE users SET subscription_status = 'canceled' WHERE id = ${TV}`); // provoked: the first connector becomes deletable
  const dDel = await del(dConn);
  assert.deepEqual([dDel.status, dDel.body.numberKept, dDel.body.numberRelease], [200, false, "released"], "dry: the claimed number released on delete");
  assert.equal((await numbersOf(TV)).length, 0, "its phone_numbers row is gone");
  assert.equal((await claimsOf(TV))[0].status, "released");
  assert.deepEqual([fake.loaded, fake.calls, network], [[], [], []], "dry: the fake Twilio / LiveKit modules were NEVER loaded, no call, no network");
  console.log("ok: dry (mock +1555 numbers, same rows, release on delete, zero real calls, no client loaded)");

  // ── 3/4. Admin mode, then on ───────────────────────────────────────────
  fake.available = ["+15550009999", IL(1), IL(2), IL(3), IL(4), IL(5), IL(6), IL(7), IL(8), IL(9), IL(10), IL(11), IL(12), IL(13), IL(14), IL(15), IL(16), IL(17), IL(18), IL(19), IL(20)];
  setEnv("CONNECTOR_NUMBERS", "admin");
  as(T2);
  assert.deepEqual(await proposeNum("IL"), { status: 404, body: { error: "connector_numbers_off" } }, "admin mode: a tenant is refused");
  assert.deepEqual(fake.loaded, [], "admin mode, tenant: nothing loaded");
  as(ADMIN);
  const ap = await proposeNum("IL", { asUserId: T2 });
  assert.deepEqual(ap, { status: 200, body: { number: { e164: IL(1), label: "Mock City" } } }, "admin mode: an admin gets the real path (non-IL numbers filtered)");
  assert.deepEqual(fake.calls, ["search IL 20"], "propose: a search, never a purchase");
  fake.calls.length = 0;

  setEnv("CONNECTOR_NUMBERS", "on");
  as(T2);
  assert.deepEqual((await proposeNum("IL", { exclude: `${IL(1)},${IL(2)}` })).body, { number: { e164: IL(3), label: "Mock City" } }, "exclude several");
  assert.equal(purchases(), 0, "propose never buys");
  const c1 = await claim({ e164: IL(1), country: "IL", idempotencyKey: key(0x21) });
  assert.equal(c1.status, 201, "on: claim → 201");
  const [t2Num] = await numbersOf(T2);
  assert.deepEqual(c1.body, { phoneNumberId: t2Num.id, e164: IL(1) });
  assert.deepEqual([t2Num.twilio_sid.startsWith("PNfake"), t2Num.country_code], [true, "IL"]);
  assert.deepEqual(fake.calls.filter((c) => !c.startsWith("search")), [`purchase ${IL(1)}`, `trunk+ ${IL(1)}`], "ONE purchase (no explicit trunkSid), ONE LiveKit add");
  const c1again = await claim({ e164: IL(1), country: "IL", idempotencyKey: key(0x21) });
  assert.deepEqual(c1again, c1, "the same key → the same result");
  const c1other = await claim({ e164: IL(5), country: "IL", idempotencyKey: key(0x21).toUpperCase() });
  assert.deepEqual(c1other, c1, "the same key (any case, any body) → the same result, never a second purchase");
  assert.equal(purchases(), 1, "idempotent: still one purchase");
  const c2 = await claim({ e164: IL(2), country: "IL", idempotencyKey: key(0x22) });
  assert.deepEqual([c2.status, c2.body], [409, { error: "trial_limit" }], "a trial 2nd number → 409 trial_limit");
  assert.deepEqual(await claim({ e164: "+33612345678", country: "FR", idempotencyKey: key(0x23) }), { status: 400, body: { error: "country_unavailable" } }, "claim FR → 400 country_unavailable");
  assert.deepEqual(await claim({ e164: "+15550009999", country: "IL", idempotencyKey: key(0x24) }), { status: 400, body: { error: "invalid_body", fields: ["e164"] } }, "a number outside the country's prefix");
  assert.equal(purchases(), 1);
  console.log("ok: admin mode + on (propose never buys; claim 201; idempotent; trial 2nd refused; FR refused)");

  // Two concurrent claims, different keys → one wins.
  as(TC);
  const [ca, cb] = await Promise.all([
    claim({ e164: IL(3), country: "IL", idempotencyKey: key(0x31) }),
    claim({ e164: IL(4), country: "IL", idempotencyKey: key(0x32) }),
  ]);
  assert.deepEqual([ca.status, cb.status].sort(), [201, 409], "two concurrent claims: one wins");
  assert.equal([ca, cb].find((r) => r.status === 409)!.body.error, "trial_limit");
  assert.equal((await numbersOf(TC)).length, 1, "one number bought");
  assert.equal(purchases(), 2);
  // The same key twice at once → one purchase.
  as(TK);
  const same = await Promise.all([1, 2].map(() => claim({ e164: IL(6), country: "IL", idempotencyKey: key(0x41) })));
  assert.equal(purchases(), 3, "the same key concurrently: ONE purchase");
  assert.ok(same.some((r) => r.status === 201), "one of them 201");
  for (const r of same) assert.ok(r.status === 201 || (r.status === 409 && r.body.error === "claim_in_progress"), `the other: the same 201 or 409 claim_in_progress (${r.status})`);
  const settled = await claim({ e164: IL(6), country: "IL", idempotencyKey: key(0x41) });
  assert.deepEqual(settled, same.find((r) => r.status === 201), "a retry after → the same result");
  console.log("ok: concurrency (different keys: one wins; same key: one purchase)");

  // Paid: the first included, a 2nd refused (B6).
  as(PAID);
  const pc = await claim({ e164: IL(7), country: "IL", idempotencyKey: key(0x51) });
  assert.equal(pc.status, 201, "paid: the first number is included");
  assert.deepEqual(await claim({ e164: IL(8), country: "IL", idempotencyKey: key(0x52) }), { status: 409, body: { error: "orders_closed" } }, "paid 2nd, PRODUCT_ORDERS off → orders_closed");
  setEnv("PRODUCT_ORDERS", "on");
  assert.deepEqual(await claim({ e164: IL(8), country: "IL", idempotencyKey: key(0x53) }), { status: 409, body: { error: "extra_number_unavailable" } }, "paid 2nd, orders open → extra_number_unavailable (B6)");
  setEnv("PRODUCT_ORDERS", null);
  as(PAUSED);
  assert.deepEqual(await claim({ e164: IL(8), country: "IL", idempotencyKey: key(0x54) }), { status: 409, body: { error: "account_inactive" } }, "trial_paused → account_inactive");
  assert.equal(purchases(), 4);
  console.log("ok: limits (paid: first included, 2nd refused; paused refused)");

  // ── 6. Failures after the purchase → released, no row ─────────────────
  as(ROLL);
  fake.calls.length = 0;
  fake.fail.addToTrunk = true;
  const r1 = await claim({ e164: IL(9), country: "IL", idempotencyKey: key(0x61) });
  fake.fail.addToTrunk = false;
  assert.deepEqual([r1.status, r1.body], [502, { error: "purchase_failed" }], "trunk failure → 502 purchase_failed");
  assert.deepEqual(fake.calls, [`purchase ${IL(9)}`, `trunk+ ${IL(9)}`, "release PNfake0005"], "released (not trunked: no trunk removal)");
  assert.equal((await numbersOf(ROLL)).length, 0, "no phone_numbers row");
  assert.equal((await claimsOf(ROLL))[0].status, "failed");
  assert.deepEqual(await claim({ e164: IL(9), country: "IL", idempotencyKey: key(0x61) }), r1, "the failed key replayed → the same 502, no purchase");
  assert.equal(fake.calls.length, 3);
  // A DB failure after the trunk: the purchase answers a number already on another account (UNIQUE).
  fake.calls.length = 0;
  fake.purchaseAnswers = IL(1);
  const r2 = await claim({ e164: IL(10), country: "IL", idempotencyKey: key(0x62) });
  fake.purchaseAnswers = undefined;
  assert.deepEqual([r2.status, r2.body.error], [502, "purchase_failed"]);
  assert.deepEqual(fake.calls, [`purchase ${IL(10)}`, `trunk+ ${IL(1)}`, `trunk- ${IL(1)}`, "release PNfake0006"], "DB failure → trunk entry removed, number released");
  assert.equal((await numbersOf(ROLL)).length, 0, "no row");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE phone_number = ${IL(1)}`), 1, "the other account's row untouched");
  // A failed purchase releases nothing.
  fake.calls.length = 0;
  fake.fail.purchase = true;
  const r3 = await claim({ e164: IL(11), country: "IL", idempotencyKey: key(0x63) });
  fake.fail.purchase = false;
  assert.deepEqual([r3.status, fake.calls], [502, [`purchase ${IL(11)}`]], "a failed purchase: nothing to release");
  // Release failing during a rollback → one alert naming the claim id only.
  fake.calls.length = 0;
  fake.fail.addToTrunk = true;
  fake.fail.release = true;
  const r4 = await claim({ e164: IL(12), country: "IL", idempotencyKey: key(0x64) });
  fake.fail.addToTrunk = false;
  fake.fail.release = false;
  assert.equal(r4.status, 502);
  const rollClaims = await claimsOf(ROLL);
  assert.deepEqual(rollClaims.map((c) => c.status), ["failed", "failed", "failed", "failed"], "every failed claim recorded failed; none uses a slot");
  const rollAlert = alerts.find((a) => a.key === `connector_number_release_failed:${rollClaims[3].id}`);
  assert.ok(rollAlert && rollAlert.body.includes(rollClaims[3].id) && !rollAlert.body.includes(IL(12)) && !rollAlert.body.includes(ROLL), "the alert names the claim id only");
  // After failures the trial slot is still free.
  const r5 = await claim({ e164: IL(13), country: "IL", idempotencyKey: key(0x65) });
  assert.equal(r5.status, 201, "failed claims never use a slot");
  console.log("ok: rollback (released + no row, failed claim, replay identical, alert = claim id only)");

  // ── 7. DELETE releases a B5-claimed number ─────────────────────────────
  as(PAID);
  const paidNum = pc.body.phoneNumberId as string;
  const pCreate = await createConnector(paidNum, 7);
  assert.equal(pCreate.status, 201);
  await db.execute(sql`UPDATE users SET subscription_status = 'canceled' WHERE id = ${PAID}`); // provoked: first connector deletable
  fake.calls.length = 0;
  const [paidClaim] = await claimsOf(PAID);
  const pFlag = await releasesFlag((pCreate.body.connector as Json).id as string);
  assert.equal(pFlag, true, "B7: a B5-claimed number → deleteReleasesNumber true (list GET)");
  assert.equal((pCreate.body.connector as Json).deleteReleasesNumber, true, "B7: …and in the write response's card");
  const pDel = await del((pCreate.body.connector as Json).id as string);
  assert.deepEqual([pDel.status, pDel.body.numberKept, pDel.body.numberRelease], [200, false, "released"], "B5 number: numberKept false");
  assert.equal(pDel.body.numberKept, !pFlag, "B7: the DELETE's numberKept = !deleteReleasesNumber");
  assert.deepEqual(fake.calls, [`release ${paidClaim.twilio_sid}`, `trunk- ${IL(7)}`], "Twilio release ONCE, LiveKit removal ONCE");
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE id = ${paidNum}`), 0, "its phone_numbers row deleted");
  const [paidAfter] = await claimsOf(PAID);
  assert.deepEqual([paidAfter.status, paidAfter.released_at !== null], ["released", true]);
  assert.deepEqual(await claim({ e164: IL(7), country: "IL", idempotencyKey: key(0x51) }), { status: 409, body: { error: "claim_released" } }, "a released claim's key → claim_released");

  // A non-claimed number is kept.
  as(PAID3);
  const kCreate = await createConnector(RECEPTION_NUM, 70);
  assert.equal(kCreate.status, 201);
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
  const f = await claim({ e164: IL(14), country: "IL", idempotencyKey: key(0x71) });
  assert.equal(f.status, 201);
  const fNum = f.body.phoneNumberId as string;
  const fCreate = await createConnector(fNum, 14);
  assert.equal(fCreate.status, 201);
  await db.execute(sql`UPDATE users SET subscription_status = 'canceled' WHERE id = ${PAID2}`); // provoked
  fake.calls.length = 0;
  fake.fail.release = true;
  const alertsBefore = alerts.length;
  const fFlag = await releasesFlag((fCreate.body.connector as Json).id as string);
  const fDel = await del((fCreate.body.connector as Json).id as string);
  assert.deepEqual([fDel.status, fDel.body.numberKept, fDel.body.numberRelease], [200, false, "pending"], "a failed release never fails the DELETE");
  assert.deepEqual([fFlag, fDel.body.numberKept], [true, false], "B7: numberKept = !deleteReleasesNumber (release pending)");
  const [fClaim] = await claimsOf(PAID2);
  assert.equal(fClaim.status, "releasing", "left releasing for the retry");
  assert.equal(alerts.length, alertsBefore + 1, "ONE admin alert");
  const fa = alerts[alerts.length - 1];
  assert.equal(fa.key, `connector_number_release_failed:${fClaim.id}`);
  assert.ok(fa.body.includes(fClaim.id) && !fa.body.includes(IL(14)) && !fa.body.includes(PAID2) && !fa.body.includes("PNfake"), "the alert names the claim id only");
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
  // connector on an existing number claims ONE more (PRODUCT_ORDERS=admin),
  // attaches it as its 2nd connector, deletes it → released.
  setEnv("CONNECTOR_NUMBERS", "admin");
  setEnv("PRODUCT_ORDERS", "admin");
  as(ADMIN);
  const ADMIN_NUM = id(0x7ad);
  await db.execute(sql`INSERT INTO phone_numbers (id, user_id, phone_number, label, twilio_sid, country_code) VALUES (${ADMIN_NUM}, ${ADMIN}, '+15550000701', '', 'PNmockadmin', 'IL')`);
  assert.equal((await createConnector(ADMIN_NUM, 80)).status, 201, "the admin's first connector, on its existing number");
  fake.calls.length = 0;
  const ac = await claim({ e164: IL(19), country: "IL", idempotencyKey: key(0xa1) });
  assert.equal(ac.status, 201, "admin account: a number past the first (orders admin)");
  const aCreate = await createConnector(ac.body.phoneNumberId as string, 81);
  assert.equal(aCreate.status, 201);
  const aDel = await del((aCreate.body.connector as Json).id as string);
  assert.deepEqual([aDel.status, aDel.body.numberKept, aDel.body.numberRelease], [200, false, "released"], "the 2nd connector deleted → its number released");
  const [aClaim] = await claimsOf(ADMIN);
  assert.deepEqual(fake.calls, [`purchase ${IL(19)}`, `trunk+ ${IL(19)}`, `release ${aClaim.twilio_sid}`, `trunk- ${IL(19)}`], "buy → trunk → release → trunk removal, once each");
  setEnv("PRODUCT_ORDERS", null);
  setEnv("CONNECTOR_NUMBERS", "on");
  console.log("ok: the VP test path (admin: existing first connector, claim, attach, delete → released)");

  // ── 8. Sites ───────────────────────────────────────────────────────────
  as(SITE);
  const s1 = await claim({ e164: IL(15), country: "IL", idempotencyKey: key(0x81) });
  assert.equal(s1.status, 201);
  const sNum = s1.body.phoneNumberId as string;
  assert.equal((await claimsOf(SITE))[0].site, "vox", "the claim records the claimer's site");
  await db.execute(sql`UPDATE connector_number_claims SET site = 'reception' WHERE user_id = ${SITE}`); // provoked: cross-site
  assert.deepEqual(await createConnector(sNum, 16), { status: 409, body: { error: "number_wrong_site" } }, "a claim of another site → 409 number_wrong_site");
  await db.execute(sql`UPDATE connector_number_claims SET site = 'vox' WHERE user_id = ${SITE}`);
  as(OTHER);
  assert.deepEqual(await createConnector(sNum, 17), { status: 404, body: { error: "number_not_found" } }, "another user's claimed number → 404 number_not_found");
  as(SITE);
  assert.equal((await createConnector(sNum, 18)).status, 201, "same user, same site → 201");
  console.log("ok: sites (cross-site 409 number_wrong_site; another user 404; same site 201)");

  // ── 9. The cleanup ─────────────────────────────────────────────────────
  as(CLEAN);
  const u1 = await claim({ e164: IL(16), country: "IL", idempotencyKey: key(0x91) });
  as(CLEAN2);
  const u2 = await claim({ e164: IL(17), country: "IL", idempotencyKey: key(0x92) });
  assert.equal((await createConnector(u2.body.phoneNumberId as string, 17)).status, 201);
  await db.execute(sql`UPDATE connector_number_claims SET created_at = now() - interval '25 hours' WHERE user_id IN (${CLEAN}, ${CLEAN2})`); // provoked: past 24 h
  const stuckId = id(0x9ff);
  await db.execute(sql`INSERT INTO connector_number_claims (id, user_id, site, idempotency_key, e164, country_code, provider, status, created_at)
    VALUES (${stuckId}, ${CLEAN}, 'vox', ${key(0x93)}, ${IL(18)}, 'IL', 'twilio', 'pending', now() - interval '2 hours')`); // provoked: a crashed claim
  fake.calls.length = 0;
  const cleaned = await runCron();
  assert.equal(cleaned.status, 200);
  assert.equal(cleaned.body.released, 1);
  assert.equal(cleaned.body.failedPending, 1);
  const cleanClaims = await claimsOf(CLEAN);
  assert.deepEqual(Object.fromEntries(cleanClaims.map((c) => [c.e164, c.status])), { [IL(16)]: "released", [IL(18)]: "failed" });
  assert.equal(await n(sql`SELECT count(*) AS n FROM phone_numbers WHERE id = ${u1.body.phoneNumberId as string}`), 0, "the unattached number released");
  assert.deepEqual(fake.calls.sort(), [`release ${(await claimsOf(CLEAN)).find((c) => c.e164 === IL(16))!.twilio_sid}`, `trunk- ${IL(16)}`].sort());
  assert.equal((await claimsOf(CLEAN2))[0].status, "active", "an attached claim is kept");
  assert.ok(alerts.some((a) => a.key === `connector_number_release_failed:${stuckId}`), "a crashed claim → an alert (claim id)");
  assert.equal((await runCron()).body.released, 0, "a re-run does nothing more");
  assert.equal((await res(await cron.GET(new NextRequest("http://localhost/api/cron/connector-numbers")))).status, 401, "the cron needs the internal secret");
  console.log("ok: cleanup (unattached past 24 h released; attached kept; crashed pending → failed + alert)");

  assert.deepEqual(network, [], "no network at all");
  console.log("connector-numbers-db: ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
