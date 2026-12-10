// POST /api/calls/end with the optional `unconfirmedWrites` key — the REAL
// route handler against a THROWAWAY Postgres. PROBE: what the route does
// TODAY with a payload that reports an unconfirmed write: the key is ignored,
// and every owner recap skip path (failed summary, empty / short transcript,
// the 5-minute dedup) drops the recap.
//
// Nothing leaves the process: global fetch is replaced BEFORE any module loads
// and answers only the URLs the route may call (Twilio Messages, OpenAI chat
// completions) with canned replies; any other URL throws.
// Skipped in a plain `npm test`. Run with:
//   bash scripts/owner-recap-unconfirmed-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read.
// Mock data only (+1555…, "Demo Salon").

import assert from "node:assert/strict";

const url = process.env.OWNER_RECAP_UNCONFIRMED_DB_URL;
if (!url) {
  console.log("SKIPPED owner-recap-unconfirmed-db (set OWNER_RECAP_UNCONFIRMED_DB_URL — see scripts/owner-recap-unconfirmed-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
// In-process fakes only (the harness runs with env -i).
Object.assign(process.env, {
  INTERNAL_SECRET: "test-internal-secret",
  WHATSAPP_PROVIDER: "twilio",
  TWILIO_ACCOUNT_SID: "ACtest00000000000000000000000000",
  TWILIO_AUTH_TOKEN: "test-not-a-token",
  TWILIO_WHATSAPP_FROM: "+15555550000",
  REALTIME_API_KEY: "test-not-a-key",
});
delete process.env.OPENAI_API_KEY;

// Toggled below: a THROWING summariser (OpenAI answers 500 → summarizeCall throws).
const mockState = { openaiFails: false };
type Sent = { to: string; body: string | null; raw: string };
const sent: Sent[] = [];
const RECAP_OWNER = "Mock owner recap: the caller asked about a haircut.";
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (u.startsWith("https://api.openai.com/v1/chat/completions")) {
    if (mockState.openaiFails) return new Response(JSON.stringify({ error: { message: "mock outage" } }), { status: 500 });
    const content = JSON.stringify({ summary: "Mock summary", for_client: "Mock client text", for_owner: RECAP_OWNER });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  }
  if (/^https:\/\/api\.twilio\.com\/2010-04-01\/Accounts\/ACtest0+\/Messages\.json$/.test(u) && init?.method === "POST") {
    const raw = String(init.body);
    const p = new URLSearchParams(raw);
    sent.push({ to: p.get("To") ?? "", body: p.get("Body"), raw });
    return new Response(JSON.stringify({ sid: `SMtest${sent.length}` }), { status: 201 });
  }
  if (/^https:\/\/api\.twilio\.com\/2010-04-01\/Accounts\/ACtest0+\/Messages\/SMtest\d+\.json$/.test(u)) {
    return new Response(JSON.stringify({ status: "delivered" }), { status: 200 });
  }
  throw new Error(`test: unexpected network call to ${u}`);
}) as typeof fetch;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const route = await import("../../app/api/calls/end/route");
  const { hashCallId } = await import("../../lib/calls/core");

  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const USER = "00000000-0000-4000-8000-0000000000f1";
  const CALLER = "+15555550101";
  const LINE = "+15555550199";
  const OWNER = "+15555550188";
  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM app_settings`);
  await exec(sql`DELETE FROM users`);
  await exec(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${USER}, 'demo-salon@example.com', 'x', 'user')`);
  await exec(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, owner_whatsapp, primary_language, business)
    VALUES (${USER}, 'x', 'x', ${OWNER}, 'fr', ${JSON.stringify({ identity: { name: "Demo Salon" } })}::jsonb)`);
  await exec(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${USER}, ${LINE})`);

  const reset = async () => {
    await exec(sql`DELETE FROM events`);
    await exec(sql`DELETE FROM calls`);
    await exec(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:%'`);
    sent.length = 0;
    mockState.openaiFails = false;
  };
  const TRANSCRIPT = [
    { role: "assistant", text: "Bonjour, Demo Salon, je vous écoute." },
    { role: "user", text: "Je voudrais un rendez-vous lundi à 14h30." },
  ];
  const WRITES = [{ tool: "book", outcome: "not_known", date: "2026-12-14", time: "14:30" }];
  let seq = 0;
  const post = async (over: Record<string, unknown> = {}) => {
    const room = (over.room as string) ?? `room-${++seq}`;
    const body = { fromNumber: CALLER, toNumber: LINE, transcript: TRANSCRIPT, durationSeconds: 90, callId: hashCallId(room), ...over };
    delete (body as Record<string, unknown>).room;
    const req = new NextRequest("http://localhost/api/calls/end", {
      method: "POST",
      headers: { "x-internal-secret": "test-internal-secret", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const res = await route.POST(req);
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const owner = () => sent.filter((s) => s.to === `whatsapp:${OWNER}`);

  // ── Today: a normal call reporting an unconfirmed write → the recap carries no line ──
  await reset();
  let r = await post({ unconfirmedWrites: WRITES });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(owner().length, 1);
  assert.ok(!owner()[0].raw.includes("vérifier"), "probe: no unconfirmed line today");

  // ── Today: a THROWING summariser → no owner recap at all ──
  await reset();
  mockState.openaiFails = true;
  r = await post({ unconfirmedWrites: WRITES });
  assert.equal(r.status, 500);
  assert.equal(owner().length, 0, "probe: a failed summary drops the recap today");

  // ── Today: an empty transcript → no owner recap ──
  await reset();
  r = await post({ unconfirmedWrites: WRITES, transcript: [] });
  assert.equal(r.json.skipped, "empty transcript");
  assert.equal(owner().length, 0, "probe: an empty transcript drops the recap today");

  // ── Today: a one-entry transcript → no owner recap ──
  await reset();
  r = await post({ unconfirmedWrites: WRITES, transcript: TRANSCRIPT.slice(0, 1) });
  assert.equal(r.status, 200);
  assert.equal(owner().length, 0, "probe: a short transcript drops the recap today");

  // ── Today: a recap sent < 5 min ago → the next call's recap is deduped ──
  await reset();
  await post();
  assert.equal(owner().length, 1);
  await post({ unconfirmedWrites: WRITES });
  assert.equal(owner().length, 1, "probe: the 5-minute dedup drops the second recap today");

  console.log("ALL OWNER-RECAP-UNCONFIRMED DB PROBES PASSED (today's behaviour)");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
