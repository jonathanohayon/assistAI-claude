// #702 against a THROWAWAY Postgres, through the real code: deleting an
// account (lib/release-user.ts fullyDeleteUser) scrubs EVERY one of its events
// (every event name of lib/event-classes.ts + an unknown one) to ids, codes,
// numbers and timestamps (lib/events/scrub.ts); the rows stay (user_id null).
//   - PRESENCE CONTROL before: the planted name / note / number / prompt / message
//     ARE in the account's rows;
//   - after: none of them in ANY of those rows (message "" + metadata), the
//     numbers (cost, tokens) and ids kept, user_id null; the calls rows gone;
//   - ANOTHER account's events and calls: byte-identical.
// AUDIT events (lib/events/audit-events.ts, VP 17/12), same harness:
//   - every audit name of the seeded account: message = its code, metadata
//     reduced to its spec (none of the planted keys is in a spec → {});
//   - a PAYING account deleted: its subscription_paid row, written through
//     the real logger with the writer's shape, is BYTE-IDENTICAL after the
//     deletion (message + metadata::text); a non-audit tenant row of the
//     same account IS blanked (presence control); an OLD-shape
//     self_account_deleted row (e-mail in message + metadata) loses the
//     e-mail and keeps its listed keys;
//   - the ORPHAN scrub (lib/events/orphan-scrub-run.ts, write mode) on
//     user-less pre-cutoff audit rows: a current-shape row is not even a
//     SQL candidate and stays byte-identical; an old-shape one is selected
//     AND rewritten to its spec (the SQL filter ≡ the JS decision);
//   - the unresolved number-release count (lib/connectors/number-claims.ts
//     countUnresolvedClaimReleases): releasing + failed-unreleased only.
// Network: fetch is replaced BEFORE any driver import; any attempt fails the run.
// Plain `npm test` skips it. Run it with:  bash scripts/events-scrub-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.test, +1555).

import assert from "node:assert/strict";

const url = process.env.EVENTS_SCRUB_DB_TEST_URL;
if (!url) {
  console.log("skip: events scrub DB part (no EVENTS_SCRUB_DB_TEST_URL — see scripts/events-scrub-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/events-scrub-db.sh");
process.env.DATABASE_URL = url;
const netAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  netAttempts.push(String(input));
  throw new Error(`network is disabled in events-scrub-db: ${String(input)}`);
}) as typeof fetch;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const A = id(0x0a);
const B = id(0x0b);
const PLANTED = ["planted-name-8812", "planted note call me Tuesday", "+15550001234", "1234", "f00dhash", "planted prompt", "planted description"];

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { EVENT_CLASSES } = await import("../../lib/event-classes");
  const { fullyDeleteUser } = await import("../../lib/release-user");
  const { AUDIT_EVENTS, isAuditEvent } = await import("../../lib/events/audit-events");

  for (const uid of [A, B]) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${uid}, ${`${uid.slice(-2)}@scrub.example.test`}, 'x', 'user')`);
    await db.execute(sql`INSERT INTO calls (user_id, call_id, from_number, to_number, duration_seconds, transcript, created_at)
      VALUES (${uid}, ${`call-${uid.slice(-2)}`}, '+15550001234', '+15550009999', 60, '[{"role":"user","text":"planted-name-8812"}]'::jsonb, now())`);
  }
  const meta = {
    callId: "c-16hex",
    eventId: "evt_1",
    name: "planted-name-8812",
    notes: "planted note call me Tuesday",
    description: "planted description",
    fromNumber: "+15550001234",
    fromHash: "f00dhash",
    fromLast4: "1234",
    perCallContext: "planted prompt",
    costUsd: 0.25,
    // Personal values stored as NUMBERS (PM 15/12): gone too.
    numericLast4: 1234,
    callerPhone: 15550001234,
    usage: { provider: "openai", model: "gpt-realtime-2.1", inputTokens: 900, note: "planted note call me Tuesday" },
    origin: { kind: "sip", calledNumber: "+15550001234" },
  };
  const names = [...Object.keys(EVENT_CLASSES), "some_future_event"];
  for (const uid of [A, B]) {
    for (const ev of names) {
      await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata)
        VALUES (${uid}, 'web', ${ev}, ${"Client ajouté : planted-name-8812 · planted description"}, ${JSON.stringify(meta)}::jsonb)`);
    }
  }
  const rowsOf = async (uid: string | null, ids?: string[]) =>
    (await db.execute(
      ids
        ? sql`SELECT id, user_id, event, message, metadata::text AS m FROM events WHERE id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) ORDER BY id`
        : sql`SELECT id, user_id, event, message, metadata::text AS m FROM events WHERE user_id = ${uid} ORDER BY id`,
    )) as unknown as Array<{ id: string; user_id: string | null; event: string; message: string; m: string }>;

  // ── PRESENCE before ─────────────────────────────────────────────────────
  const aBefore = await rowsOf(A);
  const bBefore = await rowsOf(B);
  assert.equal(aBefore.length, names.length);
  assert.ok(names.length > 300, `every event name seeded (${names.length})`);
  for (const p of PLANTED) assert.ok(aBefore.every((r) => (r.message + r.m).includes(p)), `sensor: « ${p} » IS in every row before`);
  assert.ok(aBefore.every((r) => r.m.includes('"numericLast4": 1234') && r.m.includes("15550001234")), "sensor: the numeric last4 / phone ARE there before");
  ok(`presence: ${names.length} event types seeded with planted personal fields + message`);

  // ── Delete A ────────────────────────────────────────────────────────────
  await fullyDeleteUser(A);
  const aAfter = await rowsOf(null, aBefore.map((r) => r.id));
  assert.equal(aAfter.length, aBefore.length, "the rows stay (audit trail)");
  for (const r of aAfter) {
    assert.equal(r.user_id, null, `${r.event}: unlinked`);
    if (isAuditEvent(r.event)) {
      // An AUDIT name: its code + its spec's keys (none of the planted keys is in a spec).
      assert.equal(r.message, r.event, `${r.event}: audit → its code`);
      for (const k of Object.keys(JSON.parse(r.m) as object)) assert.ok((AUDIT_EVENTS[r.event].keep as readonly string[]).includes(k), `${r.event}.${k}: in its spec`);
      assert.equal(r.m, "{}", `${r.event}: no planted key survives`);
      continue;
    }
    assert.equal(r.message, "", `${r.event}: no free-text message`);
    for (const p of PLANTED) assert.ok(!r.m.includes(p), `${r.event}: « ${p} » gone (${r.m})`);
    const m = JSON.parse(r.m) as Record<string, unknown>;
    assert.equal(m.costUsd, 0.25, `${r.event}: numbers kept`);
    assert.ok(!("numericLast4" in m) && !("callerPhone" in m), `${r.event}: a NUMERIC last4 / phone gone`);
    assert.ok(!r.m.includes("15550001234"), `${r.event}: the numeric phone's digits gone`);
    assert.equal(m.callId, "c-16hex", `${r.event}: ids kept`);
    assert.deepEqual(m.usage, { provider: "openai", model: "gpt-realtime-2.1", inputTokens: 900 });
    assert.deepEqual(m.origin, { kind: "sip" });
  }
  const [{ n: aCalls }] = (await db.execute(sql`SELECT count(*)::int AS n FROM calls WHERE user_id = ${A}`)) as unknown as Array<{ n: number }>;
  assert.equal(aCalls, 0, "A's calls rows gone (cascade)");
  ok(`deleted account: all ${aAfter.length} events unlinked, message "", no personal field; numbers + ids kept; calls gone`);

  // ── B untouched ─────────────────────────────────────────────────────────
  assert.deepEqual(await rowsOf(B), bBefore, "another account's events: byte-identical");
  const [{ n: bCalls }] = (await db.execute(sql`SELECT count(*)::int AS n FROM calls WHERE user_id = ${B}`)) as unknown as Array<{ n: number }>;
  assert.equal(bCalls, 1);
  ok("another account: events byte-identical, calls kept");

  // ── AUDIT: a PAYING account deleted ─────────────────────────────────────
  const P = id(0x0c);
  const ORDER = id(0x0d);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${P}, 'payer@scrub.example.test', 'x', 'user')`);
  const { logEvent } = await import("../../lib/logger");
  // The writer's shape (lib/order-activation.ts subscription_paid), through the real logger.
  await logEvent({
    source: "auth",
    event: "subscription_paid",
    message: "subscription_paid",
    userId: P,
    metadata: { orderId: ORDER, plan: "global", period: "monthly", amount: 89, currency: "EUR", txnId: "123456789", lines: ["base"] },
  });
  await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata)
    VALUES (${P}, 'web', 'client_added', 'Client ajouté : planted-name-8812', ${JSON.stringify({ callId: "c-p", name: "planted-name-8812" })}::jsonb)`);
  // An OLD-shape audit row (before this PR): the e-mail in the message and the metadata.
  await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata)
    VALUES (${P}, 'auth', 'self_account_deleted', 'Self-suppression compte payer@scrub.example.test', ${JSON.stringify({ deletedUserId: P, email: "payer@scrub.example.test", emailHash: "f00dhash", twilioReleased: 1, twilioFailed: 0, twilioErrors: ["+15550001234: x"] })}::jsonb)`);
  const pBefore = await rowsOf(P);
  const paidBefore = pBefore.find((r) => r.event === "subscription_paid")!;
  assert.ok(pBefore.find((r) => r.event === "client_added")!.m.includes("planted-name-8812"), "sensor: the tenant row's name IS there before");
  assert.ok(pBefore.find((r) => r.event === "self_account_deleted")!.m.includes("payer@scrub.example.test"), "sensor: the old row's e-mail IS there before");
  await fullyDeleteUser(P);
  const pAfter = await rowsOf(null, pBefore.map((r) => r.id));
  const paidAfter = pAfter.find((r) => r.event === "subscription_paid")!;
  assert.equal(paidAfter.message, paidBefore.message, "subscription_paid: message byte-identical (already the code)");
  assert.equal(paidAfter.m, paidBefore.m, "subscription_paid: metadata byte-identical");
  assert.equal(paidAfter.user_id, null, "subscription_paid: unlinked (the account is gone), the row stays");
  const tenantAfter = pAfter.find((r) => r.event === "client_added")!;
  assert.deepEqual([tenantAfter.message, JSON.parse(tenantAfter.m)], ["", { callId: "c-p" }], "presence control: the non-audit tenant row IS blanked");
  const oldAfter = pAfter.find((r) => r.event === "self_account_deleted")!;
  assert.equal(oldAfter.message, "self_account_deleted");
  assert.deepEqual(JSON.parse(oldAfter.m), { deletedUserId: P, twilioReleased: 1, twilioFailed: 0 }, "old shape: the e-mail / hash / error text gone, the listed keys kept");
  ok("paying account deleted: subscription_paid byte-identical; tenant row blanked; old-shape self_account_deleted cleaned to its spec");

  // ── AUDIT: the orphan scrub (user-less, before the cutoff) ─────────────
  const { ORPHAN_EVENTS_CUTOFF } = await import("../../lib/events/orphan-scrub");
  const { runOrphanEventsScrub, orphanCandidateSql } = await import("../../lib/events/orphan-scrub-run");
  const { events: eventsTable } = await import("../../lib/db/schema");
  const pre = new Date(ORPHAN_EVENTS_CUTOFF.getTime() - 86_400_000).toISOString();
  const seeded = (await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at) VALUES
      (NULL, 'auth', 'subscription_paid', 'subscription_paid', ${JSON.stringify({ orderId: ORDER, plan: "global", period: "monthly", amount: 89, currency: "EUR", txnId: "987654321" })}::jsonb, ${pre}::timestamptz),
      (NULL, 'web', 'tenant_deleted', 'Admin x a supprimé le tenant y', ${JSON.stringify({ deletedUserId: P, emailHash: "f00dhash", twilioReleased: 0, twilioFailed: 0, twilioErrors: [] })}::jsonb, ${pre}::timestamptz)
    RETURNING id::text AS id, event`)) as unknown as Array<{ id: string; event: string }>;
  const orphanRows = async () => (await rowsOf(null, seeded.map((r) => r.id))).map((r) => ({ ...r, cand: false }));
  const candIds = async () =>
    new Set(((await db.select({ id: eventsTable.id }).from(eventsTable).where(orphanCandidateSql())) as Array<{ id: string }>).map((r) => String(r.id)));
  const before2 = await orphanRows();
  const c0 = await candIds();
  const paidId = seeded.find((r) => r.event === "subscription_paid")!.id;
  const oldId = seeded.find((r) => r.event === "tenant_deleted")!.id;
  assert.equal(c0.has(paidId), false, "a current-shape audit row is NOT a SQL candidate (≡ the decision's null)");
  assert.equal(c0.has(oldId), true, "an old-shape audit row IS a SQL candidate (presence)");
  await runOrphanEventsScrub("on");
  const after2 = await orphanRows();
  assert.deepEqual(after2.find((r) => r.id === paidId), before2.find((r) => r.id === paidId), "current-shape orphan audit row: byte-identical");
  const oldOrphan = after2.find((r) => r.id === oldId)!;
  assert.deepEqual([oldOrphan.message, JSON.parse(oldOrphan.m)], ["tenant_deleted", { deletedUserId: P, twilioReleased: 0, twilioFailed: 0 }], "old-shape orphan audit row → its spec");
  assert.equal((await candIds()).has(oldId), false, "once scrubbed, no longer a candidate (the selection shrinks)");
  ok("orphan scrub: a current-shape audit row is neither selected nor touched; an old-shape one is selected and cleaned to its spec, then no longer selected");

  // ── the unresolved number-release count ─────────────────────────────────
  const { countUnresolvedClaimReleases } = await import("../../lib/connectors/number-claims");
  const OWNER = id(0x0e);
  const claim = (key: string, status: string, sid: string, releasedAt: string | null) =>
    db.execute(sql`INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, released_at)
      VALUES (${OWNER}, 'vox', ${key}, '+15550000000', 'US', 'twilio', ${sid}, ${status}, ${releasedAt}::timestamptz)`);
  assert.equal(await countUnresolvedClaimReleases(), 0, "none yet");
  await claim("k-releasing", "releasing", "PNmock1", null);
  await claim("k-failed-unreleased", "failed", "PNmock2", null);
  await claim("k-failed-released", "failed", "PNmock3", new Date().toISOString());
  await claim("k-failed-nosid", "failed", "", null);
  await claim("k-active", "active", "PNmock4", null);
  await claim("k-released", "released", "PNmock5", new Date().toISOString());
  assert.equal(await countUnresolvedClaimReleases(), 2, "releasing + failed-unreleased only");
  ok("unresolved number releases: 2 of 6 claims (releasing, failed with SID and no released_at)");

  assert.deepEqual(netAttempts, [], "no network attempt during the run");

  console.log(`events-scrub-db: all assertions passed (${groups} groups)`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
