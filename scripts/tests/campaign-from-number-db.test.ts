// A campaign's caller id (campaigns.from_number) must be one of the account's
// OWN numbers, through the REAL route handlers and the REAL dispatcher against
// a THROWAWAY Postgres. Only the session and the dial are test doubles
// (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs): nothing is dialled.
//
//   1. PATCH with another account's number → 400 from_number_not_owned, nothing
//      written (on main before the fix: 200 and the number was stored).
//   2. No oracle: "another account's number" and "nobody's number" answer
//      byte-identical bodies, through the same single ownership query.
//   3. Own number accepted, "" clears; a number being released / released /
//      claimed by another account is refused.
//   4. Create: same refusal, no row written.
//   5. Admin via ?asUserId: checked against the TARGET account's numbers.
//   6. Test call: a stored number no longer owned → the default caller id
//      (the account's oldest number) + one admin alert; fail-open.
//   7. Dispatcher tick (dry, then on): a stored number no longer owned → the
//      dial gets the default caller id (undefined) + one alert per campaign
//      per day; an owned one is handed over unchanged; fail-open.
//   8. The dial-time check is against the CAMPAIGN's owner (campaigns.user_id),
//      never the contact's account. PROVOKED DB STATE: a campaign_contacts row
//      whose user_id (B) differs from its campaign's owner (A), the campaign's
//      from_number being B's number → the default caller id + the alert.
// Run with:  bash scripts/campaign-from-number-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.FROMNUM_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-from-number-db (run bash scripts/campaign-from-number-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-from-number-db.sh");
process.env.DATABASE_URL = url;

type G = {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __campgateDials?: Array<Record<string, unknown>>;
  __campgateLiftForceOff?: boolean;
};
const g = globalThis as G;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xad);
const A = id(0xa0); // the tenant under test (plan premium, grid lifted)
const B = id(0xb0); // another tenant
const CAMP_A = id(0xc0); // A's draft campaign
const CAMP_RUN = id(0xc1); // A's running campaign (dispatcher)
const CAMP_OWN = id(0xc2); // A's running campaign with an owned caller id
const CAMP_MIX = id(0xc3); // A's running campaign, its contact row carries B's user_id (provoked)
const N = {
  admin: "+15550300001",
  aOldest: "+15550300010", // A's first number = its default caller id
  aOther: "+15550300011",
  aReleasing: "+15550300012", // A's, connector claim "releasing"
  aReleased: "+15550300013", // A's row still there, claim "released"
  aActiveClaim: "+15550300014", // A's, connector claim "active" (owned)
  aForeignClaim: "+15550300015", // A's row, but the claim is another account's
  b: "+15550300020",
  nobody: "+15550399999",
};
const BASE = "http://localhost";
const DAY_MS = 24 * 3600_000;

type Res = { status: number; text: string; body: unknown };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };
  const R = {
    list: await import("../../app/api/dashboard/campaigns/route"),
    one: await import("../../app/api/dashboard/campaigns/[id]/route"),
    testCall: await import("../../app/api/dashboard/campaigns/[id]/test-call/route"),
  };

  await db.execute(sql`DELETE FROM events`);
  await db.execute(sql`DELETE FROM app_settings`);
  await db.execute(sql`DELETE FROM users`); // cascades to campaigns, contacts, numbers
  // Park any seeded running campaign so the dispatcher only sees ours.
  await db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE status = 'running'`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
    (${ADMIN}, 'admin@example.test', 'x', 'admin', 'essential', true),
    (${A}, 'a@example.test', 'x', 'user', 'premium', true),
    (${B}, 'b@example.test', 'x', 'user', 'premium', true)`);
  await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, created_at) VALUES
    (${ADMIN}, ${N.admin}, now()),
    (${A}, ${N.aOldest}, now() - interval '10 days'),
    (${A}, ${N.aOther}, now() - interval '5 days'),
    (${A}, ${N.aReleasing}, now() - interval '4 days'),
    (${A}, ${N.aReleased}, now() - interval '3 days'),
    (${A}, ${N.aActiveClaim}, now() - interval '2 days'),
    (${A}, ${N.aForeignClaim}, now() - interval '1 day'),
    (${B}, ${N.b}, now())`);
  const claim = async (e164: string, owner: string, status: string, n: number) => {
    await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, phone_number_id, status)
      SELECT ${owner}, 'vox', ${`mock-key-${n}`}, ${e164}, 'US', 'dry', p.id, ${status} FROM phone_numbers p WHERE p.phone_number = ${e164}`);
  };
  await claim(N.aReleasing, A, "releasing", 1);
  await claim(N.aReleased, A, "released", 2);
  await claim(N.aActiveClaim, A, "active", 3);
  await claim(N.aForeignClaim, B, "active", 4); // provoked: an inconsistent ledger row
  const grid = JSON.stringify({ premium: { outbound_campaigns: true } });
  await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('plan_features', ${grid})`);
  await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number) VALUES
    (${CAMP_A}, ${A}, 'Mock campaign', 'draft', '')`);
  g.__campgateDials = [];
  g.__campgateLiftForceOff = true;

  const as = (u: string) => {
    g.__campgateSession = { user: { id: u, email: `${u}@example.test` } };
  };
  const ctx = (cid: string) => ({ params: Promise.resolve({ id: cid }) });
  const req = (path: string, method: string, body?: unknown, qs = "") =>
    new NextRequest(`${BASE}${path}${qs}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  const read = async (p: Promise<Response> | Response): Promise<Res> => {
    const res = await p;
    const text = await res.text();
    return { status: res.status, text, body: text ? JSON.parse(text) : null };
  };
  const stored = async (cid: string) =>
    String((await rows(sql`SELECT from_number FROM campaigns WHERE id = ${cid}`))[0]?.from_number);
  const patch = (fromNumber: unknown, qs = "") =>
    read(R.one.PATCH(req(`/api/dashboard/campaigns/${CAMP_A}`, "PATCH", { fromNumber }, qs), ctx(CAMP_A)));
  const REFUSED = { error: "from_number_not_owned" };

  // ── 1. THE FINDING: PATCH with another account's number ────────────────
  as(A);
  const foreign = await patch(N.b);
  assert.equal(await stored(CAMP_A), "", "another account's number must never be stored");
  assert.equal(foreign.status, 400, `PATCH with another account's number → 400 (got ${foreign.status})`);
  assert.deepEqual(foreign.body, REFUSED);
  console.log("  ok PATCH with another account's number → 400 from_number_not_owned, nothing written");

  // From here on the fix's module exists (main fails above, before importing it).
  const F = await import("../../lib/campaigns/from-number");
  const { alertAdmins } = await import("../../lib/alerts");
  const realIsOwned = F.fromNumberDeps.isOwned;
  const realAlert = F.fromNumberDeps.alert;
  // Ownership queries: counted to prove one query in every case (no oracle).
  let ownershipQueries = 0;
  F.fromNumberDeps.isOwned = async (...args) => {
    ownershipQueries++;
    return realIsOwned(...args);
  };
  // The REAL alert (its dedup ledger included), with fake recipients/senders.
  const sent: Array<{ subject: string; body: string }> = [];
  const alertKeys: string[] = [];
  F.fromNumberDeps.alert = (args) => {
    alertKeys.push(args.key);
    assert.equal(args.dedupMs, DAY_MS, "one alert per campaign per day");
    return alertAdmins(args, {
      emailRecipients: async () => ["ops@example.test"],
      whatsappRecipients: async () => [],
      sendEmail: async (_to, msg) => {
        sent.push(msg);
        return { ok: true };
      },
      sendWhatsApp: async () => false,
    });
  };

  // ── 2. No oracle ────────────────────────────────────────────────────────
  ownershipQueries = 0;
  const aB = await patch(N.b);
  const qB = ownershipQueries;
  ownershipQueries = 0;
  const aNobody = await patch(N.nobody);
  const qNobody = ownershipQueries;
  assert.equal(aB.status, aNobody.status);
  assert.equal(aB.text, aNobody.text, "byte-identical refusal for another account's number and nobody's number");
  assert.equal(qB, 1);
  assert.equal(qNobody, 1, "the same single ownership query in both cases");
  assert.equal(await stored(CAMP_A), "");
  console.log(`  ok no oracle: both refusals byte-identical (${aB.text}), 1 ownership query each`);

  // ── 3. Own / clear / released ───────────────────────────────────────────
  assert.equal((await patch(N.aOther)).status, 200);
  assert.equal(await stored(CAMP_A), N.aOther, "own number stored");
  assert.equal((await patch(`  ${N.aOldest}  `)).status, 200);
  assert.equal(await stored(CAMP_A), N.aOldest, "own number stored trimmed");
  assert.equal((await patch(N.aActiveClaim)).status, 200, "own number behind an ACTIVE connector claim is owned");
  assert.equal((await patch("")).status, 200);
  assert.equal(await stored(CAMP_A), "", '"" clears (the default caller id)');
  console.log('  ok own number stored (trimmed), active-claim number owned, "" clears');
  for (const [label, n] of [
    ["being released", N.aReleasing],
    ["released", N.aReleased],
    ["claimed by another account", N.aForeignClaim],
  ] as const) {
    await R.one.PATCH(req(`/api/dashboard/campaigns/${CAMP_A}`, "PATCH", { fromNumber: N.aOther }), ctx(CAMP_A));
    const r = await patch(n);
    assert.equal(r.status, 400, `${label} → 400`);
    assert.equal(r.text, aB.text, `${label}: the same body`);
    assert.equal(await stored(CAMP_A), N.aOther, `${label}: nothing written`);
  }
  console.log("  ok being released / released / claimed by another account → 400, nothing written");
  // An unchanged re-send of the stored value is not re-checked (the workspace
  // sends the whole draft on every save): a number released since stays saveable.
  await db.execute(sql`UPDATE campaigns SET from_number = ${N.aReleasing} WHERE id = ${CAMP_A}`); // provoked: released after save
  assert.equal((await read(R.one.PATCH(req(`/api/dashboard/campaigns/${CAMP_A}`, "PATCH", { name: "Renamed", fromNumber: N.aReleasing }), ctx(CAMP_A)))).status, 200);
  await db.execute(sql`UPDATE campaigns SET from_number = '' WHERE id = ${CAMP_A}`);
  console.log("  ok an unchanged re-send is not refused (dial-time re-check covers it)");

  // ── 4. Create ───────────────────────────────────────────────────────────
  const countA = async () => Number((await rows(sql`SELECT count(*)::int AS n FROM campaigns WHERE user_id = ${A}`))[0].n);
  const before = await countA();
  const create = (fromNumber: unknown, qs = "") =>
    read(R.list.POST(req("/api/dashboard/campaigns", "POST", { name: "Mock new", fromNumber }, qs)));
  const cB = await create(N.b);
  const cNobody = await create(N.nobody);
  assert.equal(cB.status, 400);
  assert.equal(cB.text, aB.text, "create: same refusal body");
  assert.equal(cNobody.text, cB.text, "create: no oracle");
  assert.equal(await countA(), before, "create refused: no row written");
  const cOwn = await create(N.aOther);
  assert.equal(cOwn.status, 201);
  assert.equal((cOwn.body as { campaign: { fromNumber: string } }).campaign.fromNumber, N.aOther);
  const cEmpty = await create("");
  assert.equal((cEmpty.body as { campaign: { fromNumber: string } }).campaign.fromNumber, "");
  console.log("  ok create: foreign / nobody's → same 400, no row; own → stored; \"\" → default");

  // ── 5. Admin acting via ?asUserId ───────────────────────────────────────
  as(ADMIN);
  const qs = `?asUserId=${A}`;
  const adm = await patch(N.admin, qs);
  assert.equal(adm.status, 400, "admin's own number on account A → refused");
  assert.equal(adm.text, aB.text);
  assert.equal((await create(N.admin, qs)).status, 400);
  assert.equal(await countA(), before + 2);
  assert.equal((await patch(N.aOther, qs)).status, 200, "A's number via an admin → OK");
  assert.equal(await stored(CAMP_A), N.aOther);
  console.log("  ok admin via ?asUserId: checked against the TARGET account (admin's own number refused, A's accepted)");

  // ── 6. Test call ────────────────────────────────────────────────────────
  const testCall = () =>
    read(R.testCall.POST(req(`/api/dashboard/campaigns/${CAMP_A}/test-call`, "POST", { phoneNumber: "+15550309001" }), ctx(CAMP_A)));
  as(A);
  g.__campgateDials = [];
  assert.equal((await testCall()).status, 200);
  assert.equal(g.__campgateDials![0].fromNumber, N.aOther, "owned stored number handed to the dial");
  await db.execute(sql`UPDATE campaigns SET from_number = ${N.b} WHERE id = ${CAMP_A}`); // provoked: a legacy non-owned value
  g.__campgateDials = [];
  alertKeys.length = 0;
  sent.length = 0;
  assert.equal((await testCall()).status, 200);
  assert.equal(g.__campgateDials!.length, 1);
  assert.equal(g.__campgateDials![0].fromNumber, N.aOldest, "non-owned stored number → the account's default caller id");
  assert.deepEqual(alertKeys, [`campaign_from_number_not_owned:${CAMP_A}`]);
  assert.equal(sent.length, 1);
  assert.ok(!sent[0].body.includes(N.b) && !sent[0].subject.includes(N.b), "the alert never names the number");
  console.log("  ok test call: non-owned stored number → default caller id + 1 alert (no number in it)");
  // Fail-open: the check throws → the default caller id, never the unchecked one.
  F.fromNumberDeps.isOwned = async () => {
    throw new Error("mock ownership failure");
  };
  g.__campgateDials = [];
  assert.equal((await testCall()).status, 200);
  assert.equal(g.__campgateDials![0].fromNumber, N.aOldest, "fail-open: default caller id");
  F.fromNumberDeps.isOwned = realIsOwned;
  console.log("  ok test call fail-open: the check throws → default caller id");

  // ── 7. Dispatcher tick ──────────────────────────────────────────────────
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const open = JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24, respectDnc: false });
  await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window) VALUES
    (${CAMP_RUN}, ${A}, 'Mock running', 'running', ${N.aOther}, 5, ${open}::jsonb),
    (${CAMP_OWN}, ${A}, 'Mock running own', 'running', ${N.aOldest}, 5, ${open}::jsonb)`);
  const queue = async (cid: string, n: number) => {
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name) VALUES
      (${cid}, ${A}, ${`+155503080${String(n).padStart(2, "0")}`}, 'Mock Contact')`);
  };
  await queue(CAMP_RUN, 1);
  await queue(CAMP_OWN, 2);
  // Released after the campaign was saved (the row goes, as releaseClaim does).
  await db.execute(sql`DELETE FROM phone_numbers WHERE phone_number = ${N.aOther}`); // provoked: number released since save
  g.__campgateDials = [];
  alertKeys.length = 0;
  sent.length = 0;
  const dry = await dispatchDueJobs(10, "cron", { env: { CAMPAIGN_DISPATCH: "dry" } });
  assert.equal(g.__campgateDials!.length, 0, "dry: nothing dialled");
  assert.equal(alertKeys.length, 0, "dry: no check, no alert");
  assert.equal((dry as { mode?: string }).mode, "dry");
  const on = await dispatchDueJobs(10, "cron", { env: { CAMPAIGN_DISPATCH: "on" } });
  assert.equal(on.dialed, 2);
  const byCampaign = (cid: string) => g.__campgateDials!.filter((d) => d.campaignId === cid);
  assert.equal(byCampaign(CAMP_RUN).length, 1);
  assert.equal(byCampaign(CAMP_RUN)[0].fromNumber, undefined, "number released since save → default caller id");
  assert.equal(byCampaign(CAMP_OWN)[0].fromNumber, N.aOldest, "owned number handed over unchanged");
  assert.deepEqual(alertKeys, [`campaign_from_number_not_owned:${CAMP_RUN}`]);
  assert.equal(sent.length, 1);
  // A second tick the same day: dialled the same way, the alert is not re-sent.
  await queue(CAMP_RUN, 3);
  await dispatchDueJobs(10, "cron", { env: { CAMPAIGN_DISPATCH: "on" } });
  assert.equal(byCampaign(CAMP_RUN).length, 2);
  assert.equal(byCampaign(CAMP_RUN)[1].fromNumber, undefined);
  assert.equal(sent.length, 1, "one alert per campaign per day");
  const ev = await rows(sql`SELECT metadata FROM events WHERE event = 'campaign_caller_id_fallback'`);
  assert.ok(ev.length >= 1);
  assert.ok(!JSON.stringify(ev).includes(N.aOther), "the event never names the number");
  console.log("  ok dispatcher: dry dials nothing; on → released number dialled with the default caller id, owned one unchanged, 1 alert/campaign/day");
  // ── 8. The campaign's owner, not the contact's account ─────────────────
  await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window) VALUES
    (${CAMP_MIX}, ${A}, 'Mock running mixed', 'running', ${N.b}, 5, ${open}::jsonb)`); // provoked: a caller id only B owns
  await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name) VALUES
    (${CAMP_MIX}, ${B}, '+15550308090', 'Mock Contact')`); // provoked: contact user_id (B) ≠ campaign owner (A)
  alertKeys.length = 0;
  sent.length = 0;
  await dispatchDueJobs(10, "cron", { env: { CAMPAIGN_DISPATCH: "on" } });
  assert.equal(byCampaign(CAMP_MIX).length, 1);
  assert.equal(byCampaign(CAMP_MIX)[0].userId, B, "the provoked contact row is the one dialled");
  assert.equal(byCampaign(CAMP_MIX)[0].fromNumber, undefined, "B's number on A's campaign → default caller id, even for a contact row of B");
  assert.deepEqual(alertKeys, [`campaign_from_number_not_owned:${CAMP_MIX}`]);
  assert.equal(sent.length, 1);
  console.log("  ok dispatcher: checked against the campaign's owner, not the contact's account (provoked mismatch → default caller id + alert)");

  // Fail-open in the dispatcher.
  F.fromNumberDeps.isOwned = async () => {
    throw new Error("mock ownership failure");
  };
  await queue(CAMP_OWN, 4);
  const n0 = byCampaign(CAMP_OWN).length;
  await dispatchDueJobs(10, "cron", { env: { CAMPAIGN_DISPATCH: "on" } });
  assert.equal(byCampaign(CAMP_OWN).length, n0 + 1);
  assert.equal(byCampaign(CAMP_OWN)[n0].fromNumber, undefined, "fail-open: default caller id, never the unchecked one");
  F.fromNumberDeps.isOwned = realIsOwned;
  F.fromNumberDeps.alert = realAlert;
  console.log("  ok dispatcher fail-open: the check throws → default caller id");

  console.log("ALL CAMPAIGN FROM-NUMBER DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
