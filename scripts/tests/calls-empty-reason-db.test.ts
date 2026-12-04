// The calls readers against a real Postgres: the line's `emptyReason`
// (lib/calls/core.ts emptyReasonOf) through reception's REAL handlers
// (GET /api/dashboard/calls and /calls/[id]) and vox's readers
// (defaultVoxCallsDeps: listCalls / getCallDetail, admin = false).
//   - a call that ended on the refusal message (provider_refusal_message_played,
//     stamped with the worker's callId) → "unavailable", and no supplier word
//     anywhere in the payload (the event's metadata is never read);
//   - an empty call (call_skipped_empty, or no transcript and no summary)
//     → "no_conversation";
//   - a normal call → the key is ABSENT: exactly the keys it had before.
// Mock data only (+1555, example.com).
// Runs only when CALLS_EMPTY_REASON_DB_URL points at a THROWAWAY, migrated
// database (scripts/calls-empty-reason-db.sh starts one and maps "@/auth" to a
// test session stub); otherwise skipped, so plain `npm test` never touches a DB.

import assert from "node:assert/strict";

const url = process.env.CALLS_EMPTY_REASON_DB_URL;
if (!url) {
  console.log("SKIPPED calls-empty-reason-db (set CALLS_EMPTY_REASON_DB_URL to a throwaway Postgres)");
  process.exit(0);
}
process.env.DATABASE_URL = url;

// The line keys of a normal call, in order, before emptyReason existed.
const LINE_KEYS = [
  "id",
  "createdAt",
  "fromNumber",
  "toNumber",
  "contactName",
  "outcome",
  "durationSeconds",
  "hasTranscript",
  "hasSummary",
  "direction",
];
// The list item adds the call's response-time summary.
const LIST_KEYS = [...LINE_KEYS, "responseSummary"];
const DETAIL_KEYS = [...LINE_KEYS, "summary", "transcript", "transcriptRaw", "actions", "responseTimes"];
const SUPPLIER_WORDS = ["xai", "openai", "gemini", "grok", "provider", "refus"];

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { setTestSession } = await import("./helpers/auth-session-stub");
  const { GET: listRoute } = await import("../../app/api/dashboard/calls/route");
  const { GET: detailRoute } = await import("../../app/api/dashboard/calls/[id]/route");
  const { defaultVoxCallsDeps } = await import("../../app/vox-site/[locale]/compte/_calls/source");
  const { parsePeriod } = await import("../../lib/calls/core");

  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM users`);

  const A = "00000000-0000-4000-8000-00000000000a";
  await exec(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${A}, 'tenant-a@example.com', 'x', 'user')`);

  const T = (min: number) => new Date(Date.UTC(2026, 10, 1, 10, 0, 0) + min * 60_000).toISOString();
  const cid = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const room = (n: number) => `call-_+1555000${String(n).padStart(4, "0")}_x`;
  const addCall = async (n: number, endMin: number, transcript: unknown[], summary: string) => {
    await exec(sql`INSERT INTO calls (id, user_id, from_number, to_number, transcript, summary, duration_seconds, call_id, created_at)
      VALUES (${cid(n)}, ${A}, ${`+1555000${String(n).padStart(4, "0")}`}, '+15550009999',
              ${JSON.stringify(transcript)}::jsonb, ${summary}, 30, ${room(n)}, ${T(endMin)})`);
  };
  const addEvent = async (event: string, message: string, metadata: Record<string, unknown>, at: string) => {
    await exec(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
      VALUES (${A}, 'agent', ${event}, ${message}, ${JSON.stringify(metadata)}::jsonb, ${at})`);
  };

  // 1. Normal call: a conversation, a summary, a booking.
  await addCall(1, 10, [{ role: "user", text: "Hello" }, { role: "assistant", text: "Hi" }], "Mock summary");
  await addEvent("book_success", "mock", { callId: room(1), date: "2026-11-02", time: "10:00" }, T(9.5));
  // 2. Refusal: the worker's events (supplier names in message + metadata),
  //    then calls/end with an empty transcript (call_skipped_empty).
  await addCall(2, 20, [], "");
  await addEvent("realtime_provider", "Realtime provider: xai", { callId: room(2), provider: "xai", model: "grok-voice-3.0" }, T(19.6));
  await addEvent("realtime_provider_refused", "Realtime provider xai refused: status 429", { callId: room(2), provider: "xai", status: 429 }, T(19.7));
  await addEvent(
    "provider_refusal_message_played",
    "Provider xai refused: busy message, then the line closed",
    { callId: room(2), provider: "xai", language: "fr", variant: "busy" },
    T(19.8),
  );
  await addEvent("call_skipped_empty", "Transcript vide — aucun récap envoyé", { callId: cid(2) }, T(20.1));
  // 3. Empty call, skipped by calls/end, no refusal.
  await addCall(3, 30, [], "");
  await addEvent("call_skipped_empty", "Transcript vide — aucun récap envoyé", { callId: cid(3) }, T(30.1));
  // 4. Empty call without any event (old row): no transcript, no summary.
  await addCall(4, 40, [], "");

  const PERIOD = `since=${encodeURIComponent(T(-60))}&until=${encodeURIComponent(T(600))}`;
  setTestSession(A);
  const listRes = await listRoute(new NextRequest(`http://localhost/api/dashboard/calls?${PERIOD}`));
  assert.equal(listRes.status, 200);
  const listText = await listRes.text();
  const list = JSON.parse(listText) as { items: Array<Record<string, unknown>> };
  const byId = new Map(list.items.map((i) => [i.id as string, i]));
  assert.equal(byId.size, 4, "the 4 calls are listed");

  const detail = async (id: string) => {
    const res = await detailRoute(new NextRequest(`http://localhost/api/dashboard/calls/${id}`), {
      params: Promise.resolve({ id }),
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    return { text, body: JSON.parse(text) as Record<string, unknown> };
  };

  const vox = await defaultVoxCallsDeps({} as Parameters<typeof defaultVoxCallsDeps>[0]);
  const period = parsePeriod(T(-60), T(600), new Date(T(600)))!;
  const voxList = await vox.listCalls({ userId: A, period, cursor: null });
  const voxById = new Map(voxList.items.map((i) => [i.id, i as unknown as Record<string, unknown>]));

  const noSupplier = (text: string, label: string) => {
    const lower = text.toLowerCase();
    for (const w of SUPPLIER_WORDS) assert.equal(lower.includes(w), false, `${label} must not contain "${w}"`);
  };

  // Refusal → "unavailable", in the list and the detail, reception and vox.
  const refusalDetail = await detail(cid(2));
  const voxRefusal = await vox.getCall(A, cid(2));
  assert.equal(byId.get(cid(2))!.emptyReason, "unavailable");
  assert.equal(refusalDetail.body.emptyReason, "unavailable");
  assert.equal(voxById.get(cid(2))!.emptyReason, "unavailable");
  assert.equal(voxRefusal!.emptyReason, "unavailable");
  assert.deepEqual(refusalDetail.body.actions, [], "the refusal event is no action");
  noSupplier(listText, "reception list");
  noSupplier(refusalDetail.text, "reception detail");
  noSupplier(JSON.stringify(voxList), "vox list");
  noSupplier(JSON.stringify(voxRefusal), "vox detail");

  // Empty calls → "no_conversation" (with call_skipped_empty, and without any event).
  for (const n of [3, 4]) {
    assert.equal(byId.get(cid(n))!.emptyReason, "no_conversation", `call ${n} list`);
    assert.equal((await detail(cid(n))).body.emptyReason, "no_conversation", `call ${n} detail`);
    assert.equal(voxById.get(cid(n))!.emptyReason, "no_conversation", `call ${n} vox list`);
    assert.equal((await vox.getCall(A, cid(n)))!.emptyReason, "no_conversation", `call ${n} vox detail`);
  }

  // Normal call → the key is absent: exactly the keys (and order) it had before.
  const normalDetail = await detail(cid(1));
  assert.deepEqual(Object.keys(byId.get(cid(1))!), LIST_KEYS, "normal line unchanged");
  assert.deepEqual(Object.keys(normalDetail.body), DETAIL_KEYS, "normal detail unchanged");
  assert.deepEqual(Object.keys(voxById.get(cid(1))!), LIST_KEYS, "normal vox line unchanged");
  assert.deepEqual(Object.keys((await vox.getCall(A, cid(1)))!), DETAIL_KEYS, "normal vox detail unchanged");
  assert.equal(normalDetail.text.includes("emptyReason"), false);
  assert.equal(byId.get(cid(1))!.outcome, "booked");
  // Reception and vox read the same payload for the same call.
  assert.equal(JSON.stringify(await vox.getCall(A, cid(1))), normalDetail.text);
  assert.equal(JSON.stringify(voxRefusal), refusalDetail.text);

  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM users`);
  console.log("ALL CALLS-EMPTY-REASON DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
