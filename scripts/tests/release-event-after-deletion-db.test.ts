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
//      alert names the claim id AND the number, never the account;
//   2. the provider succeeding (next run) → a connector_number_released row
//      the same way (user_id NULL, { claimId, accountId }), the claim released;
//   3. a LIVE account's release in the same run → user_id = the account, no
//      accountId in the metadata (unchanged);
//   4. no "[logger] failed" line in the whole run.
// Provoked DB states (declared): claim rows inserted directly in "releasing";
// two users rows deleted directly (the account deletion itself is another
// suite's business).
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
const E164 = { [GONE_FAIL]: "+97225550961", [GONE_OK]: "+97225550962", [LIVE]: "+97225550963" };
const SID = { [GONE_FAIL]: "PNmockrel61", [GONE_OK]: "PNmockrel62", [LIVE]: "PNmockrel63" };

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
  assert.ok(alert.body.includes(E164[GONE_FAIL]), "the alert names the number");
  assert.ok(!alert.body.includes(GONE_FAIL) && !alert.body.includes("@") && !alert.body.includes(SID[GONE_FAIL]), "no account id, e-mail or SID in the alert");
  console.log("ok: a deleted account's failed release → event row (user_id NULL, { claimId, accountId }) + the alert names the number");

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

  // ── 4. No swallowed insert failure ──────────────────────────────────
  assert.deepEqual(errLines.filter((l) => l.includes("[logger] failed")), [], "no [logger] failed line in the run");
  console.log("ok: no [logger] failed line in the run");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    realError(e);
    process.exit(1);
  });
