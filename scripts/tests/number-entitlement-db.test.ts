// The NUMBER ENTITLEMENT gate on connector-number purchases (VP 04/12,
// lib/connectors/number-entitlement.ts) and the release of a dead trial's
// number (lib/connectors/number-claims.ts releaseAccountClaims), against a
// THROWAWAY Postgres, through the real routes, CONNECTOR_NUMBERS=on over the
// FAKE Twilio / LiveKit modules (scripts/tests/fixtures/connector-numbers:
// they record calls, never a request):
//   1. a running trial that never bought → 201, one purchase;
//   2. the same trial after delete + recreate → 409
//      number_entitlement_trial_used, NO purchase (the released claim counts);
//   3. two parallel claims of one trial (two connectors, the catalogue's trial
//      limit raised to 2) → exactly one 201, one 409 trial_used, ONE purchase
//      (the account lock; the first claim is held open after its count);
//   4. not trialing, no plan: canceled → 409 account_inactive (today's
//      refusal, unchanged); active on a reception plan with the connect
//      add-on → 409 number_entitlement_none; a trialing account past its end
//      date → 409 account_inactive;
//   5. a paid CONNECT plan (provoked: no real account can hold it today) →
//      201; while its number is still held (a release pending) a new
//      connector's claim → 409 number_entitlement_plan_full;
//   6. an admin with a purchase already in its history → 201 (as today);
//   7. the daily cap hit → 409 daily_purchase_cap + ONE cap-hit alert for two
//      refusals (hourly key, the real alertAdmins ledger dedups);
//   8. a trial ending unpaid (the trial-cleanup cron pauses it) → its number
//      released at the provider (fake Twilio "release <sid>") + removed from
//      the LiveKit trunk ("trunk- <e164>") + the claim "released" + the
//      phone_numbers row gone + the connector kept, numberless;
//   9. the same with the provider release failing → the claim stays
//      "releasing" + one admin alert naming the claim; the next
//      connector-numbers cron run releases it.
// Provoked DB states (declared): users.subscription_status flipped to
// 'canceled' (to delete a trial's first connector) and back; users.products
// set to a connect BASE for PAID (a state no route can write today);
// users.trial_ends_at moved into the past for ENDED / DEAD / DEADF; the
// catalogue's connectorLimits set to { trial: 2, paid: 5 } for RACE (and
// reset); one 'released' claim row inserted directly for ADMIN (its history).
// Plain `npm test` skips it. Run it with:  bash scripts/number-entitlement-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.
// Mock data only (example.com / example.test, +97225550…).

import assert from "node:assert/strict";
import dns from "node:dns";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.NUMBER_ENTITLEMENT_DB_TEST_URL;
if (!url) {
  console.log("skip: number entitlement DB part (no NUMBER_ENTITLEMENT_DB_TEST_URL — see scripts/number-entitlement-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|PRODUCT_ORDERS|^CONNECTORS_WRITE$|^CONNECTOR_NUMBERS$|SECRETS_KEY|TAMARAVOX|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorNumbersHooks?: boolean }).__connectorNumbersHooks) throw new Error("module hooks missing: run through scripts/number-entitlement-db.sh");
process.env.DATABASE_URL = url;
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mocktest";
process.env.CLIENT_AGENT = "all";
process.env.CONNECTORS_WRITE = "on";
process.env.CONNECTOR_NUMBERS = "on";
process.env.CONNECTOR_NUMBER_DAILY_CAP = "1000";
process.env.INTERNAL_SECRET = "mock-internal-secret";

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
const IL = (n: number) => `+97225550${String(n).padStart(3, "0")}`;

const TRIAL = id(0x71); // 1–2: buys, delete + recreate
const RACE = id(0x72); // 3: two connectors, two claims at once
const CANCELED = id(0x73); // 4
const RECEPTION = id(0x74); // 4: active on a reception plan + connect add-on
const ENDED = id(0x75); // 4: trialing past its end date
const PAID = id(0x76); // 5: a paid connect plan (provoked)
const ADMIN = id(0x77); // 6
const CAPA = id(0x78); // 7
const CAPB = id(0x79); // 7
const DEAD = id(0x7a); // 8: a trial ending unpaid
const DEADF = id(0x7b); // 9: the same, the release failing

type Json = Record<string, unknown> & { error?: string };
type Sent = { key: string; subject: string; body: string; severity?: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const claimRoute = await import("../../app/api/dashboard/connectors/numbers/claim/route");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const item = await import("../../app/api/dashboard/connectors/[id]/route");
  const numbersCron = await import("../../app/api/cron/connector-numbers/route");
  const trialCron = await import("../../app/api/cron/trial-cleanup/route");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
  const { claimNumber } = await import("../../lib/connectors/numbers");
  const { setCapAfterCountForTests } = await import("../../lib/connectors/number-cap");
  const { setProductCatalogue } = await import("../../lib/products");
  const { defaultProductCatalogue } = await import("../../lib/product-catalogue");
  const { trialCleanupDeps } = await import("../../lib/trial-cleanup-deps");

  trialCleanupDeps.sendWarning = async () => ({ ok: true, id: "mock" });
  trialCleanupDeps.sendPaused = async () => ({ ok: true, id: "mock" });
  trialCleanupDeps.releaseNumbers = async () => {
    throw new Error("test: phase 3 is never due in this suite");
  };

  // Every alert raised (attempted) + what the REAL alertAdmins delivers (its ledger dedups; daytime clock).
  const attempted: Sent[] = [];
  const delivered: Sent[] = [];
  const DAYTIME = Date.parse("2026-12-03T10:00:00Z");
  numberClaimDeps.alert = async (a) => {
    attempted.push({ key: a.key, subject: a.subject, body: a.body, severity: a.severity });
    return alertAdmins(a, {
      emailRecipients: async () => ["ops@example.test"],
      whatsappRecipients: async () => [],
      sendEmail: async (_to, msg) => (delivered.push({ key: a.key, subject: msg.subject, body: msg.body }), { ok: true }),
      sendWhatsApp: async () => true,
      now: () => DAYTIME,
    });
  };

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const as = (uid: string) => {
    g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@example.test` } };
  };
  const res = async (r: Response) => {
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Json };
  };
  const claim = async (connectorId: string, e164: string, k: number) =>
    res(
      await claimRoute.POST(
        new NextRequest("http://localhost/api/dashboard/connectors/numbers/claim", {
          method: "POST",
          body: JSON.stringify({ e164, country: "IL", idempotencyKey: key(k), connectorId }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  const draft = async (k: number) => {
    const r = await res(
      await collection.POST(
        new NextRequest("http://localhost/api/dashboard/connectors", {
          method: "POST",
          body: JSON.stringify({ name: `Bot ${k}`, url: `https://bot${k}.example.com/hook`, mode: "lead" }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    assert.equal(r.status, 201, `numberless create → 201 (${JSON.stringify(r.body)})`);
    return (r.body.connector as Json).id as string;
  };
  const del = async (cid: string) =>
    res(await item.DELETE(new NextRequest(`http://localhost/api/dashboard/connectors/${cid}`, { method: "DELETE" }), { params: Promise.resolve({ id: cid }) }));
  const cron = async (route: { GET: (r: InstanceType<typeof NextRequest>) => Promise<Response> }, path: string) =>
    res(await route.GET(new NextRequest(`http://localhost${path}`, { headers: { "x-internal-secret": "mock-internal-secret" } })));
  const setStatus = (uid: string, s: string) => db.execute(sql`UPDATE users SET subscription_status = ${s} WHERE id = ${uid}`);
  const purchases = () => fake.calls.filter((c) => c.startsWith("purchase"));
  const claimsOf = (uid: string) =>
    rows<{ id: string; status: string; twilio_sid: string; e164: string; phone_number_id: string | null }>(
      sql`SELECT id, status, twilio_sid, e164, phone_number_id FROM connector_number_claims WHERE user_id = ${uid} ORDER BY created_at, id`,
    );
  const phoneOf = async (cid: string) =>
    (await rows<{ p: string | null; d: Date | null }>(sql`SELECT phone_number_id AS p, deleted_at AS d FROM connectors WHERE id = ${cid}`))[0];
  const numbersOf = async (uid: string) => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE user_id = ${uid}`))[0].n;

  // ── Seed (mock only) ───────────────────────────────────────────────────
  const paidUntil = new Date(Date.now() + 10 * 86400_000).toISOString();
  const trialEnds = new Date(Date.now() + 5 * 86400_000).toISOString();
  const TRIAL_PRODUCTS = '{"base":"reception_multi","addons":["connect"]}';
  for (const [uid, role, status] of [
    [TRIAL, "user", "trialing"],
    [RACE, "user", "trialing"],
    [CANCELED, "user", "trialing"],
    [RECEPTION, "user", "active"],
    [ENDED, "user", "trialing"],
    [PAID, "user", "active"],
    [ADMIN, "admin", "active"],
    [CAPA, "user", "trialing"],
    [CAPB, "user", "trialing"],
    [DEAD, "user", "trialing"],
    [DEADF, "user", "trialing"],
  ] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, trial_ends_at, email_verified, locale, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@number-entitlement.example.test`}, 'x', ${role}, 'premium', ${status}, 'monthly', ${paidUntil}, ${status === "trialing" ? trialEnds : null}, true, 'fr', 'vox')`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
    if (role !== "admin") await db.execute(sql`UPDATE users SET products = ${TRIAL_PRODUCTS}::jsonb WHERE id = ${uid}`);
  }
  // Provoked: a paid CONNECT plan (no route can write a connect base today).
  await db.execute(sql`UPDATE users SET products = '{"base":"connect","addons":[]}'::jsonb WHERE id = ${PAID}`);

  // ── 1. A running trial, never bought → 201 ─────────────────────────────
  as(TRIAL);
  const t1 = await draft(1);
  const ok1 = await claim(t1, IL(1), 1);
  assert.equal(ok1.status, 201, `trial, no claim ever → 201 (${JSON.stringify(ok1.body)})`);
  assert.deepEqual(purchases(), [`purchase ${IL(1)}`], "one purchase");
  console.log("ok: a running trial with no claim ever → 201");

  // ── 2. Delete + recreate → trial_used, nothing bought ──────────────────
  await setStatus(TRIAL, "canceled"); // provoked: the trial's first connector becomes deletable
  assert.equal((await del(t1)).status, 200);
  await setStatus(TRIAL, "trialing"); // provoked back
  assert.deepEqual((await claimsOf(TRIAL)).map((c) => c.status), ["released"], "the first number released by the delete");
  const t2 = await draft(2);
  assert.deepEqual(await claim(t2, IL(2), 2), { status: 409, body: { error: "number_entitlement_trial_used" } }, "after delete + recreate → trial_used");
  assert.equal(purchases().length, 1, "no second purchase");
  assert.equal((await claimsOf(TRIAL)).length, 1, "no claim row for the refusal");
  assert.equal((await phoneOf(t2)).p, null, "the new connector stays numberless");
  console.log("ok: delete + recreate never grants a second trial number (409 number_entitlement_trial_used)");

  // ── 3. Two parallel claims of one trial → one purchase ─────────────────
  await setProductCatalogue(defaultProductCatalogue(), undefined, { trial: 2, paid: 5 }); // provoked: room for 2 connectors
  as(RACE);
  const r1 = await draft(3);
  const r2 = await draft(4);
  const before = purchases().length;
  // The first claim to count is held open (its account lock taken) for 400 ms:
  // the second must WAIT on the lock, then count the first's pending row.
  let first = true;
  setCapAfterCountForTests(async () => {
    if (!first) return;
    first = false;
    await new Promise((r) => setTimeout(r, 400));
  });
  const race = await Promise.all([
    claimNumber({ userId: RACE } as never, "twilio", { e164: IL(3), country: "IL", idempotencyKey: key(3), connectorId: r1 }),
    claimNumber({ userId: RACE } as never, "twilio", { e164: IL(4), country: "IL", idempotencyKey: key(4), connectorId: r2 }),
  ]);
  setCapAfterCountForTests(null);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409], `two parallel claims → one 201, one 409 (${JSON.stringify(race.map((r) => r.body))})`);
  assert.equal(race.find((r) => r.status === 409)!.body.error, "number_entitlement_trial_used");
  assert.equal(purchases().length - before, 1, "exactly one purchase");
  await setProductCatalogue(defaultProductCatalogue(), undefined, { trial: 1, paid: 5 }); // reset
  console.log("ok: two parallel claims of one trial → one purchase, one 409 trial_used (the account lock)");

  // ── 4. No plan / not trialing ───────────────────────────────────────────
  as(CANCELED);
  const c4 = await draft(5);
  await setStatus(CANCELED, "canceled");
  assert.deepEqual(await claim(c4, IL(5), 5), { status: 409, body: { error: "account_inactive" } }, "canceled → today's refusal");
  as(RECEPTION);
  const c5 = await draft(6);
  assert.deepEqual(await claim(c5, IL(6), 6), { status: 409, body: { error: "number_entitlement_none" } }, "active, reception plan + connect add-on → none");
  as(ENDED);
  const c6 = await draft(7);
  await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '1 hour' WHERE id = ${ENDED}`); // provoked
  assert.deepEqual(await claim(c6, IL(7), 7), { status: 409, body: { error: "account_inactive" } }, "trialing past its end date → account_inactive");
  assert.equal(purchases().length, 2, "nothing bought for these refusals");
  console.log("ok: not trialing / no connect plan → refused (account_inactive unchanged, number_entitlement_none)");

  // ── 5. A paid connect plan: one included; full while still held ───────
  as(PAID);
  const p1 = await draft(8);
  const okP = await claim(p1, IL(8), 8);
  assert.equal(okP.status, 201, `paid connect plan → 201 (${JSON.stringify(okP.body)})`);
  await setStatus(PAID, "canceled"); // provoked: the first connector becomes deletable
  fake.fail.release = true; // the release fails: the number is still held ("releasing")
  assert.equal((await del(p1)).body.numberRelease, "pending");
  fake.fail.release = false;
  await setStatus(PAID, "active"); // provoked back
  const p2 = await draft(9);
  assert.deepEqual(await claim(p2, IL(9), 9), { status: 409, body: { error: "number_entitlement_plan_full" } }, "the included number still held → plan_full");
  assert.equal(purchases().length, 3);
  console.log("ok: a paid connect plan buys its included number; a second while it is held → 409 number_entitlement_plan_full");

  // ── 6. An admin: as today ───────────────────────────────────────────────
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status)
    VALUES (${ADMIN}, 'vox', ${key(0x900)}, ${IL(900)}, 'IL', 'twilio', 'PNmockadminold', 'released')`); // provoked history
  as(ADMIN);
  const a1 = await draft(10);
  const okA = await claim(a1, IL(10), 10);
  assert.equal(okA.status, 201, `admin with a past purchase → 201 (${JSON.stringify(okA.body)})`);
  console.log("ok: an admin account buys as today (no entitlement check)");

  // ── 7. The cap hit → one alert for two refusals ────────────────────────
  const counted = Number((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM connector_number_claims WHERE created_at > now() - interval '24 hours' AND (status IN ('pending','unknown','active','releasing','released') OR (status = 'failed' AND twilio_sid <> ''))`))[0].n);
  process.env.CONNECTOR_NUMBER_DAILY_CAP = String(counted);
  as(CAPA);
  const ca = await draft(11);
  as(CAPB);
  const cb = await draft(12);
  as(CAPA);
  assert.deepEqual(await claim(ca, IL(11), 11), { status: 409, body: { error: "daily_purchase_cap" } });
  as(CAPB);
  assert.deepEqual(await claim(cb, IL(12), 12), { status: 409, body: { error: "daily_purchase_cap" } });
  const capHits = (l: Sent[]) => l.filter((a) => a.key.startsWith("number_cap_hit:"));
  assert.equal(capHits(attempted).length, 2, "each refusal raises the alert…");
  assert.equal(capHits(delivered).length, 1, "…delivered ONCE (hourly key, deduped)");
  assert.match(capHits(delivered)[0].key, /^number_cap_hit:\d{4}-\d{2}-\d{2}T\d{2}$/);
  assert.equal(capHits(attempted)[0].severity, "critical");
  process.env.CONNECTOR_NUMBER_DAILY_CAP = "1000";
  console.log("ok: the cap hit → 409 daily_purchase_cap + ONE admin alert for two refusals");

  // ── 8. A trial ending unpaid → its number released ─────────────────────
  as(DEAD);
  const d1 = await draft(13);
  assert.equal((await claim(d1, IL(13), 13)).status, 201);
  const [deadClaim] = await claimsOf(DEAD);
  await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '1 minute' WHERE id = ${DEAD}`); // provoked: the trial ended
  const callsBefore = fake.calls.length;
  const tc = await cron(trialCron, "/api/cron/trial-cleanup");
  assert.equal(tc.status, 200);
  assert.equal((await rows<{ s: string }>(sql`SELECT subscription_status AS s FROM users WHERE id = ${DEAD}`))[0].s, "trial_paused");
  const deadCalls = fake.calls.slice(callsBefore);
  assert.ok(deadCalls.includes(`release ${deadClaim.twilio_sid}`), `released at the provider (${deadCalls})`);
  assert.ok(deadCalls.includes(`trunk- ${IL(13)}`), `removed from the LiveKit trunk (${deadCalls})`);
  assert.deepEqual((await claimsOf(DEAD)).map((c) => c.status), ["released"], "the claim released");
  assert.equal(await numbersOf(DEAD), 0, "its phone_numbers row gone");
  assert.deepEqual(await phoneOf(d1), { p: null, d: null }, "the connector kept, numberless");
  assert.equal(tc.body.connectorNumbersReleased, 1);
  console.log("ok: a trial ending unpaid → its number released through the provider + off the trunk, claim released, connector kept");

  // ── 9. The release failing → alert + retried by the cleanup ────────────
  as(DEADF);
  const f1 = await draft(14);
  assert.equal((await claim(f1, IL(14), 14)).status, 201);
  const [fClaim] = await claimsOf(DEADF);
  await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '1 minute' WHERE id = ${DEADF}`); // provoked
  fake.fail.release = true;
  const alertsBefore = attempted.length;
  await cron(trialCron, "/api/cron/trial-cleanup");
  fake.fail.release = false;
  assert.deepEqual((await claimsOf(DEADF)).map((c) => c.status), ["releasing"], "a failed release: the claim stays releasing (retriable)");
  assert.deepEqual(
    attempted.slice(alertsBefore).map((a) => a.key),
    [`connector_number_release_failed:${fClaim.id}`],
    "one admin alert naming the claim",
  );
  assert.equal((await phoneOf(f1)).p, null, "the connector already detached");
  await cron(numbersCron, "/api/cron/connector-numbers");
  assert.deepEqual((await claimsOf(DEADF)).map((c) => c.status), ["released"], "the cleanup retried it: released");
  assert.equal(await numbersOf(DEADF), 0);
  console.log("ok: a failed release → admin alert + 'releasing', released by the next cleanup run");

  assert.deepEqual(network, [], "no network");
  console.log("number-entitlement-db: ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
