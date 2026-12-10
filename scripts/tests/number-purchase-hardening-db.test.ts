// Number purchase hardening against a THROWAWAY Postgres, through the real
// code (lib/connectors/numbers.ts claimNumber over the FAKE Twilio / LiveKit
// modules, lib/admin-impersonate.ts resolveScopeUserId):
//   (c) ?asUserId= across sites (the probe commit showed both directions
//       ALLOWED): an admin acts on a user of its OWN site;
//       a user of another site → forbidden (the non-admin refusal's shape);
//       a non-admin is refused as before; no asUserId / its own id → itself;
//   (a) the DB step fails after the trunk add and the trunk removal fails:
//       the claim still fails (502), the number is still released, and ONE
//       admin-only event connector_number_trunk_remove_failed is logged
//       (a reason class, never the number);
//   (b) the trunk add hangs: the claim answers 409 claim_in_progress within
//       the timeout, the claim is "unknown" (not "pending"), nothing is
//       persisted or released; the add's late completion changes nothing; the
//       cleanup then settles it (the number attached to its connector).
// Provoked DB states (declared): users / agent_configs / connectors rows
// inserted directly (an admin per site, tenants per site, two numberless
// connectors); the claim's attach step forced to fail in (a)
// (claimAttachDeps.attach); the cleanup run with a clock 10 min ahead in (b).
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

const ADMIN_R = id(0xa1); // admin, reception
const ADMIN_V = id(0xa2); // admin, vox
const USER_R = id(0xb1); // user, reception
const USER_V = id(0xb2); // user, vox
const R1 = id(0xc1); // active vox: (a) the trunk removal fails
const R2 = id(0xc2); // active vox: (b) the trunk add hangs
const CONN1 = id(0xd1);
const CONN2 = id(0xd2);

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { resolveScopeUserId } = await import("../../lib/admin-impersonate");
  const { claimNumber, claimAttachDeps, claimTimeouts, runConnectorNumberCleanup } = await import("../../lib/connectors/numbers");
  const { EVENT_CLASSES } = await import("../../lib/event-classes");
  const { numberClaimDeps } = await import("../../lib/connectors/number-claims");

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
    [ADMIN_R, "admin", "reception"],
    [ADMIN_V, "admin", "vox"],
    [USER_R, "user", "reception"],
    [USER_V, "user", "vox"],
    [R1, "user", "vox"],
    [R2, "user", "vox"],
  ] as const) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale, site, products)
      VALUES (${uid}, ${`${uid.slice(-4)}@number-hardening.example.test`}, 'x', ${role}, 'premium', 'active', 'monthly', ${paidUntil}, true, 'fr', ${site},
              '{"base":"connect","addons":["reception_multi","sales"]}'::jsonb)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${uid}, 'mock', '', 'fr')`);
  }
  for (const [cid, uid] of [
    [CONN1, R1],
    [CONN2, R2],
  ] as const) {
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode) VALUES (${cid}, ${uid}, 'Bot', 'https://bot.example.com/hook', 'lead')`);
  }

  // ── (c) ?asUserId= across sites ────────────────────────────────────────
  const scope = (sessionUserId: string, asUserId: string | null) => resolveScopeUserId({ sessionUserId, asUserId });
  assert.deepEqual(await scope(USER_R, null), { userId: USER_R }, "no asUserId → the session's own account");
  assert.deepEqual(await scope(ADMIN_R, ADMIN_R), { userId: ADMIN_R }, "its own id → itself");
  assert.deepEqual(await scope(ADMIN_R, USER_R), { userId: USER_R }, "a reception admin acts on a reception user");
  assert.deepEqual(await scope(ADMIN_V, USER_V), { userId: USER_V }, "a vox admin acts on a vox user");
  assert.deepEqual(await scope(USER_R, USER_V), { forbidden: true }, "a non-admin is refused (unchanged)");
  assert.deepEqual(await scope(USER_V, USER_R), { forbidden: true }, "a non-admin is refused (unchanged)");
  assert.deepEqual(await scope(ADMIN_R, USER_V), { forbidden: true }, "a reception admin on a VOX user → forbidden");
  assert.deepEqual(await scope(ADMIN_V, USER_R), { forbidden: true }, "a vox admin on a RECEPTION user → forbidden");
  assert.deepEqual(await scope(ADMIN_R, ADMIN_V), { forbidden: true }, "another site's admin row → forbidden too");
  assert.deepEqual(await scope(ADMIN_R, id(0xeee)), { userId: id(0xeee) }, "a target with no row: returned as is (unchanged)");
  assert.deepEqual(await scope(USER_R, "not-a-uuid"), { forbidden: true }, "a non-admin with a malformed id: refused, no DB error");
  assert.deepEqual(await scope(ADMIN_R, "not-a-uuid"), { userId: "not-a-uuid" }, "an admin with a malformed id: as before (no DB error here)");
  console.log("ok: (c) an admin's ?asUserId= stays on its own site (other site → forbidden)");

  const actor = (uid: string) => ({ userId: uid, sessionIsAdmin: false, viaAsUserId: false });

  // ── (a) the trunk removal fails after a failed DB step ─────────────────
  fake.calls.length = 0;
  const realAttach = claimAttachDeps.attach;
  claimAttachDeps.attach = async () => false;
  fake.fail.removeFromTrunk = true;
  const ra = await claimNumber(actor(R1), "twilio", { e164: IL(1), country: "IL", idempotencyKey: key(1), connectorId: CONN1 });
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
    { claimId: ca.id, connectorId: CONN1, provider: "twilio", reason: "error" },
    "the claim, its connector, the provider and a reason class: never the number nor the message",
  );
  assert.ok(!JSON.stringify(removeEvents[0]).includes(IL(1).slice(1)) && !removeEvents[0].message.includes("fake livekit"), "no number, no provider message");
  assert.equal(EVENT_CLASSES.connector_number_trunk_remove_failed, "admin", "admin-only");
  assert.equal((await eventsNamed("connector_number_rollback")).length, 1, "the rollback event as before");
  console.log("ok: (a) a failed trunk removal → one admin-only event (reason class, no number); still 502, released, failed");

  // ── (b) the trunk add hangs ────────────────────────────────────────────
  fake.calls.length = 0;
  fake.fail.hangAddToTrunk = true;
  claimTimeouts.trunkAddMs = 100;
  const call = claimNumber(actor(R2), "twilio", { e164: IL(2), country: "IL", idempotencyKey: key(2), connectorId: CONN2 });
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
  const again = await claimNumber(actor(R2), "twilio", { e164: IL(2), country: "IL", idempotencyKey: key(2), connectorId: CONN2 });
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
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
