// Number purchase hardening against a THROWAWAY Postgres, through the real
// code (lib/connectors/numbers.ts claimNumber and the cleanup, over the FAKE
// Twilio / LiveKit modules):
//   (a) the DB step fails after the trunk add and the trunk removal fails:
//       the claim still fails (502), the number is still released, and ONE
//       admin-only event connector_number_trunk_remove_failed is logged
//       (a reason class, never the number);
//   (a2) case C with the trunk removal HANGING: bounded, the same event
//       (where "claim", reason "timeout"), still released, still 502;
//   (b) the trunk add hangs: the claim answers 409 claim_in_progress within
//       the timeout, the claim is "unknown" (not "pending"), nothing is
//       persisted or released; the add's late completion changes nothing; the
//       cleanup then settles it (the number attached to its connector);
//   (d) the cleanup's reconcile of an "unknown" claim it cannot attach: its
//       trunk removal failing → the same event (where "reconcile"); its
//       trunk removal hanging → bounded, the same event (reason "timeout");
//       either way the reconcile carries on (released, claim failed).
// Provoked DB states (declared): users / agent_configs / connectors rows
// inserted directly (two numberless connectors; two connectors inserted
// already soft-deleted for (d)); two "unknown" claims inserted directly for
// (d), with the matching numbers put in the fake Twilio account; the claim's
// attach step forced to fail in (a) (claimAttachDeps.attach); the cleanup
// run with a clock 10 min ahead in (b) and (d).
// Plain `npm test` skips it. Run it with:  bash scripts/number-purchase-hardening-db.sh
// Only a 127.0.0.1/localhost URL; DATABASE_URL never read from the shell.
// Mock data only (example.test, +97235559…).

import assert from "node:assert/strict";

import { fakeState } from "./fixtures/connector-numbers/fake-state";

const url = process.env.NUMBER_HARDENING_DB_TEST_URL;
if (!url) {
  console.log("skip: number purchase hardening DB part (no NUMBER_HARDENING_DB_TEST_URL — see scripts/number-purchase-hardening-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|PRODUCT_ORDERS|^CONNECTORS_WRITE$|^CONNECTOR_NUMBERS$|SECRETS_KEY|TAMARAVOX/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorNumbersHooks?: boolean }).__connectorNumbersHooks) throw new Error("module hooks missing: run through scripts/number-purchase-hardening-db.sh");
process.env.DATABASE_URL = url;
process.env.CONNECTOR_NUMBER_DAILY_CAP = "1000";
// A mock key: the claim needs propose's offer token, signed under a key derived from SECRETS_KEY (fixtures/connector-numbers/offer.ts).
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mocktest";

// Nothing leaves the process.
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;

const fake = fakeState();
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const key = (n: number) => `00000000-0000-4000-a000-${n.toString(16).padStart(12, "0")}`;
const IL = (n: number) => `+97235559${String(n).padStart(3, "0")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const R1 = id(0xc1); // active vox: (a) the trunk removal fails
const R2 = id(0xc2); // active vox: (b) the trunk add hangs
const CONN1 = id(0xd1);
const CONN2 = id(0xd2);
const R3 = id(0xc3); // active vox: (d) the reconcile's trunk removal fails
const R4 = id(0xc4); // active vox: (d) the reconcile's trunk removal hangs
const CONN3 = id(0xd3); // soft-deleted: the unknown claim cannot be attached
const CONN4 = id(0xd4);
const CLAIM3 = id(0xe3);
const CLAIM4 = id(0xe4);
const R5 = id(0xc5); // active vox: (a2) case C, the claim's trunk removal hangs
const CONN5 = id(0xd5);

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { claimNumber, claimAttachDeps, claimTimeouts, runConnectorNumberCleanup } = await import("../../lib/connectors/numbers");
  const { EVENT_CLASSES } = await import("../../lib/event-classes");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");
  const { offerFor } = await import("./fixtures/connector-numbers/offer");

  const alerts: string[] = [];
  numberClaimDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const claimOf = async (uid: string) =>
    (await rows<{ id: string; status: string; twilio_sid: string; released_at: Date | null; phone_number_id: string | null }>(
      sql`SELECT id, status, twilio_sid, released_at, phone_number_id FROM connector_number_claims WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 1`,
    ))[0];
  const numbersOf = async (uid: string) => (await rows<{ id: string }>(sql`SELECT id FROM phone_numbers WHERE user_id = ${uid}`)).length;
  const connNumber = async (cid: string) => (await rows<{ p: string | null }>(sql`SELECT phone_number_id AS p FROM connectors WHERE id = ${cid}`))[0].p;
  const eventsNamed = (name: string) =>
    rows<{ user_id: string | null; message: string; metadata: Record<string, unknown> }>(sql`SELECT user_id, message, metadata FROM events WHERE event = ${name}`);

  // ── Seed (mock only) ───────────────────────────────────────────────────
  const paidUntil = new Date(Date.now() + 10 * 86400_000).toISOString();
  for (const [uid, role, site] of [
    [R1, "user", "vox"],
    [R2, "user", "vox"],
    [R3, "user", "vox"],
    [R4, "user", "vox"],
    [R5, "user", "vox"],
  ] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale, site, products)
      VALUES (${uid}, ${`${uid.slice(-4)}@number-hardening.example.test`}, 'x', ${role}, 'premium', 'active', 'monthly', ${paidUntil}, true, 'fr', ${site},
              '{"base":"connect","addons":["reception_multi","sales"]}'::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
  }
  for (const [cid, uid] of [
    [CONN1, R1],
    [CONN2, R2],
    [CONN5, R5],
  ] as const) {
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode) VALUES (${cid}, ${uid}, 'Bot', 'https://bot.example.com/hook', 'lead')`);
  }

  const actor = (uid: string) => ({ userId: uid, sessionIsAdmin: false, viaAsUserId: false });

  // ── (a) the trunk removal fails after a failed DB step ─────────────────
  fake.calls.length = 0;
  const realAttach = claimAttachDeps.attach;
  claimAttachDeps.attach = async () => false;
  fake.fail.removeFromTrunk = true;
  const ra = await claimNumber(actor(R1), "twilio", { e164: IL(1), country: "IL", idempotencyKey: key(1), connectorId: CONN1, offerToken: offerFor(R1, CONN1, IL(1)) });
  fake.fail.removeFromTrunk = false;
  claimAttachDeps.attach = realAttach;
  assert.deepEqual([ra.status, ra.body], [502, { error: "purchase_failed" }], "the answer is unchanged: 502 purchase_failed");
  assert.deepEqual(
    fake.calls.map((c) => c.split(" ")[0]),
    ["purchase", "trunk+", "trunk-", "release"],
    "bought → trunked → removal tried (failed) → released",
  );
  const ca = await claimOf(R1);
  assert.equal(ca.status, "failed", "the claim still goes failed");
  assert.ok(ca.twilio_sid && ca.released_at, "released (SID + released_at)");
  assert.equal(await numbersOf(R1), 0, "no phone_numbers row");
  await sleep(300); // the event is fire-and-forget
  const removeEvents = await eventsNamed("connector_number_trunk_remove_failed");
  assert.equal(removeEvents.length, 1, "ONE event for the failed trunk removal");
  assert.equal(removeEvents[0].user_id, R1);
  assert.deepEqual(
    removeEvents[0].metadata,
    { claimId: ca.id, connectorId: CONN1, provider: "twilio", where: "claim", reason: "error" },
    "the claim, its connector, the provider and a reason class: never the number nor the message",
  );
  assert.ok(!JSON.stringify(removeEvents[0]).includes(IL(1).slice(1)) && !removeEvents[0].message.includes("fake livekit"), "no number, no provider message");
  assert.equal(EVENT_CLASSES.connector_number_trunk_remove_failed, "admin", "admin-only");
  assert.equal((await eventsNamed("connector_number_rollback")).length, 1, "the rollback event as before");
  console.log("ok: (a) a failed trunk removal → one admin-only event (reason class, no number); still 502, released, failed");

  // ── (a2) case C: the claim's trunk removal hangs ───────────────────────
  fake.calls.length = 0;
  claimAttachDeps.attach = async () => false;
  fake.fail.hangRemoveFromTrunk = true;
  claimTimeouts.trunkRemoveMs = 100;
  const callC = claimNumber(actor(R5), "twilio", { e164: IL(5), country: "IL", idempotencyKey: key(5), connectorId: CONN5, offerToken: offerFor(R5, CONN5, IL(5)) });
  const firstC = await Promise.race([callC.then(() => "returned" as const), sleep(1500).then(() => "hung" as const)]);
  assert.equal(firstC, "returned", "the claim answers past the removal's bound");
  const rc = await callC;
  claimAttachDeps.attach = realAttach;
  claimTimeouts.trunkRemoveMs = 15_000;
  assert.deepEqual([rc.status, rc.body], [502, { error: "purchase_failed" }], "today's answer: 502 purchase_failed");
  assert.deepEqual(fake.calls.map((c) => c.split(" ")[0]), ["purchase", "trunk+", "trunk-", "release"], "removal abandoned at the bound, then released");
  const c5 = await claimOf(R5);
  assert.ok(c5.status === "failed" && c5.released_at, "the claim failed + released");
  await sleep(300);
  const ev5 = (await eventsNamed("connector_number_trunk_remove_failed")).filter((e) => e.metadata.claimId === c5.id);
  assert.equal(ev5.length, 1);
  assert.deepEqual(ev5[0].metadata, { claimId: c5.id, connectorId: CONN5, provider: "twilio", where: "claim", reason: "timeout" });
  fake.fail.hangRemoveFromTrunk = false;
  fake.finishTrunkRemove?.();
  await sleep(100);
  assert.equal((await eventsNamed("connector_number_trunk_remove_failed")).filter((e) => e.metadata.claimId === c5.id).length, 1, "the late removal adds nothing");
  console.log("ok: (a2) case C: a hung trunk removal → bounded, one event (where claim, reason timeout), released, 502 as before");

  // ── (b) the trunk add hangs ────────────────────────────────────────────
  fake.calls.length = 0;
  fake.fail.hangAddToTrunk = true;
  claimTimeouts.trunkAddMs = 100;
  const call = claimNumber(actor(R2), "twilio", { e164: IL(2), country: "IL", idempotencyKey: key(2), connectorId: CONN2, offerToken: offerFor(R2, CONN2, IL(2)) });
  const first = await Promise.race([call.then(() => "returned" as const), sleep(1500).then(() => "hung" as const)]);
  assert.equal(first, "returned", "the claim answers at the trunk add's timeout");
  const rb = await call;
  assert.deepEqual([rb.status, rb.body], [409, { error: "claim_in_progress" }], "today's in-progress answer");
  const cb = await claimOf(R2);
  assert.equal(cb.status, "unknown", "the claim is unknown, not pending");
  assert.equal(await numbersOf(R2), 0, "nothing persisted");
  assert.equal(await connNumber(CONN2), null, "the connector stays numberless");
  assert.deepEqual(fake.calls.map((c) => c.split(" ")[0]), ["purchase", "trunk+"], "nothing removed, nothing released");
  const timeoutEvents = await eventsNamed("connector_number_trunk_add_timeout");
  assert.equal(timeoutEvents.length, 1);
  assert.deepEqual(timeoutEvents[0].metadata, { claimId: cb.id, connectorId: CONN2, provider: "twilio", timeoutMs: 100 });
  assert.equal(EVENT_CLASSES.connector_number_trunk_add_timeout, "admin", "admin-only");
  // The late completion: no second act.
  fake.fail.hangAddToTrunk = false;
  fake.finishTrunkAdd?.();
  await sleep(300);
  assert.deepEqual(fake.calls.map((c) => c.split(" ").slice(0, 2).join(" ")), ["purchase +97235559002", "trunk+ +97235559002", "trunk+ late"], "the late add finished on its own");
  assert.equal((await claimOf(R2)).status, "unknown", "the late add changes nothing");
  assert.equal(await numbersOf(R2), 0);
  assert.equal(await connNumber(CONN2), null);
  // The same key again → still in progress, no second purchase.
  const again = await claimNumber(actor(R2), "twilio", { e164: IL(2), country: "IL", idempotencyKey: key(2), connectorId: CONN2, offerToken: offerFor(R2, CONN2, IL(2)) });
  assert.deepEqual([again.status, again.body], [409, { error: "claim_in_progress" }]);
  assert.equal(fake.calls.filter((c) => c.startsWith("purchase")).length, 1, "no second purchase");
  // The cleanup (5 min later): the number found by its friendly name → attached.
  claimTimeouts.trunkAddMs = 15_000;
  const summary = await runConnectorNumberCleanup(new Date(Date.now() + 10 * 60_000));
  assert.equal(summary.unknownAttached, 1, "the cleanup settles it: attached");
  const settled = await claimOf(R2);
  assert.equal(settled.status, "active");
  assert.equal(await connNumber(CONN2), settled.phone_number_id, "the connector numbered");
  assert.ok(alerts.includes(`connector_number_reconciled:${cb.id}`), "the reconcile alert");
  console.log("ok: (b) a hung trunk add → 409 claim_in_progress at the timeout, claim unknown, the late add does nothing, the cleanup attaches it");

  // ── (d) the reconcile's trunk removal ──────────────────────────────────
  // Two "unknown" claims whose connector is gone: the cleanup finds each
  // number at the provider, cannot attach it → trunk removal, then release.
  for (const [cid, uid, claimId, n] of [
    [CONN3, R3, CLAIM3, 3],
    [CONN4, R4, CLAIM4, 4],
  ] as const) {
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, deleted_at) VALUES (${cid}, ${uid}, 'Bot', 'https://bot.example.com/hook', 'lead', now())`);
    await db.execute(sql`INSERT INTO connector_number_claims (id, user_id, site, idempotency_key, connector_id, e164, country_code, provider, status)
      VALUES (${claimId}, ${uid}, 'vox', ${key(n)}, ${cid}, ${IL(n)}, 'IL', 'twilio', 'unknown')`);
    (fake.owned ??= []).push({ sid: `PNmockrec${n}`, phoneNumber: IL(n), friendlyName: `connector claim ${claimId}` });
  }
  const reconcileEvents = async (claimId: string) =>
    (await eventsNamed("connector_number_trunk_remove_failed")).filter((e) => e.metadata.claimId === claimId);
  const later = () => new Date(Date.now() + 10 * 60_000);

  // (d1) the removal fails.
  await db.execute(sql`UPDATE connector_number_claims SET status = 'failed' WHERE id = ${CLAIM4}`); // parked: (d2) below
  fake.calls.length = 0;
  fake.fail.removeFromTrunk = true;
  const s1 = await runConnectorNumberCleanup(later());
  fake.fail.removeFromTrunk = false;
  assert.equal(s1.unknownReleased, 1, "not attachable → released");
  assert.deepEqual(fake.calls.filter((c) => !c.startsWith("list")), [`trunk+ ${IL(3)}`, `trunk- ${IL(3)}`, "release PNmockrec3"], "trunk add, not attachable, removal tried (failed), then released");
  const c3 = (await rows<{ status: string; released_at: Date | null }>(sql`SELECT status, released_at FROM connector_number_claims WHERE id = ${CLAIM3}`))[0];
  assert.ok(c3.status === "failed" && c3.released_at, "the claim failed + released, as today");
  await sleep(300); // fire-and-forget
  const ev3 = await reconcileEvents(CLAIM3);
  assert.equal(ev3.length, 1, "ONE event for the reconcile's failed trunk removal");
  assert.equal(ev3[0].user_id, R3);
  assert.deepEqual(ev3[0].metadata, { claimId: CLAIM3, connectorId: CONN3, provider: "twilio", where: "reconcile", reason: "error" }, "a reason class, never the number");
  assert.ok(!JSON.stringify(ev3[0]).includes(IL(3).slice(1)), "no number");
  console.log("ok: (d1) the reconcile's failed trunk removal → one admin-only event (where reconcile); released as before");

  // (d2) the removal hangs.
  await db.execute(sql`UPDATE connector_number_claims SET status = 'unknown' WHERE id = ${CLAIM4}`);
  fake.calls.length = 0;
  fake.fail.hangRemoveFromTrunk = true;
  claimTimeouts.trunkRemoveMs = 100;
  const cleanup = runConnectorNumberCleanup(later());
  const firstD = await Promise.race([cleanup.then(() => "returned" as const), sleep(1500).then(() => "hung" as const)]);
  assert.equal(firstD, "returned", "the cleanup carries on past the removal's timeout");
  const s2 = await cleanup;
  assert.equal(s2.unknownReleased, 1, "released, as before");
  assert.deepEqual(fake.calls.filter((c) => !c.startsWith("list")), [`trunk+ ${IL(4)}`, `trunk- ${IL(4)}`, "release PNmockrec4"], "removal abandoned at the timeout, then released");
  const c4 = (await rows<{ status: string; released_at: Date | null }>(sql`SELECT status, released_at FROM connector_number_claims WHERE id = ${CLAIM4}`))[0];
  assert.ok(c4.status === "failed" && c4.released_at, "the claim failed + released");
  await sleep(300);
  const ev4 = await reconcileEvents(CLAIM4);
  assert.equal(ev4.length, 1);
  assert.deepEqual(ev4[0].metadata, { claimId: CLAIM4, connectorId: CONN4, provider: "twilio", where: "reconcile", reason: "timeout" });
  // The late completion: nothing more.
  fake.fail.hangRemoveFromTrunk = false;
  fake.finishTrunkRemove?.();
  await sleep(100);
  assert.deepEqual(fake.calls.filter((c) => !c.startsWith("list")), [`trunk+ ${IL(4)}`, `trunk- ${IL(4)}`, "release PNmockrec4", `trunk- late ${IL(4)}`], "the late removal finished on its own");
  assert.equal((await reconcileEvents(CLAIM4)).length, 1, "no second event");
  claimTimeouts.trunkRemoveMs = 15_000;
  console.log("ok: (d2) a hung trunk removal in the reconcile → bounded, one event (reason timeout), released as before");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
