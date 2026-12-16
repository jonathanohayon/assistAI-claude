// The receptionist's draft voice test (« test what you see ») against a
// THROWAWAY Postgres, through the REAL token handler wiring
// (lib/live-test/deps.ts: only the session and the signer's credentials are
// replaced; DUMMY keys) and the REAL call config (buildInboundConfig, the code
// GET /api/agent/config runs for a web session).
//   A. condition 3: a valid draft AND refused drafts (400: an unknown voice,
//      warmth, language) → the agent_configs row (every column) and the users
//      row are byte-identical afterwards: NOTHING is stored;
//   B. condition 1 / 2: a real web call's payload is today's bytes before,
//      during and after a draft test; a refused draft marker, a marker
//      without scope, an unknown scope → the same bytes;
//   C. condition 4: a draft session and a CONCURRENT real call on the same
//      account: the test gets the draft voice (from the token's own metadata,
//      forwarded as the worker does), the real call the STORED one.
// No DNS (injected resolver), no provider call. Plain `npm test` skips it.
// Run it with:  bash scripts/live-test-reception-draft-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.com).

import assert from "node:assert/strict";

const url = process.env.RECEPTION_DRAFT_DB_TEST_URL;
if (!url) {
  console.log("skip: reception draft DB part (no RECEPTION_DRAFT_DB_TEST_URL — see scripts/live-test-reception-draft-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|AGENT_WEBHOOK/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";

const ACC = "00000000-0000-4000-8000-0000000d7001";
const DUMMY = { url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { liveTestDeps } = await import("../../lib/live-test/deps");
  const { handleLiveTestToken } = await import("../../lib/live-test/handler");
  const { mintReceptionDraftToken } = await import("../../lib/live-test/mint");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { VOICE_TEST_PARAM } = await import("../../lib/live-test/voice-test-profile");
  const { DEFAULT_VOICE_V2, mergeVoiceV2 } = await import("tamara-voice");

  // ── Fixture: one account, voice marin, a stored v2 voice (admin-toned). ──
  await db.execute(sql`DELETE FROM users WHERE id = ${ACC}`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, subscription_plan, subscription_status, email_verified)
    VALUES (${ACC}, 'reception-draft@example.com', 'x', 'Reception Draft Mock', 'premium', 'active', true)`);
  const toned = mergeVoiceV2({ ...DEFAULT_VOICE_V2, voiceId: "marin" }, { style: { warmth: 3, emotion: 1 } });
  assert.ok(toned.ok);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, model, primary_language, voice_config)
    VALUES (${ACC}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'gpt-realtime-2', 'en', ${JSON.stringify(toned.value)}::jsonb)`);

  // Every column of both rows, updated_at INCLUDED (a write would move it).
  const rows = async () =>
    JSON.stringify(
      await db.execute(sql`SELECT (SELECT to_jsonb(a) FROM agent_configs a WHERE a.user_id = ${ACC}) AS a,
        (SELECT to_jsonb(u) FROM users u WHERE u.id = ${ACC}) AS u`),
    );

  const post = async (body: unknown) => {
    const req = new NextRequest("http://localhost/api/live-test/token", { method: "POST", body: JSON.stringify(body) });
    const res = await handleLiveTestToken(req, {
      ...liveTestDeps,
      session: async () => ({ userId: ACC, email: "reception-draft@example.com" }),
      configured: () => true,
      mintReceptionDraft: (input) => mintReceptionDraftToken(DUMMY, input),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const metaOf = (token: unknown) =>
    JSON.parse(JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8")).metadata as string) as {
      source: string;
      userId: string;
      scope: string;
      profile: Record<string, unknown>;
    };

  const fx = { ...DRY_INBOUND_EFFECTS, urlCheck: { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] } };
  const web = async (voiceTest?: string) => {
    const res = await buildInboundConfig(new URLSearchParams({ userId: ACC, ...(voiceTest !== undefined ? { [VOICE_TEST_PARAM]: voiceTest } : {}) }), fx);
    assert.equal(res.status, 200);
    return res.text();
  };
  // The worker's forwarding (worker PR): base64url(JSON.stringify({ profile, scope })), scope LAST.
  const forwarded = (meta: { profile: Record<string, unknown>; scope: string }) => b64({ profile: meta.profile, scope: meta.scope });

  // ── B (before). Today's bytes of a real web call. ───────────────────────
  const today = await web();
  assert.equal((JSON.parse(today) as { voice: string }).voice, "marin");
  const before = await rows();

  // ── A. Condition 3: dry run, nothing stored (accepted AND refused). ─────
  const ok = await post({ profile: { voiceId: "cedar", style: { speed: 4 } } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const meta = metaOf(ok.json.token);
  assert.deepEqual(meta, { source: "voice_test", userId: ACC, scope: "reception", profile: { voiceId: "cedar", style: { speed: 4 } } });
  assert.equal(typeof ok.json.maxSeconds, "number");
  assert.equal(await rows(), before, "a valid draft test stores nothing");
  for (const [profile, field] of [
    [{ voiceId: "no-such-voice-xyz" }, null],
    [{ style: { warmth: 3 } }, "voice.style.warmth"],
    [{ language: { preferred: "fr" } }, "voice.language"],
  ] as const) {
    const r = await post({ profile });
    assert.equal(r.status, 400, JSON.stringify(profile));
    assert.equal(r.json.error, "invalid_voice_config");
    // Draft refusals carry schema PATHS only (policy.ts draftRefusal), never the message text.
    if (field) assert.deepEqual(r.json.fields, [field]);
    assert.equal(await rows(), before, `a REFUSED draft (${JSON.stringify(profile)}) stores nothing`);
  }
  console.log("ok: A. condition 3: a valid and three refused (400) draft tests leave agent_configs + users byte-identical");

  // ── C. Condition 4: the draft session and a concurrent real call. ───────
  const [testCall, realCall] = await Promise.all([web(forwarded(meta)), web()]);
  assert.equal(realCall, today, "the concurrent REAL call: today's bytes, the STORED voice");
  const t = JSON.parse(testCall) as Record<string, unknown>;
  assert.equal(t.voice, "cedar", "the test session: the draft's voice");
  assert.notEqual(testCall, today);
  // Only the voice fields differ.
  const VOICE_KEYS = new Set(["voiceConfig", "voice", "model", "voiceProfile", "speed", "realtimeProvider", "engine", "updatedAt"]);
  const T = JSON.parse(today) as Record<string, unknown>;
  for (const k of new Set([...Object.keys(T), ...Object.keys(t)])) if (!VOICE_KEYS.has(k)) assert.deepEqual(t[k], T[k], `test session: ${k} unchanged`);
  console.log("ok: C. condition 4: the draft session gets the draft voice, the concurrent real call the stored one");

  // ── B (after). Conditions 1 / 2: real calls and non-draft markers = today. ─
  for (const [label, raw] of [
    ["a real call after the test", undefined],
    ["a refused draft marker", b64({ profile: { style: { warmth: 3 } }, scope: "reception" })],
    ["an unknown voice in the marker", b64({ profile: { voiceId: "no-such-voice-xyz" }, scope: "reception" })],
    ["the same draft without scope", b64({ profile: meta.profile })],
    ["an unknown scope", b64({ profile: meta.profile, scope: "connector" })],
  ] as const) {
    assert.equal(await web(raw), today, `${label}: today's bytes`);
  }
  assert.equal(await rows(), before, "nothing stored by any session either");
  console.log("ok: B. conditions 1 / 2: every non-draft session = today's bytes, before and after");

  console.log("ALL LIVE-TEST RECEPTION DRAFT DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
