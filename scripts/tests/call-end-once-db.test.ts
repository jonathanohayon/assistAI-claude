// POST /api/calls/end with the same body more than once: one call, one row,
// one recap (lib/calls/save-once.ts), on one copy of the site and on two. The
// REAL route against a THROWAWAY Postgres. Skipped in a plain `npm test`. Run:
//   bash scripts/call-end-once-db.sh
// Nothing leaves the process; mock data only.

import assert from "node:assert/strict";

const url = process.env.CALL_END_ONCE_DB_URL;
if (!url) {
  console.log("SKIPPED call-end-once-db (set CALL_END_ONCE_DB_URL — see scripts/call-end-once-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "test-internal-secret";
delete process.env.OPENAI_API_KEY;

globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`test: unexpected network call to ${u}`);
}) as typeof fetch;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { POST } = await import("../../app/api/calls/end/route");
  const { forgetEnds, saveCall } = await import("../../lib/calls/save-once");
  const { callEndDeps } = await import("../../lib/agent/call-end-alert");
  callEndDeps.alert = async () => true;

  const rows = async <T,>(q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as T[];
  const USER = "00000000-0000-4000-8000-0000000000e2";
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${USER}, 'demo-once@example.com', 'x', 'user')`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions) VALUES (${USER}, 'x', 'x')`);

  const body = (callId: string | null, over: Record<string, unknown> = {}) => ({
    fromNumber: "+15555550101", toNumber: "", userId: USER, transcript: [], durationSeconds: 30, ...(callId ? { callId } : {}), ...over,
  });
  const post = async (b: unknown) => {
    const res = await POST(new NextRequest("http://localhost/api/calls/end", {
      method: "POST",
      headers: { "x-internal-secret": "test-internal-secret", "content-type": "application/json" },
      body: JSON.stringify(b),
    }));
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const count = async (callId: string) => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM calls WHERE call_id = ${callId}`))[0].n;
  const received = async () => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = 'call_received'`))[0].n;

  // 1. One after the other, then ten at once.
  const a = await post(body("one"));
  const b = await post(body("one"));
  assert.deepEqual([a.status, b.status, b.json.ok, b.json.callId], [200, 200, true, a.json.callId]);
  assert.equal(await count("one"), 1);
  const many = await Promise.all(Array.from({ length: 10 }, () => post(body("ten"))));
  assert.equal(new Set(many.map((r) => r.json.callId)).size, 1);
  assert.equal(await count("ten"), 1);
  assert.equal(await received(), 2, "one event per call");
  console.log("ok: 1. the same body on one copy of the site: one row");

  // 2. Another copy of the site: nothing in memory.
  forgetEnds();
  const c = await post(body("one"));
  assert.deepEqual([c.status, c.json.callId], [200, a.json.callId]);
  assert.equal(await count("one"), 1);
  // Five copies at the same instant: straight to the write, where memory plays no part.
  const values = { userId: USER, fromNumber: "+15555550101", durationSeconds: 30, callId: "five" };
  const spread = await Promise.all(Array.from({ length: 5 }, () => saveCall(values)));
  assert.equal(new Set(spread.map((r) => r.row.id)).size, 1);
  assert.equal(spread.filter((r) => !r.again).length, 1, "written by one of them");
  assert.equal(await count("five"), 1);
  const test1 = await post(body("tested", { isTest: true }));
  forgetEnds();
  const test2 = await post(body("tested", { isTest: true }));
  assert.equal(test1.json.callId, test2.json.callId);
  assert.equal(await count("tested"), 1);
  console.log("ok: 2. on several copies: one row, tests included");

  // 3. Two real calls stay two.
  for (const over of [{ durationSeconds: 31 }, { fromNumber: "+15555550102" }, { transcript: [{ role: "user", text: "Bonjour" }] }, { isTest: true }]) {
    const before = await count("one");
    await post(body("one", over));
    assert.equal(await count("one"), before + 1, JSON.stringify(over));
  }
  await post(body(null));
  await post(body(null));
  assert.equal(await count(""), 2, "no call id: as before");
  await db.execute(sql`UPDATE calls SET created_at = now() - interval '2 hours' WHERE call_id = 'ten'`);
  forgetEnds();
  await post(body("ten"));
  assert.equal(await count("ten"), 2, "an old call with the same id is another call");
  console.log("ok: 3. calls that differ stay separate");

  // 4. A failed end is tried again and keeps its row; a sent recap is not sent again.
  const said = body("retry", { transcript: [{ role: "assistant", text: "Bonjour" }, { role: "user", text: "Un message" }] });
  const f1 = await post(said);
  const f2 = await post(said);
  assert.deepEqual([f1.status, f2.status], [500, 500], "no summary supplier here: both really ran");
  assert.equal(await count("retry"), 1);
  const [row] = await rows<{ id: string }>(sql`SELECT id FROM calls WHERE call_id = 'retry'`);
  const failed = async () => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = 'summary_failed' AND metadata->>'callId' = ${row.id}`))[0].n;
  assert.equal(await failed(), 2);
  await db.execute(sql`INSERT INTO events (source, event, message, user_id, metadata) VALUES ('email', 'email_sent_owner', 'mock', ${USER}, ${JSON.stringify({ callId: row.id })}::jsonb)`);
  assert.deepEqual(await post(said), { status: 200, json: { ok: true, callId: row.id } });
  await db.execute(sql`DELETE FROM events WHERE event = 'email_sent_owner'`);
  await db.execute(sql`UPDATE calls SET whatsapp_owner_sid = 'SMtest' WHERE id = ${row.id}`);
  forgetEnds();
  assert.deepEqual(await post(said), { status: 200, json: { ok: true, callId: row.id } });
  assert.equal(await failed(), 2, "nothing ran again");
  console.log("ok: 4. a failed end is tried again; a sent recap is not repeated");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
