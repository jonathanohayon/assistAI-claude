// The audit event of a connector number release retried by the hourly
// cleanup AFTER its account was deleted (lib/connectors/number-claims.ts
// releaseClaim). The claim rows outlive the account; events.user_id is a
// foreign key to users, so logging with the deleted account's id failed and
// logEvent swallowed it (the row lost, stdout only). Against a THROWAWAY
// Postgres, through the real connector-numbers cron route, over the FAKE
// Twilio / LiveKit modules (scripts/tests/fixtures/connector-numbers):
//   0. the premise: an events row naming a deleted account is refused (FK);
//   1. a "releasing" claim whose users row is GONE, the provider release
//      failing → a connector_number_release_failed row with user_id NULL and
//      metadata { claimId, accountId }; the claim stays releasing; the admin
//      alert names the claim id and the provider's reference, never the account;
//   2. the provider succeeding (next run) → a connector_number_released row
//      the same way (user_id NULL, { claimId, accountId }), the claim released;
//   3. a LIVE account's release in the same run → user_id = the account, no
//      accountId in the metadata (unchanged);
//   4. EVERY other claim event of the cleanup path goes through the same
//      helper (claimEventUserId), one behavioural check per path, a deleted
//      account (user_id NULL + { claimId, accountId }) next to a live one
//      (user_id = the account, no accountId):
//        retryFailedRelease: connector_number_release_failed / _released;
//        cleanupLog: connector_number_pending_unknown, _unknown_nothing,
//          _unknown_released; reconcileUnknownClaim: _lookup_failed;
//        live only (unreachable for a deleted account: they need its
//          phone_numbers row or its connector, both cascade-deleted with it):
//          _pending_settled, _release_queued, _unknown_attached;
//   5. no "[logger] failed" line in the whole run.
// Provoked DB states (declared): claim rows inserted directly (releasing,
// failed with a SID, pending, unknown, active) with created_at moved back
// (past the cleanup's delays); phone_numbers and connectors rows inserted
// directly; users rows deleted directly (the account deletion itself is
// another suite's business); numbers pushed into the fake provider account.
// Plain `npm test` skips it. Run it with:  bash scripts/release-event-after-deletion-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.
// Mock data only (example.test, +97225550…).

import assert from "node:assert/strict";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.RELEASE_EVENT_DB_TEST_URL;
if (!url) {
  console.log("skip: release event after deletion DB part (no RELEASE_EVENT_DB_TEST_URL — see scripts/release-event-after-deletion-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|SECRETS_KEY|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __connectorNumbersHooks?: boolean }).__connectorNumbersHooks) throw new Error("module hooks missing: run through scripts/release-event-after-deletion-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";

globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;

// Every console.error line of the run (the logger's swallowed insert failure prints "[logger] failed").
const errLines: string[] = [];
const realError = console.error;
console.error = (...args: unknown[]) => {
  errLines.push(args.map(String).join(" "));
  realError(...args);
};

const fake = fakeState();
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const GONE_FAIL = id(0xe1); // deleted; its release fails once, then succeeds
const GONE_OK = id(0xe2); // deleted; its release succeeds
const LIVE = id(0xe3); // still exists
const E164: Record<string, string> = { [GONE_FAIL]: "+97225550961", [GONE_OK]: "+97225550962", [LIVE]: "+97225550963" };
const SID: Record<string, string> = { [GONE_FAIL]: "PNmockrel61", [GONE_OK]: "PNmockrel62", [LIVE]: "PNmockrel63" };
// Section 4: one deleted + one live account per path.
const GONE_R = id(0xe4); // retryFailedRelease
const LIVE_R = id(0xe5);
const GONE_P = id(0xe6); // pending → unknown → nothing
const LIVE_P = id(0xe7);
const GONE_L = id(0xe8); // unknown: lookup failing, then bought → released
const LIVE_L = id(0xe9);
const LIVE_S = id(0xea); // pending settled, active queued, unknown attached (live only)

type Sent = { key: string; subject: string; body: string };
type EventRow = { user_id: string | null; metadata: Record<string, unknown> };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const numbersCron = await import("../../app/api/cron/connector-numbers/route");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");

  const alerts: Sent[] = [];
  numberClaimDeps.now = () => new Date(Date.parse("2026-12-05T10:00:00Z"));
  numberClaimDeps.alert = async (a) => {
    alerts.push({ key: a.key, subject: a.subject, body: a.body });
    return { delivered: true } as never;
  };

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const cron = async () => {
    const r = await numbersCron.GET(new NextRequest("http://localhost/api/cron/connector-numbers", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    assert.equal(r.status, 200, "the cron answers 200");
    return (await r.json()) as Record<string, number>;
  };
  const addUser = (uid: string) =>
    db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_status, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@release-event.example.test`}, 'x', 'user', 'trialing', 'vox')`);
  const addReleasingClaim = async (uid: string) => {
    const [c] = await rows<{ id: string }>(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status)
      VALUES (${uid}, 'vox', ${`mock-key-${uid.slice(-4)}`}, ${E164[uid]}, 'IL', 'twilio', ${SID[uid]}, 'releasing') RETURNING id`);
    return c.id;
  };
  const eventsOf = (event: string, claimId: string) =>
    rows<EventRow>(sql`SELECT user_id, metadata FROM events WHERE event = ${event} AND metadata->>'claimId' = ${claimId}`);
  const statusOf = async (claimId: string) => (await rows<{ status: string }>(sql`SELECT status FROM connector_number_claims WHERE id = ${claimId}`))[0]?.status;

  for (const u of [GONE_FAIL, GONE_OK, LIVE]) await addUser(u);

  // ── 0. The premise: events.user_id refuses a deleted account ─────────
  await db.execute(sql`DELETE FROM users WHERE id = ${GONE_FAIL}`);
  await assert.rejects(
    db.execute(sql`INSERT INTO events (level, source, event, message, user_id) VALUES ('info', 'web', 'mock_premise', 'x', ${GONE_FAIL})`),
    "events.user_id is a foreign key to users: a deleted account's id is refused",
  );
  console.log("ok: the premise: an events row naming a deleted account is refused (FK)");

  // ── 1. Gone account, the provider release failing ───────────────────
  const failClaim = await addReleasingClaim(GONE_FAIL);
  fake.fail.release = true;
  const r1 = await cron();
  fake.fail.release = false;
  assert.equal(r1.releaseFailed, 1, "the cron counts one failed release");
  assert.equal(await statusOf(failClaim), "releasing", "a failed release leaves the claim releasing");
  const failed = await eventsOf("connector_number_release_failed", failClaim);
  assert.equal(failed.length, 1, "the failure event row EXISTS for a deleted account");
  assert.equal(failed[0].user_id, null, "user_id NULL (the account is gone)");
  assert.equal(failed[0].metadata.claimId, failClaim);
  assert.equal(failed[0].metadata.accountId, GONE_FAIL, "the account id is kept in the metadata");
  const alert = alerts.find((a) => a.key === `connector_number_release_failed:${failClaim}`);
  assert.ok(alert, "one release-failed admin alert");
  assert.ok(alert.body.includes(failClaim), "the alert names the claim id");
  assert.ok(alert.body.includes(SID[GONE_FAIL]), "the alert names the provider's reference");
  assert.ok(!alert.body.includes(GONE_FAIL) && !alert.body.includes("@") && !alert.body.includes(E164[GONE_FAIL]), "no account id, e-mail or whole number in the alert");
  console.log("ok: a deleted account's failed release → event row (user_id NULL, { claimId, accountId }) + the alert names the provider's reference");

  // ── 2 + 3. Next run, the provider succeeding: gone and live accounts ─
  const okClaim = await addReleasingClaim(GONE_OK);
  await db.execute(sql`DELETE FROM users WHERE id = ${GONE_OK}`);
  const liveClaim = await addReleasingClaim(LIVE);
  fake.calls.length = 0;
  const r2 = await cron();
  assert.equal(r2.released, 3, "the three releasing claims released");
  for (const u of [GONE_FAIL, GONE_OK, LIVE]) assert.ok(fake.calls.includes(`release ${SID[u]}`), `released at the (fake) provider: ${SID[u]}`);
  for (const [uid, claimId] of [
    [GONE_FAIL, failClaim],
    [GONE_OK, okClaim],
  ] as const) {
    assert.equal(await statusOf(claimId), "released");
    const ev = await eventsOf("connector_number_released", claimId);
    assert.equal(ev.length, 1, "the released event row EXISTS for a deleted account");
    assert.equal(ev[0].user_id, null, "user_id NULL");
    assert.equal(ev[0].metadata.claimId, claimId);
    assert.equal(ev[0].metadata.accountId, uid, "accountId in the metadata");
  }
  console.log("ok: a deleted account's release by the cron → connector_number_released row (user_id NULL, { claimId, accountId })");
  assert.equal(await statusOf(liveClaim), "released");
  const live = await eventsOf("connector_number_released", liveClaim);
  assert.equal(live.length, 1);
  assert.equal(live[0].user_id, LIVE, "a live account: user_id = the account (unchanged)");
  assert.ok(!("accountId" in live[0].metadata), "a live account: no accountId in the metadata (unchanged)");
  assert.deepEqual(Object.keys(live[0].metadata).sort(), ["claimId", "connectorId", "provider"], "a live account: the metadata as before");
  console.log("ok: a live account's release → event row with user_id = the account, metadata unchanged");

  // ── 4. Every other claim event of the cleanup path ─────────────────
  let seq = 0;
  const insertClaim = async (uid: string, o: { status: string; e164: string; sid?: string; ago: string; phoneNumberId?: string; connectorId?: string }) => {
    const [c] = await rows<{ id: string }>(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, phone_number_id, connector_id, created_at)
      VALUES (${uid}, 'vox', ${`mock-key-p${++seq}`}, ${o.e164}, 'IL', 'twilio', ${o.sid ?? ""}, ${o.status}, ${o.phoneNumberId ?? null}, ${o.connectorId ?? null}, now() - ${o.ago}::interval) RETURNING id`);
    return c.id;
  };
  const gone = async (event: string, claimId: string, uid: string) => {
    const ev = await eventsOf(event, claimId);
    assert.equal(ev.length, 1, `${event}: the row EXISTS for a deleted account`);
    assert.deepEqual([ev[0].user_id, ev[0].metadata.claimId, ev[0].metadata.accountId], [null, claimId, uid], `${event}: user_id NULL + { claimId, accountId }`);
  };
  const alive = async (event: string, claimId: string, uid: string) => {
    const ev = await eventsOf(event, claimId);
    assert.equal(ev.length, 1, `${event}: one row for a live account`);
    assert.equal(ev[0].user_id, uid, `${event}: user_id = the account (unchanged)`);
    assert.ok(!("accountId" in ev[0].metadata), `${event}: no accountId for a live account (unchanged)`);
  };
  for (const u of [GONE_R, LIVE_R, GONE_P, LIVE_P, GONE_L, LIVE_L, LIVE_S]) await addUser(u);

  // retryFailedRelease: a failed claim WITH a SID, never released.
  const rGone = await insertClaim(GONE_R, { status: "failed", e164: "+97225550964", sid: "PNmockrel64", ago: "1 hour" });
  const rLive = await insertClaim(LIVE_R, { status: "failed", e164: "+97225550965", sid: "PNmockrel65", ago: "1 hour" });
  await db.execute(sql`DELETE FROM users WHERE id = ${GONE_R}`);
  fake.fail.release = true;
  assert.equal((await cron()).failedRetry, 2);
  fake.fail.release = false;
  await gone("connector_number_release_failed", rGone, GONE_R);
  await alive("connector_number_release_failed", rLive, LIVE_R);
  assert.equal((await cron()).failedReleased, 2);
  await gone("connector_number_released", rGone, GONE_R);
  await alive("connector_number_released", rLive, LIVE_R);
  console.log("ok: retryFailedRelease: release_failed + released rows kept for a deleted account; a live one unchanged");

  // A crashed pending claim (no row) → unknown → looked up: nothing bought.
  const pGone = await insertClaim(GONE_P, { status: "pending", e164: "+97225550966", ago: "2 hours" });
  const pLive = await insertClaim(LIVE_P, { status: "pending", e164: "+97225550967", ago: "2 hours" });
  await db.execute(sql`DELETE FROM users WHERE id = ${GONE_P}`);
  const rp = await cron();
  assert.deepEqual([rp.failedPending, rp.unknownNothing], [2, 2]);
  for (const ev of ["connector_number_pending_unknown", "connector_number_unknown_nothing"]) {
    await gone(ev, pGone, GONE_P);
    await alive(ev, pLive, LIVE_P);
  }
  console.log("ok: cleanupLog: pending_unknown + unknown_nothing rows kept for a deleted account; a live one unchanged");

  // An unknown claim: the lookup failing, then the number found (not attachable: no connector) → released.
  const lGone = await insertClaim(GONE_L, { status: "unknown", e164: "+97225550968", ago: "10 minutes" });
  const lLive = await insertClaim(LIVE_L, { status: "unknown", e164: "+97225550969", ago: "10 minutes" });
  await db.execute(sql`DELETE FROM users WHERE id = ${GONE_L}`);
  fake.fail.list = true;
  assert.equal((await cron()).unknownRetry, 2);
  fake.fail.list = false;
  await gone("connector_number_lookup_failed", lGone, GONE_L);
  await alive("connector_number_lookup_failed", lLive, LIVE_L);
  (fake.owned ??= []).push(
    { sid: "PNmockrel68", phoneNumber: "+97225550968", friendlyName: `connector claim ${lGone}` },
    { sid: "PNmockrel69", phoneNumber: "+97225550969", friendlyName: `connector claim ${lLive}` },
  );
  assert.equal((await cron()).unknownReleased, 2);
  await gone("connector_number_unknown_released", lGone, GONE_L);
  await alive("connector_number_unknown_released", lLive, LIVE_L);
  console.log("ok: reconcileUnknownClaim: lookup_failed + unknown_released rows kept for a deleted account; a live one unchanged");

  // Live only: pending settled (its row exists), active unattached past 24 h queued, unknown attached.
  const [num] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number, label, twilio_sid, country_code)
    VALUES (${LIVE_S}, '+97225550970', 'Agent', 'PNmockrel70', 'IL') RETURNING id`);
  const [num2] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number, label, twilio_sid, country_code)
    VALUES (${LIVE_S}, '+97225550971', 'Agent', 'PNmockrel71', 'IL') RETURNING id`);
  const [conn] = await rows<{ id: string }>(sql`INSERT INTO connectors (user_id, name, url, mode, secret)
    VALUES (${LIVE_S}, 'Mock bot', 'https://agent.example.com/hook', 'lead', 'mock-secret') RETURNING id`);
  const sSettled = await insertClaim(LIVE_S, { status: "pending", e164: "+97225550970", ago: "2 hours" });
  const sQueued = await insertClaim(LIVE_S, { status: "active", e164: "+97225550971", sid: "PNmockrel71", ago: "48 hours", phoneNumberId: num2.id });
  const sAttached = await insertClaim(LIVE_S, { status: "unknown", e164: "+97225550972", ago: "10 minutes", connectorId: conn.id });
  fake.owned!.push({ sid: "PNmockrel72", phoneNumber: "+97225550972", friendlyName: `connector claim ${sAttached}` });
  const rs = await cron();
  assert.deepEqual([rs.settledPending, rs.queued, rs.unknownAttached], [1, 1, 1], JSON.stringify(rs));
  assert.equal(await statusOf(sSettled), "active");
  assert.equal((await rows<{ p: string }>(sql`SELECT phone_number_id AS p FROM connector_number_claims WHERE id = ${sSettled}`))[0].p, num.id);
  await alive("connector_number_pending_settled", sSettled, LIVE_S);
  await alive("connector_number_release_queued", sQueued, LIVE_S);
  await alive("connector_number_unknown_attached", sAttached, LIVE_S);
  console.log("ok: pending_settled, release_queued, unknown_attached (live only): user_id = the account, unchanged");

  // ── 5. No swallowed insert failure ──────────────────────────────────
  assert.deepEqual(errLines.filter((l) => l.includes("[logger] failed")), [], "no [logger] failed line in the run");
  console.log("ok: no [logger] failed line in the run");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    realError(e);
    process.exit(1);
  });
