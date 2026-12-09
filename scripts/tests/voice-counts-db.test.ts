// The receptionist voice counts against a THROWAWAY Postgres, through the
// real route (GET /api/admin/voice-counts) and the real query:
//   1. the gate: signed out 401, a tenant 403 (the repo's requireAdmin);
//   2. seeded agent_configs rows → exactly the expected counts: warm, calm,
//      NULL, a voiceId drift, a '' column defaulting to the default voice
//      (no drift) and to a different stored voice (drift), a v1 row with no
//      style (unreadable: counted nowhere), a v2 calm row; personas: NULL
//      (nowhere), stored = columns, a different greeting, an unreadable one
//      (nowhere), an unknown column language defaulting to fr (no drift), a
//      different name;
//   3. the body is STRUCTURALLY the four counts: exactly the keys
//      nonWarmStyle / noStoredVoice / voiceIdDrift / personaDrift, each an
//      integer; no seeded account id, e-mail, name or voice id appears in it;
//   4. nothing is written: every public table's md5 is identical before and
//      after all the calls (events included: the unreadable row raises no
//      voice_contract_fallback event), agent_configs.updated_at unchanged —
//      each of these sensors first PROVEN to see a real write (a fallback
//      event through the real reader + sink, an updated_at bump).
// Provoked DB states (declared): agent_configs rows with a NULL voice_config,
// a '' voice column, a v1 voice_config without `style` (unreadable), a v2
// voice_config, a persona_config differing from its columns, an unreadable
// persona_config, a primary_language 'xx' (mock). The session is a module double. Plain `npm test`
// skips it. Run it with:  bash scripts/voice-counts-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.com).

import assert from "node:assert/strict";

const url = process.env.VOICE_COUNTS_DB_TEST_URL;
if (!url) {
  console.log("skip: voice counts DB part (no VOICE_COUNTS_DB_TEST_URL — see scripts/voice-counts-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __voiceCountsHooks?: boolean }).__voiceCountsHooks) {
  throw new Error("module hooks missing: run through scripts/voice-counts-db.sh");
}
process.env.DATABASE_URL = url;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network disabled in voice-counts-db: ${String(input)}`);
}) as typeof fetch;

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x7c0);
const TENANT = id(0x7c1);

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { DEFAULT_VOICE_ID } = await import("../../lib/voice/public");
  const { readStoredVoice, voiceModule } = await import("../../lib/voice/read");
  const { personaFromInbound } = await import("../../lib/persona/adapters");
  const { VOICE_COUNT_KEYS } = await import("../../lib/admin/voice-counts-policy");
  const route = await import("../../app/api/admin/voice-counts/route");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => (await db.execute(q)) as unknown as Row[];

  // ── Seed ────────────────────────────────────────────────────────────────
  const v1 = (over: Record<string, unknown> = {}) => ({ ...DEFAULT_VOICE, ...over });
  const noStyle: Record<string, unknown> = { ...v1({ voiceId: "cedar" }) };
  delete noStyle.style;
  const v2Calm = voiceModule.voiceV1ToV2(v1({ style: "calm" }) as typeof DEFAULT_VOICE);
  // The persona the seeded columns read as (agent_name '', fr, the mock
  // greeting, disclosure on with no text).
  const same = personaFromInbound({
    agentName: "",
    primaryLanguage: "fr",
    greetingInstructions: "Mock greeting.",
    aiDisclosureEnabled: true,
    aiDisclosureText: "",
  });
  // [account n, voice column, voice_config (null = NULL), persona_config (null = NULL), primary_language]
  const cases: Array<[number, string, unknown, unknown, string]> = [
    [1, "marin", v1(), null, "fr"], // warm, same voice, NULL persona: counted nowhere
    [2, "marin", v1({ style: "calm" }), same, "fr"], // (a); persona = columns
    [3, "marin", null, { ...same, greeting: { mode: "custom", text: "Other mock greeting." } }, "fr"], // (b) + (d)
    [4, "marin", v1({ voiceId: "cedar" }), { not: "a persona" }, "fr"], // (c); unreadable persona: nowhere
    [5, "", v1({ voiceId: DEFAULT_VOICE_ID }), same, "xx"], // '' → default = stored; 'xx' → fr = stored: nothing
    [6, "", v1({ voiceId: "ash" }), { ...same, name: "Mock Other" }, "fr"], // (c) + (d)
    [7, "marin", noStyle, null, "fr"], // v1 without style: unreadable, counted nowhere
    [8, "marin", v2Calm, null, "fr"], // v2 calm: (a)
  ];
  const expected = { nonWarmStyle: 2, noStoredVoice: 1, voiceIdDrift: 2, personaDrift: 2 };
  const emails: string[] = ["counts-admin@example.com", "counts-tenant@example.com"];
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, display_name) VALUES
    (${ADMIN}, ${emails[0]}, 'x', 'admin', true, 'Counts Admin'),
    (${TENANT}, ${emails[1]}, 'x', 'user', true, 'Counts Tenant')`);
  const names: string[] = ["Counts Admin", "Counts Tenant"];
  for (const [n, voice, cfg, persona, language] of cases) {
    const uid = id(0x7d0 + n);
    const email = `counts-${n}@example.com`;
    const name = `Counts Account ${n}`;
    emails.push(email);
    names.push(name);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, display_name)
      VALUES (${uid}, ${email}, 'x', 'user', true, ${name})`);
    await db.execute(sql`INSERT INTO agent_configs
        (user_id, instructions, greeting_instructions, voice, voice_config, persona_config, primary_language)
      VALUES (${uid}, 'Mock persona.', 'Mock greeting.', ${voice},
              ${cfg === null ? null : JSON.stringify(cfg)}::jsonb,
              ${persona === null ? null : JSON.stringify(persona)}::jsonb, ${language})`);
  }
  const seeded = await rows(sql`SELECT id, user_id, voice, voice_config FROM agent_configs`);
  assert.equal(seeded.length, cases.length);
  assert.equal(seeded.filter((r) => r.voice === "").length, 2, "two '' voice columns stored");
  assert.equal(seeded.filter((r) => r.voice_config === null).length, 1, "one NULL voice_config stored");
  const stored = await rows(sql`SELECT count(*)::int AS n FROM agent_configs WHERE persona_config IS NOT NULL`);
  assert.equal(stored[0]!.n, 5, "five persona_config rows stored");

  // ── The "nothing written" snapshot ──────────────────────────────────────
  const tables = (await rows(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)).map(
    (r) => String(r.tablename),
  );
  assert.ok(tables.includes("agent_configs") && tables.includes("events"));
  const snapshot = async () => {
    const out: Record<string, string> = {};
    for (const t of tables) {
      const [r] = await rows(
        sql.raw(`SELECT count(*)::text || ':' || coalesce(md5(string_agg(x::text, ',' ORDER BY x::text)), '') AS h FROM "${t}" x`),
      );
      out[t] = String(r!.h);
    }
    return out;
  };
  const updatedAt = () => rows(sql`SELECT id, updated_at::text AS u FROM agent_configs ORDER BY id`);
  // SENSOR PROOF (an absence check first proves it sees a presence): two real
  // writes through the paths the "nothing written" checks watch, and each
  // check DOES change; the baseline is taken after them.
  //   a) the call path's reader (readStoredVoice, its DEFAULT fire-and-forget
  //      sink → events) on an unreadable voice, under a sensor row identity
  //      (not a seeded row's: a leak by the counts would not be deduplicated
  //      away), then the same 300 ms wait as below;
  //   b) an agent_configs.updated_at bump.
  const fallbackCount = async () =>
    Number((await rows(sql`SELECT count(*)::int AS n FROM events WHERE event = 'voice_contract_fallback'`))[0]!.n);
  const s0 = await snapshot();
  const u0 = await updatedAt();
  assert.equal(await fallbackCount(), 0);
  readStoredVoice(noStyle, "voice_counts_sensor", { kind: "agent_config", id: id(0x7ff), userId: TENANT });
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(await fallbackCount(), 1, "sensor: the reader's fallback event lands within the wait");
  await db.execute(sql`UPDATE agent_configs SET updated_at = updated_at + interval '1 second'
    WHERE user_id = ${id(0x7d1)}`);
  const s1 = await snapshot();
  assert.notEqual(s1.events, s0.events, "sensor: the events md5 sees a write");
  assert.notEqual(s1.agent_configs, s0.agent_configs, "sensor: the agent_configs md5 sees a write");
  assert.notDeepEqual(await updatedAt(), u0, "sensor: the updated_at check sees a write");
  console.log("ok: sensors see a presence (fallback event, events md5, agent_configs md5, updated_at)");

  const before = s1;
  const beforeUpdated = await updatedAt();
  const beforeFallbacks = await fallbackCount();

  const as = (userId: string | null) => {
    g.__campgateSession = userId ? { user: { id: userId } } : null;
  };
  const get = async () => {
    const res = await route.GET();
    return { status: res.status, text: await res.text() };
  };

  // ── 1. The gate ─────────────────────────────────────────────────────────
  as(null);
  assert.equal((await get()).status, 401, "signed out → 401");
  for (const n of [0, 2]) {
    as(n === 0 ? TENANT : id(0x7d0 + n));
    const r = await get();
    assert.equal(r.status, 403, "a tenant → 403");
    assert.ok(!r.text.includes("nonWarmStyle"), "a refusal carries no count");
  }
  console.log("ok: signed out 401, tenants 403");

  // ── 2 + 3. The counts, structurally ─────────────────────────────────────
  as(ADMIN);
  const r = await get();
  assert.equal(r.status, 200);
  const body = JSON.parse(r.text) as Record<string, unknown>;
  assert.equal(typeof body, "object");
  assert.ok(!Array.isArray(body));
  assert.deepEqual(Object.keys(body).sort(), [...VOICE_COUNT_KEYS].sort(), "only the four count keys");
  for (const k of VOICE_COUNT_KEYS) assert.ok(Number.isInteger(body[k]), `${k} is an integer`);
  assert.deepEqual(body, expected);
  const leaks = [ADMIN, TENANT, ...cases.map(([n]) => id(0x7d0 + n)), ...seeded.map((s) => String(s.id)), ...emails, ...names, "cedar", "ash", "marin", "Mock", "greeting"]
    .filter((s) => r.text.includes(s));
  assert.deepEqual(leaks, [], "no id / e-mail / name / voice id in the body");
  console.log(`ok: admin 200 ${r.text} — exactly the expected counts, four integer keys only`);

  // ── 4. Nothing written ──────────────────────────────────────────────────
  await new Promise((res) => setTimeout(res, 300)); // a fire-and-forget event would land by now
  assert.deepEqual(await snapshot(), before, "every table identical (events included)");
  assert.deepEqual(await updatedAt(), beforeUpdated, "agent_configs.updated_at unchanged");
  assert.equal(await fallbackCount(), beforeFallbacks, "no voice_contract_fallback event for the unreadable row");
  console.log(`ok: nothing written (${tables.length} tables identical)`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
