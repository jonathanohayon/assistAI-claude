// Deleting an account gives its numbers back, once the deletion is certain
// (lib/release-user.ts fullyDeleteUser). Against a THROWAWAY Postgres, through
// the REAL POST /api/dashboard/delete-account (a session for the account, the
// real handler) and the REAL hourly cron GET /api/cron/connector-numbers,
// CONNECTOR_NUMBERS=on over the FAKE Twilio / LiveKit modules
// (scripts/tests/fixtures/connector-numbers: they record calls, can fail,
// never a request). The connector numbers are bought through the real claim route.
//   a. a connector number: released, then off the trunk, both once the users
//      row is GONE; its row kept, naming nobody;
//   b. the release failing: 200 all the same, the row stays "releasing", one
//      alert naming the row; the cron releases it;
//   c. an older number (phone_numbers only): the same, and the daily purchase
//      cap does not count it;
//   d. the deletion undone at its last step or at its commit, both kinds of
//      number: nothing called, nothing changed, 500 deletion_undone, still
//      signed in; the connection lost at the commit: not "undone";
//   e. a stop between the commit and the release: the cron does it;
//   f. two deletions at once: one release; a number added during a deletion
//      is refused;
//   g. a deletion during a purchase: the number bought is given back;
//   h. the number held by another account meanwhile: same reference → never
//      released, one alert; same number, another reference → its trunk entry
//      stays, also when it is bought during the release;
//   i. no row names a deleted account; the rows go once settled, after 24 h.
// Provoked DB states (declared): none written around the routes except the
// seed (users / agent_configs rows, and for c one phone_numbers row inserted
// directly: an onboarding number, which no route of this suite buys); the same
// for d to h; numbers pushed into the fake provider account; mock triggers (d);
// created_at moved back (i).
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
const UNDONE = id(0xda4); // d
const STOPPED = id(0xda5); // e
const TWICE = id(0xda6); // f
const BUYING = id(0xda7); // g
const OTHER = id(0xda8); // h: the account that holds the number afterwards
const GONE1 = id(0xda9); // h
const GONE2 = id(0xdaa); // h
const GONE3 = id(0xdac); // h
const GONE4 = id(0xdaf); // h
const GONE5 = id(0xdba); // h
const CUT1 = id(0xdbb); // d
const CUT2 = id(0xdbc); // d
const LOST = id(0xdab); // d: the connection lost at the commit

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
  const byId = async (claimId: string) =>
    (
      await rows<{ status: string; twilio_sid: string; phone_number_id: string | null; released_at: Date | null; user_id: string; idempotency_key: string }>(
        sql`SELECT status, twilio_sid, phone_number_id, released_at, user_id, idempotency_key FROM connector_number_claims WHERE id = ${claimId}`,
      )
    )[0]!;
  const bySid = async (sid: string) => rows<{ id: string; status: string; user_id: string }>(sql`SELECT id, status, user_id FROM connector_number_claims WHERE twilio_sid = ${sid} ORDER BY created_at`);
  /** An older number: the phone_numbers row and the provider's, no claim. */
  const older = async (uid: string, e164: string, sid: string) => {
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, label, twilio_sid, country_code, created_at) VALUES (${uid}, ${e164}, 'Accueil', ${sid}, 'IL', now() - interval '40 days')`);
    (fake.owned ??= []).push({ sid, phoneNumber: e164, friendlyName: "mock" });
  };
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
    [UNDONE, "vox", "trialing"],
    [STOPPED, "vox", "trialing"],
    [TWICE, "vox", "trialing"],
    [BUYING, "vox", "trialing"],
    [OTHER, "reception", "active"],
    [GONE1, "reception", "active"],
    [GONE2, "reception", "active"],
    [GONE3, "reception", "active"],
    [GONE4, "reception", "active"],
    [GONE5, "reception", "active"],
    [CUT1, "reception", "active"],
    [CUT2, "reception", "active"],
    [LOST, "reception", "active"],
  ] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, trial_ends_at, email_verified, locale, site, products)
      VALUES (${uid}, ${mail(uid)}, 'x', 'user', 'premium', ${status}, 'monthly', ${paidUntil}, ${status === "trialing" ? trialEnds : null}, true, 'fr', ${site}, '{"base":"reception_multi","addons":["connect"]}'::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
  }

  // ── a. An active claimed connector number → released once the row is gone ──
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
    [`release ${claimA.twilio_sid} users=gone`, `trunk- ${IL(901)} users=gone`],
    "the provider release, then the LiveKit removal, both once the users row is gone",
  );
  const callsA = fake.calls.slice(callsBefore);
  assert.deepEqual(callsA, [`release ${claimA.twilio_sid}`, `trunk- ${IL(901)}`], `exactly one release + one trunk removal at the fakes (${callsA})`);
  assert.ok(!(fake.owned ?? []).some((n) => n.sid === claimA.twilio_sid), "the provider no longer holds it");
  const afterA = await byId(claimA.id);
  assert.equal((await claimsOf(VOX)).length, 0, "no row names the account");
  assert.notEqual(afterA.user_id, VOX);
  assert.ok(!afterA.idempotency_key.includes(key(1)), "nor its key");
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
  console.log("ok: a. deleting a vox account gives its connector number back once the account is gone; its row names nobody; 200");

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
  assert.deepEqual(order, [`release ${claimB.twilio_sid} users=gone`], "tried once the account is gone; the line is left while the release fails");
  const afterB = await byId(claimB.id);
  assert.equal((await claimsOf(VOXF)).length, 0, "no row names the account");
  assert.equal(afterB.status, "releasing", "the claim stays releasing (retriable): it outlives the account");
  assert.equal(afterB.twilio_sid, claimB.twilio_sid, "the SID kept on the claim row");
  assert.equal(afterB.phone_number_id, null, "its phone_numbers row cascaded away (set null)");
  assert.equal(afterB.released_at, null);
  assert.equal(alerts.length, 1, `ONE admin alert (${JSON.stringify(alerts)})`);
  assert.equal(alerts[0].key, `connector_number_release_failed:${claimB.id}`);
  assert.ok(alerts[0].body.includes(claimB.id), "the alert names the claim id");
  const alertText = `${alerts[0].subject}\n${alerts[0].body}`;
  for (const pii of [mail(VOXF), mail(VOXF).split("@")[0], "@", VOXF, IL(902), afterB.user_id]) {
    assert.ok(!alertText.includes(pii), `the alert carries no customer e-mail / id (${pii})`);
  }
  assert.equal((delB.body.twilio as Json).failedCount, 1, "the summary reports the failure");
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
  const retriedB = await byId(claimB.id);
  assert.equal(retriedB.status, "released", "the claim released by the cron, from the claim row alone");
  assert.ok(retriedB.released_at, "released_at set");
  assert.ok(!(fake.owned ?? []).some((n) => n.sid === claimB.twilio_sid), "the provider no longer holds it");
  assert.equal(alerts.length, 1, "no new alert on the successful retry");
  const again = await cron();
  assert.equal(again.body.released, 0, "a re-run releases nothing more");
  console.log("ok: b. the hourly connector-numbers cron, the account gone, releases the claim (provider + LiveKit) from the claim row alone");

  // ── c. An older number only ────────────────────────────────────────────
  watched = RECEP;
  order.length = 0;
  const { countRecentPurchases } = await import("../../lib/connectors/number-cap");
  const LEGACY_SID = "PNmockdelacct0003";
  await older(RECEP, IL(903), LEGACY_SID);
  await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, label) VALUES (${RECEP}, ${IL(904)}, 'Mapped by hand')`);
  as(RECEP);
  const cap = await countRecentPurchases(db as never);
  const delC = await deleteAccount(RECEP);
  assert.equal(delC.status, 200, JSON.stringify(delC.body));
  assert.deepEqual(order, [`release ${LEGACY_SID} users=gone`, `trunk- ${IL(903)} users=gone`], "given back once the account is gone; the one without a reference is left alone");
  assert.deepEqual(delC.body.twilio, { releasedCount: 1, failedCount: 0, errors: [] });
  const recC = await bySid(LEGACY_SID);
  assert.deepEqual(recC.map((r) => r.status), ["released"]);
  assert.notEqual(recC[0].user_id, RECEP);
  assert.equal(await countRecentPurchases(db as never), cap, "the daily purchase cap does not count it");
  assert.equal(await userExists(RECEP), false);
  assert.equal(await countOf("phone_numbers", RECEP), 0);
  assert.equal(alerts.length, 1, "no alert");
  console.log("ok: c. an older number is given back once the account is gone, and does not count as a purchase");

  // ── d. The deletion undone: nothing is given back ──────────────────────
  watched = null;
  as(UNDONE);
  const cD = await draft(4);
  assert.equal((await claim(cD, IL(905), 4)).status, 201);
  await older(UNDONE, IL(906), "PNmockdelacct0906");
  const picture = async (uid: string) =>
    JSON.stringify([
      await rows(sql`SELECT * FROM connector_number_claims WHERE user_id = ${uid} ORDER BY id`),
      await rows(sql`SELECT * FROM phone_numbers WHERE user_id = ${uid} ORDER BY id`),
      await rows(sql`SELECT * FROM connectors WHERE user_id = ${uid} ORDER BY id`),
      await rows(sql`SELECT count(*)::int AS n FROM connector_number_claims`),
    ]);
  const before = await picture(UNDONE);
  await db.execute(sql.raw(`
    CREATE FUNCTION mock_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'mock' USING ERRCODE = '23514'; END $$;
    CREATE FUNCTION mock_going_away() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'mock' USING ERRCODE = '57P01'; END $$;
    CREATE FUNCTION mock_wait() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1.5); RETURN OLD; END $$;
    CREATE FUNCTION mock_cut() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_terminate_backend(pg_backend_pid()); RETURN NULL; END $$;`));
  const outs = g.__delacctSignOuts;
  for (const [what, trigger] of [
    ["the last step", "CREATE TRIGGER mock_undo BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION mock_refuse()"],
    ["the commit", "CREATE CONSTRAINT TRIGGER mock_undo AFTER DELETE ON users DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION mock_refuse()"],
  ] as const) {
    await db.execute(sql.raw(trigger));
    callsBefore = fake.calls.length;
    const undone = await deleteAccount(UNDONE);
    await db.execute(sql.raw("DROP TRIGGER mock_undo ON users"));
    assert.deepEqual([undone.status, undone.body], [500, { error: "deletion_undone" }], what);
    assert.deepEqual(fake.calls.slice(callsBefore), [], `${what}: nothing called at the provider`);
    assert.equal(await picture(UNDONE), before, `${what}: the numbers, the claims and the agent are as before`);
    assert.equal(await userExists(UNDONE), true);
  }
  assert.equal(g.__delacctSignOuts, outs, "still signed in");
  await older(LOST, IL(907), "PNmockdelacct0907");
  as(LOST);
  callsBefore = fake.calls.length;
  for (const end of ["mock_cut", "mock_going_away"]) {
    await db.execute(sql.raw(`CREATE CONSTRAINT TRIGGER mock_undo AFTER DELETE ON users DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${end}()`));
    await assert.rejects(deleteAccount(LOST), (e: Error) => e.name !== "DeletionUndoneError", `${end}: the server gone at the commit: nobody knows, never "undone"`);
    await db.execute(sql.raw("DROP TRIGGER mock_undo ON users"));
  }
  assert.deepEqual(fake.calls.slice(callsBefore), []);
  // Committed, then the socket fails: codes that look like Postgres's, or not.
  const session = (db as unknown as { session: { transaction: (...x: unknown[]) => Promise<unknown> } }).session;
  const realTransaction = session.transaction;
  for (const [uid, n, code] of [[CUT1, 921, "EPIPE"], [CUT2, 922, "ECONNRESET"]] as const) {
    await older(uid, IL(n), `PNmockdelacct0${n}`);
    as(uid);
    session.transaction = async (...a) => {
      await realTransaction.apply(session, a);
      throw Object.assign(new Error("mock: write"), { code });
    };
    await assert.rejects(deleteAccount(uid), (e: Error) => e.name !== "DeletionUndoneError", `${code} after the commit: never "undone"`);
    session.transaction = realTransaction;
    assert.equal(await userExists(uid), false);
  }
  assert.equal((await cron()).status, 200);
  assert.deepEqual(fake.calls.slice(callsBefore).filter((c) => c.startsWith("release ")).sort(), ["release PNmockdelacct0921", "release PNmockdelacct0922"], "the hourly cleanup gives their numbers back");
  as(UNDONE);
  callsBefore = fake.calls.length;
  assert.equal((await deleteAccount(UNDONE)).status, 200, "the next try goes through");
  assert.equal(fake.calls.slice(callsBefore).filter((c) => c.startsWith("release")).length, 2, "both numbers given back, once each");
  console.log("ok: d. a deletion undone at its last step or at its commit gives nothing back and changes nothing; the next try does");

  // ── e. A stop between the commit and the release ───────────────────────
  as(STOPPED);
  const cE = await draft(5);
  assert.equal((await claim(cE, IL(908), 5)).status, 201);
  const [claimE] = await claimsOf(STOPPED);
  const { recordDeletedAccountNumbers } = await import("../../lib/connectors/number-claims");
  callsBefore = fake.calls.length;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM users WHERE id = ${STOPPED} FOR UPDATE`);
    assert.deepEqual(await recordDeletedAccountNumbers(tx, STOPPED), [claimE.id]);
    await tx.execute(sql`DELETE FROM users WHERE id = ${STOPPED}`);
  });
  assert.deepEqual(fake.calls.slice(callsBefore), []);
  assert.equal((await cron()).body.released, 1);
  assert.deepEqual(fake.calls.slice(callsBefore), [`release ${claimE.twilio_sid}`, `trunk- ${IL(908)}`]);
  assert.equal((await byId(claimE.id)).status, "released");
  console.log("ok: e. a stop between the commit and the release: the hourly cron gives the number back");

  // ── f. Two deletions at once ───────────────────────────────────────────
  await older(TWICE, IL(909), "PNmockdelacct0909");
  as(TWICE);
  callsBefore = fake.calls.length;
  const both = await Promise.all([deleteAccount(TWICE), deleteAccount(TWICE)]);
  assert.ok(both.every((r) => r.status === 200 || r.status === 404), JSON.stringify(both));
  assert.deepEqual(fake.calls.slice(callsBefore), ["release PNmockdelacct0909", `trunk- ${IL(909)}`], "given back once");
  console.log("ok: f. two deletions at once: the number given back once");

  await older(LOST, IL(914), "PNmockdelacct0914");
  as(LOST);
  await db.execute(sql.raw("CREATE TRIGGER mock_slow AFTER UPDATE ON connector_number_claims FOR EACH ROW EXECUTE FUNCTION mock_wait()"));
  const slow = deleteAccount(LOST);
  for (let i = 0; i < 200 && !(await rows(sql`SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep'`)).length; i++) await new Promise((r) => setTimeout(r, 10));
  await assert.rejects(older(LOST, IL(915), "PNmockdelacct0915"), "a number added while the account is being deleted is refused, not lost");
  assert.equal((await slow).status, 200);
  await db.execute(sql.raw("DROP TRIGGER mock_slow ON connector_number_claims"));
  console.log("ok: f. a number added during a deletion is refused, never lost");

  // ── g. A deletion during a purchase ────────────────────────────────────
  as(BUYING);
  const cG = await draft(7);
  const plain = numberClaimDeps.provider;
  let during: { status: number } | undefined;
  numberClaimDeps.provider = async (kind) => {
    const p = await plain(kind);
    return {
      ...p,
      purchase: async (o) => {
        const bought = await p.purchase(o);
        during ??= await deleteAccount(BUYING);
        return bought;
      },
    };
  };
  callsBefore = fake.calls.length;
  const late = await claim(cG, IL(910), 7);
  numberClaimDeps.provider = plain;
  assert.equal(during?.status, 200, "the deletion goes through");
  assert.notEqual(late.status, 201, "the purchase does not");
  assert.equal(await userExists(BUYING), false);
  assert.ok(!(fake.owned ?? []).some((n) => n.phoneNumber === IL(910)), "the number bought is given back");
  assert.equal((await claimsOf(BUYING)).length, 0, "no row names the account");
  console.log("ok: g. a deletion during a purchase: the number bought is given back");

  // ── h. The number held by another account meanwhile ────────────────────
  for (const [uid, e164, sid, otherSid, called, alerted] of [
    [GONE1, IL(911), "PNmockdelacct0911", "PNmockdelacct0911", [], 1],
    [GONE2, IL(912), "PNmockdelacct0912", "PNmockdelacct9999", ["release PNmockdelacct0912"], 0],
  ] as const) {
    await older(uid, e164, sid);
    as(uid);
    fake.fail.release = true;
    assert.equal((await deleteAccount(uid)).status, 200);
    fake.fail.release = false;
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, label, twilio_sid, country_code) VALUES (${OTHER}, ${e164}, 'Theirs', ${otherSid}, 'IL')`);
    callsBefore = fake.calls.length;
    const had: number = alerts.length;
    assert.equal((await cron()).status, 200);
    assert.deepEqual(fake.calls.slice(callsBefore), called, `${sid} / ${otherSid}`);
    assert.equal((await bySid(sid)).length, 0, "closed, and its row gone (the number is older than 24 h)");
    assert.equal(alerts.length - had, alerted, "an alert when nothing was released");
    if (alerted) assert.ok(alerts.at(-1)!.key.startsWith("connector_number_kept:") && !alerts.at(-1)!.body.includes(e164));
  }
  // A row already closed never hides a number still held; a reference that is not Twilio's is told, not called released.
  const closed = async (uid: string, e164: string, sid: string, status: string, released: boolean) =>
    db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, created_at, released_at, phone_number_id)
      VALUES (${uid}, 'reception', ${`closed-${sid}`}, ${e164}, 'IL', 'twilio', ${sid}, ${status}, now() - interval '30 days', ${released ? sql`now() - interval '20 days'` : sql`NULL`}, (SELECT id FROM phone_numbers WHERE phone_number = ${e164}))`);
  for (const [n, sid] of [[916, "PNmockdelacct0916"], [917, "PNmockdelacct0917"], [918, "PNmockdelacct0918"], [919, "mock-elsewhere-0919"]] as const) await older(GONE4, IL(n), sid);
  await closed(GONE4, IL(916), "PNmockdelacct0916", "released", true);
  await closed(GONE4, IL(917), "PNmockdelacct0917", "failed", true);
  await closed(id(0xdfd), IL(918), "PNmockdelacct0918", "released", true);
  as(GONE4);
  callsBefore = fake.calls.length;
  const toldBefore = alerts.length;
  assert.equal((await deleteAccount(GONE4)).status, 200);
  assert.deepEqual(
    fake.calls.slice(callsBefore).filter((l) => l.startsWith("release ")).sort(),
    ["release PNmockdelacct0916", "release PNmockdelacct0917", "release PNmockdelacct0918"],
    "a closed row, ours or not, does not hide a number still held",
  );
  assert.equal(alerts.length - toldBefore, 1, "one alert, for the reference that is not Twilio's");
  assert.match(alerts.at(-1)!.subject, /not a Twilio reference/);
  assert.ok(alerts.at(-1)!.body.includes("mock-elsewhere-0919") && !alerts.at(-1)!.body.includes(IL(919)));
  console.log("ok: h. a closed row hides no number; a reference that is not Twilio's is told");

  await older(GONE5, IL(920), "PNmockdelacct0920");
  await closed(id(0xdfc), IL(920), "PNmockdelacct0920", "active", false);
  as(GONE5);
  callsBefore = fake.calls.length;
  const toldActive = alerts.length;
  assert.equal((await deleteAccount(GONE5)).status, 200);
  assert.deepEqual([fake.calls.slice(callsBefore), alerts.length - toldActive], [[], 1], "another account's live claim on it: kept, and told");
  await db.execute(sql`DELETE FROM connector_number_claims WHERE user_id = ${id(0xdfc)}`);

  // Bought by the other account while ours is being released.
  await older(GONE3, IL(913), "PNmockdelacct0913");
  as(GONE3);
  const usual = numberClaimDeps.provider;
  numberClaimDeps.provider = async (kind) => {
    const p = await usual(kind);
    return {
      ...p,
      release: async (sid) => {
        await p.release(sid);
        await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status) VALUES (${OTHER}, 'reception', 'theirs', ${IL(913)}, 'IL', 'twilio', 'pending')`);
      },
    };
  };
  callsBefore = fake.calls.length;
  assert.equal((await deleteAccount(GONE3)).status, 200);
  numberClaimDeps.provider = usual;
  assert.deepEqual(fake.calls.slice(callsBefore), ["release PNmockdelacct0913"], "a purchase in flight keeps the line");
  await db.execute(sql`DELETE FROM connector_number_claims WHERE idempotency_key = 'theirs'`);

  const told = alerts.length;
  assert.equal((await cron()).status, 200);
  assert.equal(alerts.length, told, "told once, not at every run");
  assert.equal(await countOf("phone_numbers", OTHER), 2, "the other account keeps both");
  console.log("ok: h. a number another account holds is never released, nor taken off the trunk");

  // ── i. The rows go once settled ────────────────────────────────────────
  const deletedRows = async () => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM connector_number_claims WHERE idempotency_key LIKE 'deleted-%'`))[0].n;
  const kept = await deletedRows();
  assert.ok(kept >= 4, `presence: rows of deleted accounts (${kept})`);
  assert.equal((await cron()).body.recordsRemoved, 0, "under 24 h: kept, the daily purchase cap counts them");
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, created_at)
    VALUES (${id(0xdff)}, 'vox', 'someone-else', ${IL(990)}, 'IL', 'twilio', 'PNmockother', 'released', now() - interval '3 days')`);
  await db.execute(sql`UPDATE connector_number_claims SET created_at = now() - interval '25 hours' WHERE idempotency_key LIKE 'deleted-%'`);
  await db.execute(sql`UPDATE connector_number_claims SET status = 'releasing', released_at = NULL WHERE id = ${claimA.id}`);
  await db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, created_at)
    VALUES (${id(0xdfe)}, 'vox', 'deleted-mock', ${IL(991)}, 'IL', 'twilio', 'PNmockunreleased', 'failed', now() - interval '3 days')`);
  fake.fail.release = true;
  const swept = await cron();
  fake.fail.release = false;
  assert.equal(swept.body.recordsRemoved, kept - 1, "every settled row, not the one still to release");
  assert.equal((await byId(claimA.id)).status, "releasing");
  assert.equal((await bySid("PNmockother")).length, 1, "a row no deletion wrote is not touched");
  assert.deepEqual((await bySid("PNmockunreleased")).map((r) => r.status), ["failed"], "a failed purchase still to release is kept");
  assert.equal((await cron()).body.recordsRemoved, 2, "both released, then removed");
  assert.equal(await deletedRows(), 0);
  console.log("ok: i. the rows of deleted accounts go once nothing is left to release, after 24 h");

  assert.deepEqual(network, [], "no network request");
  console.log("ok: no network request");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
