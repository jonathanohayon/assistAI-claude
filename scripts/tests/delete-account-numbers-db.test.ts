// Deleting an account releases its CONNECTOR number, and a failed release is
// still cleaned up after the account is gone (the precondition of vox's
// self-serve "Supprimer le compte"). Against a THROWAWAY Postgres, through the
// REAL POST /api/dashboard/delete-account (a session for the account, the
// real handler) and the REAL hourly cron GET /api/cron/connector-numbers,
// CONNECTOR_NUMBERS=on over the FAKE Twilio / LiveKit modules
// (scripts/tests/fixtures/connector-numbers: they record calls, can fail,
// never a request). The number is bought through the real claim route.
//   a. a vox account with an ACTIVE claimed connector number → 200; the
//      provider release and the LiveKit trunk removal were called WHILE the
//      users row still existed (the provider double checks it at each call);
//      the claim "released"; the account, its connector and its numbers gone;
//      signed out;
//   b. the provider release FAILING → the deletion still completes (200, the
//      users row gone), the claim stays "releasing", ONE admin alert naming
//      the claim and no customer e-mail; then the hourly cron, with the users
//      row GONE and the provider succeeding → the claim "released", the
//      provider release and the LiveKit removal called again;
//   c. a reception account with only a legacy phone_numbers row (no claim) →
//      the legacy release still runs (Twilio release + trunk removal), the
//      account gone (regression guard).
// Provoked DB states (declared): none written around the routes except the
// seed (users / agent_configs rows, and for c one phone_numbers row inserted
// directly: an onboarding number, which no route of this suite buys); one
// number pushed into the fake provider account (c).
// Plain `npm test` skips it. Run it with:  bash scripts/delete-account-numbers-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.
// Mock data only (example.com, +97225550…).

import assert from "node:assert/strict";
import dns from "node:dns";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.DELETE_ACCOUNT_NUMBERS_DB_TEST_URL;
if (!url) {
  console.log("skip: delete-account numbers DB part (no DELETE_ACCOUNT_NUMBERS_DB_TEST_URL — see scripts/delete-account-numbers-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|PRODUCT_ORDERS|^CONNECTORS_WRITE$|^CONNECTOR_NUMBERS$|SECRETS_KEY|TAMARAVOX|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __delacctHooks?: boolean }).__delacctHooks) throw new Error("module hooks missing: run through scripts/delete-account-numbers-db.sh");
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
const g = globalThis as { __delacctSession?: { user: { id: string; email?: string } } | null; __delacctSignOuts?: number };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const key = (n: number) => `00000000-0000-4000-a000-${n.toString(16).padStart(12, "0")}`;
const IL = (n: number) => `+97225550${String(n).padStart(3, "0")}`;
const mail = (uid: string) => `delacct-${uid.slice(-4)}@example.com`;

const VOX = id(0xda1); // a: an active claimed number, released on delete
const VOXF = id(0xda2); // b: the release failing, retried by the cron after the delete
const RECEP = id(0xda3); // c: a reception account, a legacy number only

type Json = Record<string, unknown> & { error?: string };
type Alert = { key: string; subject: string; body: string; severity?: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const claimRoute = await import("../../app/api/dashboard/connectors/numbers/claim/route");
  // The claim needs propose's offer token: these suites claim without proposing (fixtures/connector-numbers/offer.ts).
  const { offerFor } = await import("./fixtures/connector-numbers/offer");
  const collection = await import("../../app/api/dashboard/connectors/route");
  const deleteRoute = await import("../../app/api/dashboard/delete-account/route");
  const numbersCron = await import("../../app/api/cron/connector-numbers/route");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");

  const FIXED = Date.parse("2026-12-03T10:00:00Z");
  numberClaimDeps.now = () => new Date(FIXED); // a fixed instant
  // Every admin alert raised, but the purchase notice (number_purchased:<claim>, one per buy).
  const alerts: Alert[] = [];
  const purchaseNotices: string[] = [];
  numberClaimDeps.alert = (async (a: Alert) => {
    if (a.key.startsWith("number_purchased:")) purchaseNotices.push(a.key);
    else alerts.push({ key: a.key, subject: a.subject, body: a.body, severity: a.severity });
    return true;
  }) as never;

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const userExists = async (uid: string) => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM users WHERE id = ${uid}`))[0].n === 1;

  // The provider the claim release goes through (the real Twilio provider over
  // the fake modules), wrapped: each release / trunk removal records whether
  // the account's users row still existed at that moment.
  let watched: string | null = null;
  const order: string[] = [];
  const realProvider = numberClaimDeps.provider;
  numberClaimDeps.provider = async (kind) => {
    const p = await realProvider(kind);
    return {
      ...p,
      search: (o) => p.search(o),
      purchase: (o) => p.purchase(o),
      listOwned: (o) => p.listOwned(o),
      addToTrunk: (e) => p.addToTrunk(e),
      release: async (sid) => {
        if (watched) order.push(`release ${sid} users=${(await userExists(watched)) ? "present" : "gone"}`);
        return p.release(sid);
      },
      removeFromTrunk: async (e164) => {
        if (watched) order.push(`trunk- ${e164} users=${(await userExists(watched)) ? "present" : "gone"}`);
        return p.removeFromTrunk(e164);
      },
    };
  };

  const as = (uid: string) => {
    g.__delacctSession = { user: { id: uid, email: mail(uid) } };
  };
  const res = async (r: Response) => {
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : null) as Json };
  };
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
  const claim = async (connectorId: string, e164: string, k: number) =>
    res(
      await claimRoute.POST(
        new NextRequest("http://localhost/api/dashboard/connectors/numbers/claim", {
          method: "POST",
          body: JSON.stringify({ e164, country: "IL", idempotencyKey: key(k), connectorId, offerToken: offerFor(g.__delacctSession!.user.id, connectorId, e164) }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  const deleteAccount = async (uid: string) =>
    res(
      await deleteRoute.POST(
        new NextRequest("http://localhost/api/dashboard/delete-account", {
          method: "POST",
          body: JSON.stringify({ confirmEmail: mail(uid).toUpperCase() }),
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  const cron = async () =>
    res(await numbersCron.GET(new NextRequest("http://localhost/api/cron/connector-numbers", { headers: { "x-internal-secret": "mock-internal-secret" } })));
  const claimsOf = (uid: string) =>
    rows<{ id: string; status: string; twilio_sid: string; e164: string; phone_number_id: string | null; released_at: Date | null }>(
      sql`SELECT id, status, twilio_sid, e164, phone_number_id, released_at FROM connector_number_claims WHERE user_id = ${uid} ORDER BY created_at, id`,
    );
  const countOf = async (table: "connectors" | "phone_numbers" | "agent_configs", uid: string) =>
    (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM ${sql.raw(table)} WHERE user_id = ${uid}`))[0].n;

  // ── Seed (mock only) ───────────────────────────────────────────────────
  // Fixed instants, far ahead: the trials are running whenever this runs.
  const paidUntil = "2099-01-10T00:00:00Z";
  const trialEnds = "2099-01-05T00:00:00Z";
  for (const [uid, site, status] of [
    [VOX, "vox", "trialing"],
    [VOXF, "vox", "trialing"],
    [RECEP, "reception", "active"],
  ] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, trial_ends_at, email_verified, locale, site, products)
      VALUES (${uid}, ${mail(uid)}, 'x', 'user', 'premium', ${status}, 'monthly', ${paidUntil}, ${status === "trialing" ? trialEnds : null}, true, 'fr', ${site}, '{"base":"reception_multi","addons":["connect"]}'::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
  }

  // ── a. An active claimed connector number → released BEFORE the row goes ──
  as(VOX);
  const cA = await draft(1);
  const bought = await claim(cA, IL(901), 1);
  assert.equal(bought.status, 201, `the vox trial buys its connector number (${JSON.stringify(bought.body)})`);
  const [claimA] = await claimsOf(VOX);
  assert.equal(claimA.status, "active");
  assert.ok(claimA.twilio_sid.startsWith("PNfake"), "a provider SID");
  assert.equal(await countOf("phone_numbers", VOX), 1);
  assert.ok((fake.owned ?? []).some((n) => n.sid === claimA.twilio_sid), "the fake provider holds it");

  watched = VOX;
  order.length = 0;
  let callsBefore = fake.calls.length;
  const signOuts = g.__delacctSignOuts ?? 0;
  const delA = await deleteAccount(VOX);
  assert.equal(delA.status, 200, `delete-account → 200 (${JSON.stringify(delA.body)})`);
  assert.equal(delA.body.ok, true);
  assert.deepEqual(
    order,
    [`release ${claimA.twilio_sid} users=present`, `trunk- ${IL(901)} users=present`],
    "the provider release, then the LiveKit removal, both while the users row still existed",
  );
  const callsA = fake.calls.slice(callsBefore);
  assert.deepEqual(callsA, [`release ${claimA.twilio_sid}`, `trunk- ${IL(901)}`], `exactly one release + one trunk removal at the fakes (${callsA})`);
  assert.ok(!(fake.owned ?? []).some((n) => n.sid === claimA.twilio_sid), "the provider no longer holds it");
  const [afterA] = await claimsOf(VOX);
  assert.equal(afterA.status, "released", "the claim released");
  assert.ok(afterA.released_at, "released_at set");
  assert.equal(await userExists(VOX), false, "the users row gone");
  assert.deepEqual(
    [await countOf("connectors", VOX), await countOf("phone_numbers", VOX), await countOf("agent_configs", VOX)],
    [0, 0, 0],
    "its connector, numbers and config gone",
  );
  assert.equal(g.__delacctSignOuts, signOuts + 1, "signed out");
  assert.equal(alerts.length, 0, "no alert on a clean release");
  console.log("ok: a. deleting a vox account releases its connector number (provider + LiveKit) BEFORE the users row goes; claim released; account gone; 200");

  // ── b. The release failing → still deleted; the cron retries without the account ──
  as(VOXF);
  const cB = await draft(2);
  assert.equal((await claim(cB, IL(902), 2)).status, 201);
  const [claimB] = await claimsOf(VOXF);
  assert.equal(claimB.status, "active");

  watched = VOXF;
  order.length = 0;
  fake.fail.release = true;
  callsBefore = fake.calls.length;
  const delB = await deleteAccount(VOXF);
  assert.equal(delB.status, 200, `the deletion still completes (${JSON.stringify(delB.body)})`);
  assert.equal(await userExists(VOXF), false, "the users row gone");
  assert.deepEqual([await countOf("connectors", VOXF), await countOf("phone_numbers", VOXF)], [0, 0], "its connector and numbers rows gone");
  assert.equal(order[0], `release ${claimB.twilio_sid} users=present`, `the claim release was attempted while the row existed (${order})`);
  const [afterB] = await claimsOf(VOXF);
  assert.equal(afterB.status, "releasing", "the claim stays releasing (retriable): it outlives the account");
  assert.equal(afterB.twilio_sid, claimB.twilio_sid, "the SID kept on the claim row");
  assert.equal(afterB.phone_number_id, null, "its phone_numbers row cascaded away (set null)");
  assert.equal(afterB.released_at, null);
  assert.equal(alerts.length, 1, `ONE admin alert (${JSON.stringify(alerts)})`);
  assert.equal(alerts[0].key, `connector_number_release_failed:${claimB.id}`);
  assert.ok(alerts[0].body.includes(claimB.id), "the alert names the claim id");
  const alertText = `${alerts[0].subject}\n${alerts[0].body}`;
  for (const pii of [mail(VOXF), mail(VOXF).split("@")[0], "@", VOXF]) {
    assert.ok(!alertText.includes(pii), `the alert carries no customer e-mail / id (${pii})`);
  }
  // The legacy step (releaseAllTwilioNumbersFor) also tried the same SID: the
  // claim's phone_numbers row is only deleted on a SUCCESSFUL claim release.
  assert.deepEqual(
    fake.calls.slice(callsBefore).filter((c) => c.startsWith("release")),
    [`release ${claimB.twilio_sid}`, `release ${claimB.twilio_sid}`],
    "the claim path, then the legacy path, both failing",
  );
  assert.equal((delB.body.twilio as Json).failedCount, 1, "the legacy summary reports the failure");
  console.log("ok: b. the release failing → the account still deleted (200), the claim releasing, ONE alert naming the claim and no customer e-mail");

  fake.fail.release = false;
  order.length = 0;
  callsBefore = fake.calls.length;
  const run = await cron();
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.released, 1, `the cron released one claim (${JSON.stringify(run.body)})`);
  assert.equal(run.body.releaseFailed, 0);
  assert.deepEqual(order, [`release ${claimB.twilio_sid} users=gone`, `trunk- ${IL(902)} users=gone`], "the retry ran with the users row GONE");
  assert.deepEqual(fake.calls.slice(callsBefore), [`release ${claimB.twilio_sid}`, `trunk- ${IL(902)}`], "provider release + LiveKit removal");
  const [retriedB] = await claimsOf(VOXF);
  assert.equal(retriedB.status, "released", "the claim released by the cron, from the claim row alone");
  assert.ok(retriedB.released_at, "released_at set");
  assert.ok(!(fake.owned ?? []).some((n) => n.sid === claimB.twilio_sid), "the provider no longer holds it");
  assert.equal(alerts.length, 1, "no new alert on the successful retry");
  const again = await cron();
  assert.equal(again.body.released, 0, "a re-run releases nothing more");
  console.log("ok: b. the hourly connector-numbers cron, the account gone, releases the claim (provider + LiveKit) from the claim row alone");

  // ── c. A reception account with a legacy number only → unchanged ───────
  watched = null;
  const LEGACY_SID = "PNmockdelacct0003";
  await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, label, twilio_sid, country_code) VALUES (${RECEP}, ${IL(903)}, 'Accueil', ${LEGACY_SID}, 'IL')`);
  (fake.owned ??= []).push({ sid: LEGACY_SID, phoneNumber: IL(903), friendlyName: "mock reception" });
  as(RECEP);
  callsBefore = fake.calls.length;
  const delC = await deleteAccount(RECEP);
  assert.equal(delC.status, 200, JSON.stringify(delC.body));
  assert.deepEqual(fake.calls.slice(callsBefore), [`release ${LEGACY_SID}`, `trunk- ${IL(903)}`], "the legacy release: Twilio release + trunk removal");
  assert.deepEqual(delC.body.twilio, { releasedCount: 1, failedCount: 0, errors: [] }, "the legacy summary");
  assert.equal((await claimsOf(RECEP)).length, 0, "no claim involved");
  assert.equal(await userExists(RECEP), false, "the account gone");
  assert.equal(await countOf("phone_numbers", RECEP), 0);
  assert.equal(alerts.length, 1, "no alert");
  console.log("ok: c. a reception account with a legacy number only: releaseAllTwilioNumbersFor still releases it (Twilio + trunk), account gone");

  assert.deepEqual(network, [], "no network request");
  console.log("ok: no network request");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
