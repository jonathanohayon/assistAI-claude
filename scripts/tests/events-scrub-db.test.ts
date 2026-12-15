// #702 against a THROWAWAY Postgres, through the real code: deleting an
// account (lib/release-user.ts fullyDeleteUser) scrubs EVERY one of its events
// (every event name of lib/event-classes.ts + an unknown one) to ids, codes,
// numbers and timestamps (lib/events/scrub.ts); the rows stay (user_id null).
//   - PRESENCE CONTROL before: the planted name / note / number / prompt / message
//     ARE in the account's rows;
//   - after: none of them in ANY of those rows (message "" + metadata), the
//     numbers (cost, tokens) and ids kept, user_id null; the calls rows gone;
//   - ANOTHER account's events and calls: byte-identical.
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

  console.log(`events-scrub-db: all assertions passed (${groups} groups)`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
