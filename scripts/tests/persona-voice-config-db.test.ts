// POST /api/admin/internal-set-persona writes the receptionist's columns AND
// their stored contracts together, in one update, through the SAME writers as
// the dashboard / admin config routes: voice_config via
// lib/voice/route-writes.ts inboundLegacyVoiceUpdates, persona_config via
// lib/persona/store.ts inboundPersonaAfterLegacy. On REAL rows (a THROWAWAY
// Postgres) and the real routes:
//   A. a stored v1 voice with style "calm": after {voice}, the column and
//      voice_config.voiceId match; the style and every other stored field
//      survive (voice_config = before, voiceId changed, nothing else);
//   B. a NULL voice_config: after {voice}, voice_config is written, derived
//      from the merged columns with the default style, and is deep-equal to
//      what PUT /api/dashboard/config writes for the same save on a twin row;
//   C. a NULL voice_config, a save WITHOUT `voice` (instructions only): the
//      stored voice is written from the columns too (same as the dashboard,
//      which refreshes it on every save);
//   D. a stored v2 voice: kept exactly as stored (the v1 refresh would drop
//      its v2 keys), the column moves; same as the dashboard on a twin row;
//   E. the route's gate is unchanged: no / wrong x-internal-secret → 401,
//      nothing written (columns, voice_config, persona_config); an account
//      without agent_config → 404, nothing created;
//   F. a stored persona (spoken languages ["he"]): after {greetingInstructions,
//      primaryLanguage}, persona_config = the stored one with only the written
//      fields changed; deep-equal to the dashboard's write on a twin row;
//   G. a NULL persona_config: after a save, written from the merged columns,
//      deep-equal to the dashboard's write on a twin row (also in B and C);
//   H. a stored persona of a NEWER contract version (unreadable by this
//      tree): replaced by the persona derived from the columns, exactly as the
//      dashboard does (keepUnstored keeps nothing it cannot parse).
// No data step: rows already out of step are not rewritten by this change.
// PROVOKED DB STATES (written by SQL, never by the app): the stored v1 voice
// of A (style "calm"), the stored v2 voice of D, the stored persona of F and
// the newer-version persona of H.
// Plain `npm test` skips it. Run it with:  bash scripts/persona-voice-config-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.test).

import assert from "node:assert/strict";

const url = process.env.PERSONA_VOICE_CONFIG_DB_TEST_URL;
if (!url) {
  console.log("skip: persona voice_config DB part (no PERSONA_VOICE_CONFIG_DB_TEST_URL — see scripts/persona-voice-config-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
process.env.DATABASE_URL = url;
const SECRET = "mock-internal-secret";
process.env.INTERNAL_SECRET = SECRET;

// Nothing leaves the process.
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const FROM = "cedar";
const TO = "marin";

async function main() {
  const { sql, eq } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { agentConfigs } = await import("../../lib/db/schema");
  const { fromInboundColumns } = await import("../../lib/voice/adapters");
  const { DEFAULT_VOICE_STYLE } = await import("../../lib/voice/contract");
  const { personaFromInbound } = await import("../../lib/persona/adapters");
  const { parseVoiceV2, voiceV1ToV2 } = await import("tamara-voice");
  const persona = await import("../../app/api/admin/internal-set-persona/route");
  const dashConfig = await import("../../app/api/dashboard/config/route");

  const cfgOf = async (uid: string) => (await db.select().from(agentConfigs).where(eq(agentConfigs.userId, uid)).limit(1))[0];
  const paidUntil = new Date(Date.now() + 30 * 86_400_000).toISOString();
  let n = 0;
  const seed = async () => {
    const uid = id(0xa100 + n++);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
      VALUES (${uid}, ${`${uid.slice(-4)}@persona-voice.example.test`}, 'x', 'user', 'premium', 'active', 'monthly', ${paidUntil}, true, 'en')`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', ${FROM}, 'en')`);
    return uid;
  };
  const setPersona = (body: unknown, secret: string | null = SECRET) =>
    persona.POST(
      new NextRequest("http://localhost/api/admin/internal-set-persona", {
        method: "POST",
        headers: { "content-type": "application/json", ...(secret ? { "x-internal-secret": secret } : {}) },
        body: JSON.stringify(body),
      }),
    );
  const dashPut = async (uid: string, body: unknown) => {
    g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@persona-voice.example.test` } };
    try {
      return await dashConfig.PUT(new NextRequest("http://localhost/api/dashboard/config", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    } finally {
      g.__campgateSession = null;
    }
  };
  const ok = async (res: Response, what: string) => assert.equal(res.status, 200, `${what}: ${res.status} ${await res.clone().text()}`);

  // ── A. stored v1 voice, style "calm" ─────────────────────────────────────
  {
    const uid = await seed();
    const row = await cfgOf(uid);
    const stored = { ...fromInboundColumns(row), style: "calm" as const };
    assert.notEqual(stored.style, DEFAULT_VOICE_STYLE, "A: the seeded style is not the default");
    await db.execute(sql`UPDATE agent_configs SET voice_config = ${JSON.stringify(stored)}::jsonb WHERE user_id = ${uid}`);
    const res = await setPersona({ userId: uid, voice: TO });
    await ok(res, "A");
    assert.deepEqual((await res.json()).updatedFields, ["voice"], "A: the response is unchanged (columns asked for)");
    const after = await cfgOf(uid);
    assert.equal(after.voice, TO, "A: the column moved");
    const vc = after.voiceConfig as typeof stored;
    assert.equal(vc.voiceId, TO, "A: voice_config.voiceId = the column");
    assert.equal(vc.style, "calm", "A: the stored style survives");
    assert.deepEqual(vc, { ...stored, voiceId: TO }, "A: every other stored field survives");
  }

  // ── B. NULL voice_config: written, same as the dashboard route ──────────
  {
    const p = await seed();
    const d = await seed();
    assert.equal((await cfgOf(p)).voiceConfig, null, "B: starts NULL");
    assert.equal((await cfgOf(d)).voiceConfig, null, "B: the twin starts NULL");
    await ok(await setPersona({ userId: p, voice: TO }), "B persona");
    await ok(await dashPut(d, { voice: TO }), "B dashboard");
    const pa = await cfgOf(p);
    const da = await cfgOf(d);
    assert.equal(pa.voice, TO);
    assert.equal(da.voice, TO);
    const vc = pa.voiceConfig as { voiceId: string; style: string };
    assert.ok(vc, "B: voice_config written");
    assert.equal(vc.voiceId, TO, "B: voice_config.voiceId = the column");
    assert.equal(vc.style, DEFAULT_VOICE_STYLE, "B: the default style (nothing was stored)");
    assert.deepEqual(vc, fromInboundColumns(pa), "B: derived from the merged columns");
    assert.deepEqual(vc, da.voiceConfig, "B: identical to what the dashboard route writes");
    assert.deepEqual(pa.personaConfig, personaFromInbound(pa), "B/G: NULL persona written from the columns");
    assert.deepEqual(pa.personaConfig, da.personaConfig, "B/G: persona identical to the dashboard's");
  }

  // ── C. NULL voice_config, a save without `voice` ─────────────────────────
  {
    const p = await seed();
    const d = await seed();
    await ok(await setPersona({ userId: p, instructions: "Other mock instructions." }), "C persona");
    await ok(await dashPut(d, { instructions: "Other mock instructions." }), "C dashboard");
    const pa = await cfgOf(p);
    assert.equal(pa.voice, FROM, "C: the column untouched");
    assert.equal(pa.instructions, "Other mock instructions.");
    assert.deepEqual(pa.voiceConfig, fromInboundColumns(pa), "C: the stored voice written from the columns");
    assert.equal((pa.voiceConfig as { voiceId: string }).voiceId, FROM);
    assert.deepEqual(pa.voiceConfig, (await cfgOf(d)).voiceConfig, "C: identical to the dashboard route");
    assert.deepEqual(pa.personaConfig, personaFromInbound(pa), "C/G: NULL persona written from the columns");
    assert.deepEqual(pa.personaConfig, (await cfgOf(d)).personaConfig, "C/G: persona identical to the dashboard's");
  }

  // ── D. stored v2 voice: kept as stored ───────────────────────────────────
  {
    const p = await seed();
    const d = await seed();
    const v2Of = (uid: string) => cfgOf(uid).then((row) => {
      const r = parseVoiceV2(voiceV1ToV2({ ...fromInboundColumns(row), style: "calm" } as never));
      assert.ok(r.ok, r.ok ? "" : r.error);
      return r.value;
    });
    for (const uid of [p, d]) {
      await db.execute(sql`UPDATE agent_configs SET voice_config = ${JSON.stringify(await v2Of(uid))}::jsonb WHERE user_id = ${uid}`);
    }
    const before = (await cfgOf(p)).voiceConfig;
    await ok(await setPersona({ userId: p, voice: TO }), "D persona");
    await ok(await dashPut(d, { voice: TO }), "D dashboard");
    const pa = await cfgOf(p);
    assert.equal(pa.voice, TO, "D: the column moved");
    assert.deepEqual(pa.voiceConfig, before, "D: the stored v2 voice kept exactly");
    const da = await cfgOf(d);
    assert.equal(da.voice, TO);
    assert.deepEqual(da.voiceConfig, before, "D: the dashboard route keeps it too");
  }

  // ── E. the gate is unchanged ─────────────────────────────────────────────
  {
    const uid = await seed();
    const before = await cfgOf(uid);
    for (const secret of [null, "wrong-secret"]) {
      const res = await setPersona({ userId: uid, voice: TO }, secret);
      assert.equal(res.status, 401, `E: ${secret ?? "no"} secret refused`);
    }
    const after = await cfgOf(uid);
    assert.equal(after.voice, FROM, "E: nothing written (column)");
    assert.equal(after.voiceConfig, null, "E: nothing written (voice_config)");
    assert.equal(after.personaConfig, null, "E: nothing written (persona_config)");
    assert.equal(after.greetingInstructions, before.greetingInstructions, "E: nothing written (greeting)");
    assert.deepEqual(after.updatedAt, before.updatedAt, "E: nothing written (updatedAt)");
    // An account without agent_config: still 404, nothing created.
    const bare = id(0xa1ff);
    await db.execute(sql`INSERT INTO users (id, email, password_hash) VALUES (${bare}, 'bare@persona-voice.example.test', 'x')`);
    const res = await setPersona({ userId: bare, voice: TO, greetingInstructions: "Mock.", primaryLanguage: "fr" });
    assert.equal(res.status, 404, "E: no agent_config → 404");
    assert.equal(await cfgOf(bare), undefined, "E: no row created");
  }

  // ── F. stored persona: only the written fields change ───────────────────
  const GREETING = "Bonjour, new mock greeting.";
  {
    const p = await seed();
    const d = await seed();
    const storedOf = async (uid: string) => ({ ...personaFromInbound(await cfgOf(uid)), languages: ["he"] as const });
    for (const uid of [p, d]) {
      await db.execute(sql`UPDATE agent_configs SET persona_config = ${JSON.stringify(await storedOf(uid))}::jsonb WHERE user_id = ${uid}`);
    }
    const before = (await cfgOf(p)).personaConfig as ReturnType<typeof personaFromInbound>;
    assert.deepEqual(before.languages, ["he"], "F: the provoked stored persona");
    const body = { greetingInstructions: GREETING, primaryLanguage: "fr" };
    await ok(await setPersona({ userId: p, ...body }), "F persona");
    await ok(await dashPut(d, body), "F dashboard");
    const pa = await cfgOf(p);
    assert.equal(pa.greetingInstructions, GREETING, "F: the column moved");
    assert.equal(pa.primaryLanguage, "fr", "F: the column moved");
    const derived = personaFromInbound(pa);
    assert.deepEqual(
      pa.personaConfig,
      { ...before, primaryLanguage: "fr", greeting: derived.greeting },
      "F: the stored persona kept, only the written fields changed",
    );
    assert.equal((pa.personaConfig as { greeting: { text: string } }).greeting.text, GREETING);
    assert.deepEqual((pa.personaConfig as { languages: string[] }).languages, ["he"], "F: spoken languages kept");
    assert.deepEqual(pa.personaConfig, (await cfgOf(d)).personaConfig, "F: identical to the dashboard's");
    assert.equal(pa.voiceConfig !== null, true, "F: the voice refresh ran in the same update");
  }

  // ── H. a newer-version stored persona: replaced as the dashboard does ───
  {
    const p = await seed();
    const d = await seed();
    for (const uid of [p, d]) {
      const newer = { ...personaFromInbound(await cfgOf(uid)), version: 2, futureField: "mock" };
      await db.execute(sql`UPDATE agent_configs SET persona_config = ${JSON.stringify(newer)}::jsonb WHERE user_id = ${uid}`);
    }
    await ok(await setPersona({ userId: p, greetingInstructions: GREETING }), "H persona");
    await ok(await dashPut(d, { greetingInstructions: GREETING }), "H dashboard");
    const pa = await cfgOf(p);
    assert.deepEqual(pa.personaConfig, personaFromInbound(pa), "H: replaced by the persona derived from the columns");
    assert.deepEqual(pa.personaConfig, (await cfgOf(d)).personaConfig, "H: identical to the dashboard's");
  }

  console.log("persona voice_config DB test: OK");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
