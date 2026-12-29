// The NUMBER ENTITLEMENT gate on connector-number purchases (VP 04/12,
// lib/connectors/number-entitlement.ts) and the release of a dead trial's
// number (lib/connectors/number-claims.ts releaseAccountClaims), against a
// THROWAWAY Postgres, through the real routes, CONNECTOR_NUMBERS=on over the
// FAKE Twilio / LiveKit modules (scripts/tests/fixtures/connector-numbers:
// they record calls, never a request):
//   1. a running trial that never bought → 201, one purchase;
//   2. the same trial after delete + recreate → 409
//      number_entitlement_trial_used, NO purchase (the released claim counts);
//   3. two parallel claims of one trial (two connectors: the default trial
//      limit is 2 since 16/12) → exactly one 201, one 409 trial_used, ONE purchase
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
// The leaks (VP 04/12, same suite):
//  10. a rollback whose release failed (failed WITH a SID) → retried by the
//      connector-numbers cron every run; the 6th failed attempt raises ONE
//      CRITICAL alert (RELEASE_ATTEMPTS_BEFORE_CRITICAL); then released
//      (released_at set, the status stays failed);
//  11. the admin number delete of a CLAIMED number → 409
//      number_claimed_by_agent, the row kept, no provider call; a reception
//      number (no claim) → deleted as before;
//  12. an active claim whose phone_numbers row vanished → the cron no longer
//      marks it released on trust: "releasing" until the provider release
//      succeeds (a failing release keeps it releasing);
//  13. the BUY's answer lost (timeout) → 409 claim_in_progress, the claim
//      "unknown", counted by the daily cap; the cron looks it up by its
//      friendly name: bought + attachable → attached (+ critical alert);
//      nothing at the provider → failed, no SID (+ warning); bought but its
//      connector gone → released (+ critical); the lookup failing → stays
//      unknown, one more attempt;
//  14. the daily reconciliation: a number the provider holds that the app
//      doesn't know → ONE alert per number per day (a re-run the same day:
//      none delivered again); a released claim's number still at the
//      provider → alerted; an ignored one → not; it only LISTS (no buy, no
//      release call); a failing list → { error } + one alert, never a throw;
//      wired into the daily-digest cron (its response carries the summary).
//      The REVERSE check on the same list: a phone_numbers row the provider
//      doesn't list → counted (stale), ONE admin alert naming E.164 + account
//      id, the row NOT deleted, the state stored in app_settings; a re-run →
//      no alert attempted; a failing list → skipped (event + state), the
//      announced state kept, no stale alert.
//  16. Jonathan 16/12: the trial has 2 agents and still ONE number: a trial
//      buys its 1st agent's number (201), creates its 2nd agent (201), the
//      2nd agent's claim → 409 number_entitlement_trial_used (« Votre essai
//      inclut un seul numéro. »), nothing bought, no claim row; its 3rd
//      create → 409 trial_limit.
// Provoked DB states (declared): users.subscription_status flipped to
// 'canceled' (to delete a trial's first connector) and back; users.products
// set to a connect BASE for PAID (a state no route can write today);
// users.trial_ends_at moved into the past for ENDED / DEAD / DEADF; one 'released' claim row inserted directly for ADMIN (its history);
// one phone_numbers row deleted directly (12: the old admin delete); claims'
// created_at moved 10 min back (13: past the settle delay); one connector
// soft-deleted directly (13: not attachable); two numbers pushed into the
// fake provider account (14: an orphan and an ignored one); one phone_numbers
// row inserted directly for UNK (14: a row the provider doesn't list), deleted
// at the end of 14.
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
// An ADMIN account may hold several agents (13: several lost purchases); every other account: as off.
process.env.PRODUCT_ORDERS = "admin";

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
const DEADP = id(0x83); // 9: the release failing at the pause, the account reactivated before the late release
const NONUM = id(0x80); // 8: a trial ending unpaid with no connector number
const TB = id(0x81); // 15: a trial whose rollback was released
const TC = id(0x82); // 15: lifetime counts (rows only)
const TWO = id(0x84); // 16: a trial with 2 agents, one number
const ROLLT = id(0x7c); // 10: a rollback whose release fails (an admin: no entitlement in the way)
const RECNUM = id(0x7d); // 11: a reception account with a plain number
const GONE = id(0x7e); // 12: an active claim whose row vanished
const UNK = id(0x7f); // 13: lost answers (an admin: several purchases)

type Json = Record<string, unknown> & { error?: string };
type Sent = { key: string; subject: string; body: string; severity?: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { alertAdmins } = await import("../../lib/alerts");
  const claimRoute = await import("../../app/api/dashboard/connectors/numbers/claim/route");
  // The claim needs propose's offer token: these suites claim without proposing (fixtures/connector-numbers/offer.ts).
  const { offerFor } = await import("./fixtures/connector-numbers/offer");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const item = await import("../../app/api/dashboard/connectors/[id]/route");
  const numbersCron = await import("../../app/api/cron/connector-numbers/route");
  const trialCron = await import("../../app/api/cron/trial-cleanup/route");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
  const { claimNumber } = await import("../../lib/connectors/numbers");
  const { setCapAfterCountForTests } = await import("../../lib/connectors/number-cap");
  const { trialCleanupDeps } = await import("../../lib/trial-cleanup-deps");

  trialCleanupDeps.sendWarning = async () => ({ ok: true, id: "mock" });
  const pausedMails: Array<{ to: string; numberReleasedAtPause?: boolean }> = [];
  trialCleanupDeps.sendPaused = async (to, opts) => (pausedMails.push({ to, numberReleasedAtPause: opts.numberReleasedAtPause }), { ok: true, id: "mock" });
  trialCleanupDeps.releaseNumbers = async () => {
    throw new Error("test: phase 3 is never due in this suite");
  };

  // Every alert raised (attempted) + what the REAL alertAdmins delivers (its ledger dedups; daytime clock).
  const attempted: Sent[] = [];
  const delivered: Sent[] = [];
  const DAYTIME = Date.parse("2026-12-03T10:00:00Z");
  numberClaimDeps.now = () => new Date(DAYTIME); // the cap-hit key's hour: a fixed instant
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
          body: JSON.stringify({ e164, country: "IL", idempotencyKey: key(k), connectorId, offerToken: offerFor(g.__campgateSession!.user.id, connectorId, e164) }),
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
    [NONUM, "user", "trialing"],
    [DEADP, "user", "trialing"],
    [TB, "user", "trialing"],
    [TC, "user", "trialing"],
    [TWO, "user", "trialing"],
    [ROLLT, "admin", "active"],
    [RECNUM, "user", "active"],
    [GONE, "admin", "active"],
    [UNK, "admin", "active"],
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
  // No catalogue row: the DEFAULT trial limit (2 since 16/12) gives the room for 2 connectors.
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
    claimNumber({ userId: RACE } as never, "twilio", { e164: IL(3), country: "IL", idempotencyKey: key(3), connectorId: r1, offerToken: offerFor(RACE, r1, IL(3)) }),
    claimNumber({ userId: RACE } as never, "twilio", { e164: IL(4), country: "IL", idempotencyKey: key(4), connectorId: r2, offerToken: offerFor(RACE, r2, IL(4)) }),
  ]);
  setCapAfterCountForTests(null);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409], `two parallel claims → one 201, one 409 (${JSON.stringify(race.map((r) => r.body))})`);
  assert.equal(race.find((r) => r.status === 409)!.body.error, "number_entitlement_trial_used");
  assert.equal(purchases().length - before, 1, "exactly one purchase");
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
  await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '1 minute' WHERE id IN (${DEAD}, ${NONUM})`); // provoked: the trials ended
  const callsBefore = fake.calls.length;
  process.env.TRIAL_END_EMAIL = "on"; // the paused e-mail goes out (to the mock)
  const tc = await cron(trialCron, "/api/cron/trial-cleanup");
  delete process.env.TRIAL_END_EMAIL;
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

  // The customer is told (VP 04/12): ONE helper, two callers (the paused e-mail, the vox billing page).
  const { numberReleasedAtPause, TRIAL_END_RELEASE_EVENT } = await import("../../lib/connectors/trial-end-number");
  const { trialPausedEmailContent } = await import("../../lib/email");
  const { loadVoxBilling, defaultVoxBillingDeps } = await import("../../app/vox-site/[locale]/compte/billing-source");
  const evs = await rows<{ m: Record<string, unknown> }>(sql`SELECT metadata AS m FROM events WHERE user_id = ${DEAD} AND event = ${TRIAL_END_RELEASE_EVENT}`);
  assert.deepEqual(evs.map((e) => e.m), [{ claimId: deadClaim.id }], "ONE event, number-free ({ claimId })");
  const mailOf = (uid: string) => pausedMails.find((m) => m.to === `${uid.slice(-4)}@number-entitlement.example.test`);
  assert.equal(mailOf(DEAD)?.numberReleasedAtPause, true, "the paused e-mail: with a number released → told");
  assert.equal(mailOf(NONUM)?.numberReleasedAtPause, false, "without a number → not told");
  assert.deepEqual([await numberReleasedAtPause(DEAD), await numberReleasedAtPause(NONUM), await numberReleasedAtPause(PAID)], [true, false, false], "the predicate: paused + released only");
  // #575: on vox the checkout is always closed, so the paused e-mail states the
  // release as a FACT (numberReleasedFact) and the closed-checkout sentence
  // carries the e-mail's only « écrivez-nous ». The old « Un nouveau numéro vous
  // sera attribué… » wording returns only with PLAN_CHECKOUT.
  const FR = "Le numéro de votre agent a été libéré à la fin de l'essai.";
  for (const [locale, line] of [["fr", FR], ["en", "Your agent's number was released at the end of the trial."]] as const) {
    const withNum = await trialPausedEmailContent({ locale, site: "vox", numberReleasedAtPause: true });
    const without = await trialPausedEmailContent({ locale, site: "vox", numberReleasedAtPause: false });
    assert.ok(withNum.text.includes(line) && withNum.html.includes(line), `${locale}: the sentence, with a number released`);
    assert.ok(!without.text.includes(line) && !without.html.includes(line), `${locale}: absent without one`);
  }
  // The vox billing page's field, through its real reader (the session = the account).
  const billingFor = async (uid: string) => {
    as(uid);
    return (await loadVoxBilling("fr", { ...(await defaultVoxBillingDeps()), loadUsage: async () => null })).numberReleasedAtPause;
  };
  assert.deepEqual([await billingFor(DEAD), await billingFor(NONUM), await billingFor(PAID)], [true, false, false], "numberReleasedAtPause: paused + released → true; paused without → false; active → false");
  // …and the agents page (a paused vox account lands on /compte/agents), through its real reader:
  // the same flag, and the released connector's card carries NO number.
  const { loadVoxAccount, defaultVoxAccountDeps } = await import("../../app/vox-site/[locale]/compte/account-source");
  const accountFor = async (uid: string) => {
    as(uid);
    return loadVoxAccount("fr", await defaultVoxAccountDeps());
  };
  const deadAcc = await accountFor(DEAD);
  assert.deepEqual([deadAcc.numberReleasedAtPause, (await accountFor(NONUM)).numberReleasedAtPause, (await accountFor(PAID)).numberReleasedAtPause], [true, false, false], "the agents page: the same flag");
  assert.deepEqual(deadAcc.page.connectors.filter((c) => c.id === d1).map((c) => c.numberE164), [null], "the released connector's card: no number");
  console.log("ok: the customer is told: one event, the paused e-mail's sentence (fr/en) and the billing field, only when a number was released");

  // ── 9. The release failing → alert + retried by the cleanup ────────────
  as(DEADF);
  const f1 = await draft(14);
  assert.equal((await claim(f1, IL(14), 14)).status, 201);
  const [fClaim] = await claimsOf(DEADF);
  as(DEADP);
  const fp = await draft(25);
  assert.equal((await claim(fp, IL(25), 25)).status, 201);
  const [pClaim] = await claimsOf(DEADP);
  await db.execute(sql`UPDATE users SET trial_ends_at = now() - interval '1 minute' WHERE id IN (${DEADF}, ${DEADP})`); // provoked
  fake.fail.release = true;
  const alertsBefore = attempted.length;
  const callsBeforePause = fake.calls.length;
  const mailsBefore = pausedMails.length;
  process.env.TRIAL_END_EMAIL = "on";
  await cron(trialCron, "/api/cron/trial-cleanup");
  delete process.env.TRIAL_END_EMAIL;
  fake.fail.release = false;
  const { numberReleasedAtPause: told, TRIAL_END_RELEASE_EVENT: TEV } = await import("../../lib/connectors/trial-end-number");
  const eventsOf = async (uid: string) => Number((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE user_id = ${uid} AND event = ${TEV}`))[0].n);
  const mailF = pausedMails.slice(mailsBefore).find((m) => m.to === `${DEADF.slice(-4)}@number-entitlement.example.test`);
  assert.equal(mailF?.numberReleasedAtPause, false, "the release failed at the pause: the e-mail carries no sentence");
  assert.deepEqual([await told(DEADF), await eventsOf(DEADF)], [false, 0], "…and the flag is false");
  assert.deepEqual((await claimsOf(DEADF)).map((c) => c.status), ["releasing"], "a failed release: the claim stays releasing (retriable)");
  assert.ok(!fake.calls.slice(callsBeforePause).some((c) => c.startsWith("trunk- ")), "while the release fails, the number keeps its line (the account may pay)");
  // The card while the release is still pending: already numberless (detached at the release's start).
  const { loadVoxAccount: accF, defaultVoxAccountDeps: accDepsF } = await import("../../app/vox-site/[locale]/compte/account-source");
  as(DEADF);
  const fAcc = await accF("fr", await accDepsF());
  assert.deepEqual(fAcc.page.connectors.filter((c) => c.id === f1).map((c) => c.numberE164), [null], "releasing: the card shows no number");
  assert.equal(fAcc.numberReleasedAtPause, false, "releasing: the flag is still false");
  assert.deepEqual(
    attempted.slice(alertsBefore).map((a) => a.key).sort(),
    [`connector_number_release_failed:${fClaim.id}`, `connector_number_release_failed:${pClaim.id}`].sort(),
    "one admin alert per claim, naming it",
  );
  await setStatus(DEADP, "active"); // provoked: the account paid before the late release
  assert.equal((await phoneOf(f1)).p, null, "the connector already detached");
  const mailsBeforeLate = pausedMails.length;
  await cron(numbersCron, "/api/cron/connector-numbers");
  assert.deepEqual((await claimsOf(DEADF)).map((c) => c.status), ["released"], "the cleanup retried it: released");
  assert.equal(await numbersOf(DEADF), 0);
  // VP 04/12: the LATE release flips the flag: exactly one event, no second e-mail.
  assert.deepEqual([await told(DEADF), await eventsOf(DEADF)], [true, 1], "released late by the cleanup: the flag is true, ONE event");
  assert.deepEqual((await rows<{ m: Record<string, unknown> }>(sql`SELECT metadata AS m FROM events WHERE user_id = ${DEADF} AND event = ${TEV}`)).map((r) => r.m), [{ claimId: fClaim.id }], "number-free");
  assert.equal(pausedMails.length, mailsBeforeLate, "no e-mail on the late release");
  await cron(numbersCron, "/api/cron/connector-numbers");
  assert.equal(await eventsOf(DEADF), 1, "a re-run writes nothing more");
  // Reactivated before the late release: released, no event.
  assert.deepEqual((await claimsOf(DEADP)).map((c) => c.status), ["released"]);
  assert.deepEqual([await eventsOf(DEADP), await told(DEADP)], [0, false], "the account paid before the late release: no event");
  console.log("ok: a failed release at the pause → no sentence; the late cleanup release → flag true, one event, no e-mail; reactivated before → no event");

  // ── 10. failed WITH a SID → retried until released; CRITICAL past N ───
  const { RELEASE_ATTEMPTS_BEFORE_CRITICAL } = await import("../../lib/connectors/number-claims");
  as(ROLLT);
  const rt = await draft(15);
  fake.fail.addToTrunk = true;
  fake.fail.release = true;
  assert.deepEqual(await claim(rt, IL(15), 15), { status: 502, body: { error: "purchase_failed" } });
  fake.fail.addToTrunk = false;
  const [rtClaim] = await claimsOf(ROLLT);
  assert.deepEqual([rtClaim.status, rtClaim.twilio_sid !== ""], ["failed", true], "failed WITH its SID (the rollback's release failed)");
  const stuck = () => attempted.filter((a) => a.key === `connector_number_release_stuck:${rtClaim.id}`);
  for (let i = 1; i <= RELEASE_ATTEMPTS_BEFORE_CRITICAL; i++) {
    const before10 = fake.calls.length;
    const r = await cron(numbersCron, "/api/cron/connector-numbers");
    assert.ok(fake.calls.slice(before10).includes(`release ${rtClaim.twilio_sid}`), `run ${i}: the release retried`);
    assert.equal(r.body.failedRetry, 1);
    assert.equal(stuck().length, i < RELEASE_ATTEMPTS_BEFORE_CRITICAL ? 0 : 1, `run ${i}: critical only from attempt ${RELEASE_ATTEMPTS_BEFORE_CRITICAL}`);
  }
  assert.equal(stuck()[0].severity, "critical");
  // VP 05/12: an admin acts from the alert alone (provider reference + claim id); admin-only, no customer data.
  assert.ok(stuck()[0].body.includes(rtClaim.twilio_sid) && stuck()[0].body.includes(rtClaim.id) && !stuck()[0].body.includes(IL(15)) && !stuck()[0].body.includes(ROLLT), "the critical alert names the claim id and the provider's reference, not the account or the whole number");
  fake.fail.release = false;
  const r10 = await cron(numbersCron, "/api/cron/connector-numbers");
  assert.equal(r10.body.failedReleased, 1);
  const [rtAfter] = await rows<{ status: string; released_at: Date | null; release_attempts: number }>(sql`SELECT status, released_at, release_attempts FROM connector_number_claims WHERE id = ${rtClaim.id}`);
  assert.deepEqual([rtAfter.status, rtAfter.released_at !== null, rtAfter.release_attempts], ["failed", true, RELEASE_ATTEMPTS_BEFORE_CRITICAL], "released: released_at set, still failed");
  const before10b = fake.calls.length;
  await cron(numbersCron, "/api/cron/connector-numbers");
  assert.ok(!fake.calls.slice(before10b).some((c) => c.includes(rtClaim.twilio_sid)), "never retried once released");
  console.log("ok: a failed claim holding a SID is retried every run until released; one CRITICAL alert at the limit");

  // ── 11. The admin number delete ─────────────────────────────────────────
  const adminNumbers = await import("../../app/api/admin/numbers/route");
  const adminDel = async (pid: string) => res(await adminNumbers.DELETE(new NextRequest(`http://localhost/api/admin/numbers?id=${pid}`, { method: "DELETE" })));
  as(UNK);
  const k11 = await draft(16);
  assert.equal((await claim(k11, IL(16), 16)).status, 201);
  const [k11Claim] = await claimsOf(UNK);
  as(ADMIN);
  const before11 = fake.calls.length;
  const refused = await adminDel(k11Claim.phone_number_id!);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, "number_claimed_by_agent");
  assert.match(String(refused.body.message), /supprimez l'agent/);
  assert.equal(Number((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE id = ${k11Claim.phone_number_id}`))[0].n), 1, "the row kept");
  assert.equal(fake.calls.length, before11, "no provider call");
  const [plain] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number, label) VALUES (${RECNUM}, ${IL(800)}, 'Numéro principal') RETURNING id`);
  assert.equal((await adminDel(plain.id)).status, 200, "a reception number: deleted as before");
  console.log("ok: the admin delete refuses a claimed number (409 number_claimed_by_agent), deletes a plain one as before");

  // ── 12. A vanished row → released only on a CONFIRMED provider release ──
  as(GONE);
  const g12 = await draft(17);
  assert.equal((await claim(g12, IL(17), 17)).status, 201);
  const [gClaim] = await claimsOf(GONE);
  await db.execute(sql`DELETE FROM phone_numbers WHERE id = ${gClaim.phone_number_id}`); // provoked: the old admin delete (row only)
  fake.fail.release = true;
  await cron(numbersCron, "/api/cron/connector-numbers");
  assert.deepEqual((await claimsOf(GONE)).map((c) => c.status), ["releasing"], "not marked released on trust: releasing while the provider release fails");
  fake.fail.release = false;
  const before12 = fake.calls.length;
  await cron(numbersCron, "/api/cron/connector-numbers");
  assert.ok(fake.calls.slice(before12).includes(`release ${gClaim.twilio_sid}`) && fake.calls.slice(before12).includes(`trunk- ${IL(17)}`), "released at the provider + off the trunk");
  assert.deepEqual((await claimsOf(GONE)).map((c) => c.status), ["released"]);
  console.log("ok: an active claim whose row vanished is released only through a confirmed provider release");

  // ── 13. The BUY's answer lost → unknown → reconciled ───────────────────
  const { lockAndCountRecentPurchases } = await import("../../lib/connectors/number-cap");
  const capCount = () => db.transaction((tx) => lockAndCountRecentPurchases(tx));
  const ageUnknown = () => db.execute(sql`UPDATE connector_number_claims SET created_at = created_at - interval '10 minutes' WHERE status = 'unknown'`); // provoked
  as(UNK);
  // (a) bought, attachable → attached.
  const u1 = await draft(18);
  const capBefore = await capCount();
  fake.fail.purchaseUnknown = "bought";
  assert.deepEqual(await claim(u1, IL(18), 18), { status: 409, body: { error: "claim_in_progress" } }, "a lost answer → in progress");
  fake.fail.purchaseUnknown = undefined;
  const u1Claim = (await claimsOf(UNK)).at(-1)!;
  assert.deepEqual([u1Claim.status, u1Claim.twilio_sid], ["unknown", ""]);
  assert.equal(await capCount(), capBefore + 1, "unknown counts against the daily cap");
  assert.deepEqual(await claim(u1, IL(18), 18), { status: 409, body: { error: "claim_in_progress" } }, "the same key replayed → in progress");
  assert.deepEqual(await claim(u1, IL(19), 19), { status: 409, body: { error: "claim_in_progress" } }, "another key for the same agent → in progress (no second purchase)");
  await ageUnknown();
  const before13 = fake.calls.length;
  const c13 = await cron(numbersCron, "/api/cron/connector-numbers");
  assert.equal(c13.body.unknownAttached, 1);
  assert.ok(fake.calls.slice(before13).includes(`list connector claim ${u1Claim.id}`), "looked up by its friendly name");
  assert.ok(fake.calls.slice(before13).includes(`trunk+ ${IL(18)}`), "added to the LiveKit trunk");
  const u1After = (await claimsOf(UNK)).find((c) => c.id === u1Claim.id)!;
  assert.equal(u1After.status, "active");
  assert.equal((await phoneOf(u1)).p, u1After.phone_number_id, "attached to its agent");
  const rec = (cid: string) => attempted.filter((a) => a.key === `connector_number_reconciled:${cid}`);
  assert.deepEqual(rec(u1Claim.id).map((a) => a.severity), ["critical"]);
  // (b) nothing at the provider → failed, no SID.
  const u2 = await draft(20);
  fake.fail.purchaseUnknown = "nothing";
  assert.equal((await claim(u2, IL(20), 20)).body.error, "claim_in_progress");
  fake.fail.purchaseUnknown = undefined;
  const u2Claim = (await claimsOf(UNK)).at(-1)!;
  await ageUnknown();
  assert.equal((await cron(numbersCron, "/api/cron/connector-numbers")).body.unknownNothing, 1);
  const u2After = (await claimsOf(UNK)).find((c) => c.id === u2Claim.id)!;
  assert.deepEqual([u2After.status, u2After.twilio_sid], ["failed", ""], "nothing bought: failed, no SID (not counted)");
  assert.deepEqual(rec(u2Claim.id).map((a) => a.severity), ["warning"]);
  // (c) bought, its agent deleted meanwhile → released.
  const u3 = await draft(21);
  fake.fail.purchaseUnknown = "bought";
  assert.equal((await claim(u3, IL(21), 21)).body.error, "claim_in_progress");
  fake.fail.purchaseUnknown = undefined;
  const u3Claim = (await claimsOf(UNK)).at(-1)!;
  await db.execute(sql`UPDATE connectors SET deleted_at = now() WHERE id = ${u3}`); // provoked: not attachable
  await ageUnknown();
  const before13c = fake.calls.length;
  assert.equal((await cron(numbersCron, "/api/cron/connector-numbers")).body.unknownReleased, 1);
  const u3Rows = await rows<{ status: string; twilio_sid: string; released_at: Date | null }>(sql`SELECT status, twilio_sid, released_at FROM connector_number_claims WHERE id = ${u3Claim.id}`);
  assert.deepEqual([u3Rows[0].status, u3Rows[0].twilio_sid !== "", u3Rows[0].released_at !== null], ["failed", true, true], "released: failed with its SID, released_at set");
  assert.ok(fake.calls.slice(before13c).includes(`release ${u3Rows[0].twilio_sid}`), "released at the provider");
  assert.deepEqual(rec(u3Claim.id).map((a) => a.severity), ["critical"]);
  // (d) the lookup failing → stays unknown, one more attempt.
  const u4 = await draft(22);
  fake.fail.purchaseUnknown = "nothing";
  await claim(u4, IL(22), 22);
  fake.fail.purchaseUnknown = undefined;
  const u4Claim = (await claimsOf(UNK)).at(-1)!;
  await ageUnknown();
  fake.fail.list = true;
  assert.equal((await cron(numbersCron, "/api/cron/connector-numbers")).body.unknownRetry, 1);
  fake.fail.list = false;
  const [u4Row] = await rows<{ status: string; release_attempts: number }>(sql`SELECT status, release_attempts FROM connector_number_claims WHERE id = ${u4Claim.id}`);
  assert.deepEqual([u4Row.status, u4Row.release_attempts], ["unknown", 1], "the lookup failing: still unknown, one attempt counted");
  await cron(numbersCron, "/api/cron/connector-numbers");
  assert.equal((await claimsOf(UNK)).find((c) => c.id === u4Claim.id)!.status, "failed", "settled on the next run");
  console.log("ok: a lost BUY answer → unknown (counted by the cap) → attached / nothing / released / retried by the cron");

  // ── 14. The daily reconciliation ───────────────────────────────────────
  const { reconcileDeps, runProviderReconcileSafe } = await import("../../lib/connectors/number-reconcile");
  reconcileDeps.alert = numberClaimDeps.alert;
  fake.owned!.push({ sid: "PNfakeorphan", phoneNumber: IL(990), friendlyName: "bought by hand" });
  fake.owned!.push({ sid: "PNfakeignored", phoneNumber: IL(991), friendlyName: "test line" });
  // A released claim's number still at the provider (provoked: the provider kept it).
  const [releasedOne] = await claimsOf(TRIAL);
  fake.owned!.push({ sid: releasedOne.twilio_sid, phoneNumber: releasedOne.e164, friendlyName: `connector claim ${releasedOne.id}` });
  process.env.PROVIDER_NUMBERS_RECONCILE_IGNORE = `${IL(991)}`;
  // The REVERSE check (orphan rows): one phone_numbers row the provider doesn't list (provoked).
  const staleSensor = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE phone_number = ${IL(995)}`);
  assert.equal(staleSensor[0].n, 0);
  await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, twilio_sid, label) VALUES (${UNK}, ${IL(995)}, 'PNfakestale', 'stale mock')`);
  assert.equal((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE phone_number = ${IL(995)}`))[0].n, 1, "the query sees the planted row");
  // The expected stale set, from the DB and the fake account (independent of the code under test).
  const ownedKeys = new Set(fake.owned!.flatMap((o) => [o.sid, o.phoneNumber]));
  const allRows = await rows<{ phone_number: string; twilio_sid: string; user_id: string }>(sql`SELECT phone_number, twilio_sid, user_id FROM phone_numbers`);
  const expectedStale = allRows
    .filter((r) => !(r.twilio_sid === "" && /^\+1555\d{7}$/.test(r.phone_number)))
    .filter((r) => !(ownedKeys.has(r.phone_number) || (r.twilio_sid && ownedKeys.has(r.twilio_sid)) || r.phone_number === IL(991)))
    .map((r) => `- ${r.phone_number} | account ${r.user_id}`)
    .sort();
  const staleAlerts14 = (l: Sent[]) => l.filter((a) => a.key.startsWith("provider_numbers_stale"));
  const before14 = fake.calls.length;
  const unknownAlerts = (l: Sent[]) => l.filter((a) => a.key.startsWith("provider_numbers_unknown:"));
  const FIXED = new Date(DAYTIME); // a fixed instant: the key's Israel day, never the wall clock
  const r14 = await runProviderReconcileSafe(FIXED);
  assert.deepEqual(fake.calls.slice(before14), ["list"], "READ-ONLY: one list, no buy, no release, no trunk call");
  assert.equal((r14 as { unknown: number }).unknown, 2, `two unknown numbers (${JSON.stringify(r14)})`);
  assert.equal(unknownAlerts(attempted).length, 1, "ONE alert listing them");
  const a14 = unknownAlerts(attempted)[0];
  assert.equal(a14.key, "provider_numbers_unknown:2026-12-03");
  // The exact format (VP 04/12): the FULL E.164, its SID and its friendly name, one line each.
  const listed14 = a14.body.split("\n").filter((l) => l.startsWith("- ")).sort();
  assert.deepEqual(
    listed14,
    [`- ${IL(990)} | SID PNfakeorphan | friendly name: bought by hand`, `- ${releasedOne.e164} | SID ${releasedOne.twilio_sid} | friendly name: connector claim ${releasedOne.id}`].sort(),
    `the alert lists both in full (${a14.body})`,
  );
  assert.ok(!a14.body.includes(IL(991)) && !a14.body.includes("PNfakeignored"), "the ignored number is not listed");
  assert.equal(a14.subject, "Provider numbers unknown to the app: 2");
  // The reverse check: counted, alerted ONCE naming E.164 + account id, NEVER deleted, state stored.
  assert.equal((r14 as { stale: number }).stale, expectedStale.length, `the stale count (${JSON.stringify(r14)})`);
  assert.ok(expectedStale.includes(`- ${IL(995)} | account ${UNK}`));
  assert.equal(staleAlerts14(delivered).length, 1, "ONE stale alert delivered");
  assert.deepEqual(staleAlerts14(delivered)[0].body.split("\n").filter((l) => l.startsWith("- ")).sort(), expectedStale, "it names each stale row: E.164 + account id");
  assert.equal((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM phone_numbers WHERE phone_number = ${IL(995)}`))[0].n, 1, "READ-ONLY: the stale row is still there");
  const [staleState] = await rows<{ value: string }>(sql`SELECT value FROM app_settings WHERE key = 'provider_numbers_stale_state'`);
  assert.deepEqual(
    (({ lastRunChecked, count, announced }) => ({ lastRunChecked, count, announced }))(JSON.parse(staleState.value)),
    { lastRunChecked: true, count: expectedStale.length, announced: expectedStale.map((l) => l.slice(2).split(" | ")[0]) },
    "the announced state stored in app_settings",
  );
  const delivered14 = unknownAlerts(delivered).length;
  assert.equal(delivered14, 1);
  await runProviderReconcileSafe(FIXED);
  assert.equal(unknownAlerts(delivered).length, delivered14, "a re-run the same day delivers nothing more (deduped per day)");
  assert.equal(staleAlerts14(attempted).length, 1, "a re-run, same stale set → no stale alert even attempted (state-based)");
  fake.fail.list = true;
  const failed14 = await runProviderReconcileSafe(FIXED);
  fake.fail.list = false;
  assert.ok("error" in failed14, "a failing list → { error }, never a throw");
  assert.equal(attempted.filter((a) => a.key.startsWith("provider_numbers_reconcile_failed:")).length, 1, "…and one alert");
  assert.equal(staleAlerts14(attempted).length, 1, "a failing list → no stale alert");
  const [skippedState] = await rows<{ value: string }>(sql`SELECT value FROM app_settings WHERE key = 'provider_numbers_stale_state'`);
  const sk = JSON.parse(skippedState.value) as { lastRunChecked: boolean; skipReason: string; count: number; announced: string[] };
  assert.deepEqual([sk.lastRunChecked, sk.skipReason, sk.count, sk.announced.length], [false, "list_failed", expectedStale.length, expectedStale.length], "skipped: recorded, the announced state kept");
  const [skipEv] = await rows<{ message: string }>(sql`SELECT message FROM events WHERE event = 'provider_numbers_stale_check_skipped' ORDER BY created_at DESC LIMIT 1`);
  assert.equal(skipEv?.message, "stale check skipped: list_failed");
  // Wired into the daily-digest cron.
  const digest = await import("../../app/api/cron/daily-digest/route");
  const d14 = await cron(digest, "/api/cron/daily-digest");
  assert.equal(d14.status, 200);
  assert.deepEqual(d14.body.providerNumbers, { listed: fake.owned!.length, unknown: 2, stale: expectedStale.length }, "the daily-digest cron runs the reconciliation");
  // The digest runs on the wall clock (days after FIXED): at most the daily reminder, never a new change alert.
  assert.ok(staleAlerts14(attempted).slice(1).every((a) => a.key.startsWith("provider_numbers_stale_reminder:")), "the digest's run, same stale set → no new change alert");
  delete process.env.PROVIDER_NUMBERS_RECONCILE_IGNORE;
  // Cleanup of the provoked row (later steps count phone_numbers rows).
  await db.execute(sql`DELETE FROM phone_numbers WHERE phone_number = ${IL(995)}`);
  console.log("ok: the daily reconciliation (read-only list, ONE alert a day listing each unknown number in full with its SID and friendly name, fail-open, wired into the daily digest)");

  // ── 15. The trial lifetime vs a CONFIRMED rollback release (VP 04/12) ──
  const { entitlementCounts } = await import("../../lib/connectors/number-entitlement");
  // Behavioural: a trial's purchase rolled back AND released → it may try again (201); the cap still counted it.
  as(TB);
  const tb = await draft(23);
  const capB = await capCount();
  fake.fail.addToTrunk = true;
  assert.deepEqual(await claim(tb, IL(23), 23), { status: 502, body: { error: "purchase_failed" } });
  fake.fail.addToTrunk = false;
  const [tbFailed] = await rows<{ status: string; sid: string; rel: Date | null }>(sql`SELECT status, twilio_sid AS sid, released_at AS rel FROM connector_number_claims WHERE user_id = ${TB}`);
  assert.deepEqual([tbFailed.status, tbFailed.sid !== "", tbFailed.rel !== null], ["failed", true, true], "a rollback whose release is CONFIRMED: failed, its SID, released_at set");
  assert.equal(await capCount(), capB + 1, "the daily cap still counts it");
  assert.equal((await claim(tb, IL(24), 24)).status, 201, "…but the trial may buy its number again");
  // The three cases on rows (provoked): confirmed → not counted; unknown → counted; failed with a SID, not released → counted.
  const ins = (k: number, status: string, sid: string, released: boolean) =>
    db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, released_at)
      VALUES (${TC}, 'vox', ${key(0xc00 + k)}, ${IL(700 + k)}, 'IL', 'twilio', ${sid}, ${status}, ${released ? sql`now()` : null})`);
  await ins(1, "failed", "PNmockconfirmed", true);
  assert.equal((await entitlementCounts(db, TC)).lifetime, 0, "failed + SID + released_at → NOT counted for the trial");
  await ins(2, "unknown", "", false);
  assert.equal((await entitlementCounts(db, TC)).lifetime, 1, "unknown → counted");
  await ins(3, "failed", "PNmockheld", false);
  assert.equal((await entitlementCounts(db, TC)).lifetime, 2, "failed + SID, not released → counted");
  await ins(4, "failed", "", false);
  assert.equal((await entitlementCounts(db, TC)).lifetime, 2, "failed without a SID → never counted");
  console.log("ok: the trial lifetime: a confirmed rollback release does not count (the cap does); unknown and unreleased failed do");

  // ── 16. A trial's 2nd agent: created, but no 2nd number (Jonathan 16/12) ──
  // No catalogue row anywhere in this suite: the DEFAULT limits (trial 2).
  as(TWO);
  const w1 = await draft(41);
  const w1ok = await claim(w1, IL(41), 41);
  assert.equal(w1ok.status, 201, `the trial's 1st agent gets its number (${JSON.stringify(w1ok.body)})`);
  const w2 = await draft(42); // asserts 201: the trial's 2nd agent is created
  const bought = purchases().length;
  assert.deepEqual(await claim(w2, IL(42), 42), { status: 409, body: { error: "number_entitlement_trial_used" } }, "the 2nd agent's claim → the trial's one number is used");
  assert.equal(purchases().length, bought, "nothing bought for the 2nd agent");
  assert.deepEqual((await claimsOf(TWO)).map((c) => c.e164), [IL(41)], "no claim row for the refusal");
  assert.equal((await phoneOf(w2)).p, null, "the 2nd agent stays numberless (its web address / the mic test only)");
  const w3 = await res(
    await collection.POST(
      new NextRequest("http://localhost/api/dashboard/connectors", {
        method: "POST",
        body: JSON.stringify({ name: "Bot 43", url: "https://bot43.example.com/hook", mode: "lead" }),
        headers: { "content-type": "application/json" },
      }),
    ),
  );
  assert.deepEqual([w3.status, w3.body], [409, { error: "trial_limit" }], "the trial's 3rd agent → trial_limit");
  console.log("ok: a trial: 2 agents, ONE number (the 2nd agent's claim → 409 number_entitlement_trial_used; the 3rd create → trial_limit)");

  assert.deepEqual(network, [], "no network");
  console.log("number-entitlement-db: ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
