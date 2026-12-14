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
//      event through the real reader + sink, an updated_at bump);
//   5. the FIFTH value, staleNumbers (lib/connectors/stale-numbers.ts): null
//      with no reconciliation state; the state of a run that CHECKED → its
//      count; the state of a run that SKIPPED → null (never its old count,
//      never a zero); a tenant 403; nothing written (the app_settings md5
//      sensor first proven on the planted row);
//   6. the SIXTH value, retiringModel (lib/admin/voice-counts.ts
//      countRetiringModelAccounts): an account storing the retiring id
//      "gpt-realtime" → counted (n = 1); one storing the default marker
//      "gpt-realtime-2" (LEGACY_DEFAULT_OPENAI_MODEL, resolved before any
//      call, never sent) → not counted; one storing "gpt-realtime-2.1" → not
//      counted; a padded " gpt-realtime " → not counted (a literal match);
//      the other counts unchanged; a tenant 403; nothing written;
//   7. the SEVENTH value, configFallbacks30d (countConfigFallbacks): at a
//      FIXED instant, config_fallback_used events at now, now − 30 d exactly
//      and now − 1 d are counted; now − 30 d − 1 ms, now + 1 ms and another
//      event name (voice_contract_fallback) are not. Through the route (the
//      real clock): events 1 d and 29 d ago counted, 31 d ago not; a tenant
//      403; nothing written;
//   8. the EIGHTH value, languageRows: no stored language
//      table → 0; a stored OpenAI model row without "he" → 1; a stored table
//      keeping every default → 0; an invalid stored table → { state:
//      "invalid" } (never a 0), with NO alert; a tenant 403; nothing written.
// Provoked DB states (declared): agent_configs rows with a NULL voice_config,
// a '' voice column, a v1 voice_config without `style` (unreadable), a v2
// voice_config, a persona_config differing from its columns, an unreadable
// persona_config, a primary_language 'xx' (mock); the reconciliation's
// app_settings provider_numbers_stale_state row (5: checked, then skipped);
// agent_configs rows storing the models of 6 (mock accounts); events rows
// (config_fallback_used and one voice_contract_fallback) at the instants of 7;
// the app_settings engine language table of 8 (mock model ids). The session is a module double. Plain `npm test`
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
  const { DEFAULT_VOICE_ID } = await import("../../lib/voice/stored-defaults");
  const { readStoredVoice, voiceModule } = await import("../../lib/voice/read");
  const { personaFromInbound } = await import("../../lib/persona/adapters");
  const { VOICE_COUNT_KEYS, VOICE_COUNTS_RESPONSE_KEYS } = await import("../../lib/admin/voice-counts-policy");
  const route = await import("../../app/api/admin/voice-counts/route");
  const { countConfigFallbacks } = await import("../../lib/admin/voice-counts");
  const { SETTING_KEYS } = await import("../../lib/settings");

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
  assert.deepEqual(Object.keys(body).sort(), [...VOICE_COUNTS_RESPONSE_KEYS].sort(), "only the four count keys + staleNumbers");
  for (const k of VOICE_COUNT_KEYS) assert.ok(Number.isInteger(body[k]), `${k} is an integer`);
  // No reconciliation has run in this database: the fifth value is « not checked », never a zero.
  // Every seeded row stores the column default (the marker): no retiring model counted.
  assert.deepEqual(body, { ...expected, staleNumbers: null, retiringModel: 0, configFallbacks30d: 0, languageRows: { state: "ok", n: 0 } });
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

  // ── 5. The FIFTH value (phone rows the carrier no longer lists) ─────────
  // The state row the daily reconciliation writes (provoked here by SQL:
  // lib/connectors/stale-numbers.ts StaleState). SENSOR first: the
  // app_settings md5 sees the planted row.
  const STATE_KEY = "provider_numbers_stale_state";
  const plant = async (state: Record<string, unknown>) => {
    const value = JSON.stringify(state);
    await db.execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES (${STATE_KEY}, ${value}, now())
      ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = now()`);
  };
  const T = Date.parse("2026-12-09T05:05:00Z");
  const checkedState = { lastRunAt: T, lastRunChecked: true, skipReason: null, count: 2, announced: ["+15550007001", "+15550007002"], since: T, lastAlertAt: T, consecutiveSkips: 0, blindAlertAt: null };
  const a0 = (await snapshot()).app_settings;
  await plant(checkedState);
  const a1 = await snapshot();
  assert.notEqual(a1.app_settings, a0, "sensor: the app_settings md5 sees a write");
  as(ADMIN);
  const c = await get();
  assert.equal(c.status, 200);
  const cBody = JSON.parse(c.text) as Record<string, unknown>;
  assert.deepEqual(cBody, { ...expected, staleNumbers: 2, retiringModel: 0, configFallbacks30d: 0, languageRows: { state: "ok", n: 0 } }, "the last run checked: its count");
  assert.ok(!c.text.includes("+1555") && !c.text.includes("PN"), "a count only: no number in the body");
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(await snapshot(), a1, "reading the fifth value writes nothing");
  // The last run SKIPPED: the state keeps its old count, the body says null (never the stale 2, never a 0).
  await plant({ ...checkedState, lastRunAt: T + 86_400_000, lastRunChecked: false, skipReason: "list_failed", consecutiveSkips: 1 });
  const a2 = await snapshot();
  const k = await get();
  assert.equal(k.status, 200);
  assert.deepEqual(JSON.parse(k.text), { ...expected, staleNumbers: null, retiringModel: 0, configFallbacks30d: 0, languageRows: { state: "ok", n: 0 } }, "the last run skipped: null");
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(await snapshot(), a2, "still nothing written");
  as(TENANT);
  const t = await get();
  assert.equal(t.status, 403);
  assert.ok(!t.text.includes("staleNumbers"), "a tenant gets no fifth value either");
  console.log("ok: the fifth value — a count when the last run checked, null when it skipped; admin-only, nothing written");

  // ── 6. The SIXTH value (accounts with a stored model on the retiring list) ──
  // Mock accounts, each with a warm stored voice = its column and no persona:
  // counted nowhere in the four voice counts.
  const MODELS: Array<[number, string]> = [
    [0x7e1, "gpt-realtime"], // on the retiring list, an explicit id: counted
    [0x7e2, "gpt-realtime-2"], // the default marker: resolved before any call, not counted
    [0x7e3, "gpt-realtime-2.1"], // the offered latest: not counted
    [0x7e4, " gpt-realtime "], // padded: not literally a listed id, not counted
  ];
  for (const [n, model] of MODELS) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, display_name)
      VALUES (${id(n)}, ${`retiring-${n}@example.com`}, 'x', 'user', true, ${`Retiring Account ${n}`})`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, voice, voice_config, model)
      VALUES (${id(n)}, 'Mock persona.', 'Mock greeting.', 'marin', ${JSON.stringify(v1())}::jsonb, ${model})`);
  }
  const storedModels = (await rows(sql`SELECT model FROM agent_configs WHERE user_id IN (${id(0x7e1)}, ${id(0x7e2)}, ${id(0x7e3)}, ${id(0x7e4)}) ORDER BY user_id`)).map(
    (x) => String(x.model),
  );
  assert.deepEqual(storedModels, MODELS.map(([, m]) => m), "the four models stored as seeded");
  const m0 = await snapshot();
  as(ADMIN);
  const m = await get();
  assert.equal(m.status, 200);
  assert.deepEqual(JSON.parse(m.text), { ...expected, staleNumbers: null, retiringModel: 1, configFallbacks30d: 0, languageRows: { state: "ok", n: 0 } }, "n = 1: only the literal retiring id");
  assert.ok(!m.text.includes("gpt-realtime"), "a count only: no model id in the body");
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(await snapshot(), m0, "reading the sixth value writes nothing");
  as(TENANT);
  const mt = await get();
  assert.equal(mt.status, 403);
  assert.ok(!mt.text.includes("retiringModel"), "a tenant gets no sixth value");
  console.log("ok: the sixth value — the retiring id counted, the marker / the latest / a padded id not; admin-only, nothing written");

  // ── 7. The SEVENTH value (fallback-config uses in the last 30 days) ──────
  const DAY = 24 * 3600_000;
  const plantEvent = async (event: string, at: Date) => {
    await db.execute(sql`INSERT INTO events (source, event, message, metadata, level, created_at)
      VALUES ('agent', ${event}, 'Mock fallback event.', ${JSON.stringify({ code: "http_500", outbound: false })}::jsonb, 'error', ${at.toISOString()})`);
  };
  // 7a. A fixed instant: the window's edges, directly on the query.
  const FIXED = new Date("2026-06-15T12:00:00Z");
  const before7 = await countConfigFallbacks(FIXED);
  assert.equal(before7, 0, "no fallback event seeded yet");
  for (const at of [FIXED, new Date(FIXED.getTime() - 30 * DAY), new Date(FIXED.getTime() - DAY)]) await plantEvent("config_fallback_used", at);
  assert.equal(await countConfigFallbacks(FIXED), 3, "sensor + edges: now, now − 30 d exactly and now − 1 d are counted");
  await plantEvent("config_fallback_used", new Date(FIXED.getTime() - 30 * DAY - 1));
  await plantEvent("config_fallback_used", new Date(FIXED.getTime() + 1));
  await plantEvent("voice_contract_fallback", new Date(FIXED.getTime() - DAY));
  assert.equal(await countConfigFallbacks(FIXED), 3, "30 d + 1 ms ago, 1 ms after now and another event name: not counted");
  // 7b. Through the route (its real clock): far from the fixed instant above, so none of 7a counts.
  const now = Date.now();
  for (const ago of [DAY, 29 * DAY, 31 * DAY]) await plantEvent("config_fallback_used", new Date(now - ago));
  const f0 = await snapshot();
  as(ADMIN);
  const f = await get();
  assert.equal(f.status, 200);
  assert.deepEqual(JSON.parse(f.text), { ...expected, staleNumbers: null, retiringModel: 1, configFallbacks30d: 2, languageRows: { state: "ok", n: 0 } }, "1 d and 29 d ago counted, 31 d ago not");
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(await snapshot(), f0, "reading the seventh value writes nothing");
  as(TENANT);
  const ft = await get();
  assert.equal(ft.status, 403);
  assert.ok(!ft.text.includes("configFallbacks30d"), "a tenant gets no seventh value");
  console.log("ok: the seventh value — the 30-day window's edges at a fixed instant, the route's count; admin-only, nothing written");

  // ── 8. The EIGHTH value (stored language rows dropping a default language) ──
  // Provoked by SQL: the app_settings engine language table (mock rows).
  const LANG_KEY = SETTING_KEYS.ENGINE_LANGUAGES;
  const after7 = { ...expected, staleNumbers: null, retiringModel: 1, configFallbacks30d: 2 };
  const plantLanguages = async (value: string) => {
    await db.execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES (${LANG_KEY}, ${value}, now())
      ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = now()`);
  };
  const langBody = async () => {
    as(ADMIN);
    const res = await get();
    assert.equal(res.status, 200);
    return JSON.parse(res.text) as Record<string, unknown>;
  };
  // No stored table: the defaults are in force → 0.
  assert.deepEqual(await langBody(), { ...after7, languageRows: { state: "ok", n: 0 } }, "the default table → 0");
  // A stored OpenAI model row without "he" (the release condition's case) → 1. SENSOR: the md5 sees the write.
  const l0 = (await snapshot()).app_settings;
  await plantLanguages(JSON.stringify({ openai: { "*": ["fr", "en", "he"], "mock-openai-model": ["fr", "en"] }, gemini: { "*": ["fr", "en"] }, xai: { "*": ["fr", "en"] } }));
  const l1 = await snapshot();
  assert.notEqual(l1.app_settings, l0, "sensor: the app_settings md5 sees the planted table");
  assert.deepEqual(await langBody(), { ...after7, languageRows: { state: "ok", n: 1 } }, "a stored model row without he → 1");
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(await snapshot(), l1, "reading the eighth value writes nothing");
  // A stored table that keeps every default (a row adding a language) → 0.
  await plantLanguages(JSON.stringify({ openai: { "*": ["fr", "en", "he"], "mock-openai-model": ["fr", "en", "he", "es"] }, gemini: { "*": ["fr", "en"] }, xai: { "*": ["fr", "en"] } }));
  assert.deepEqual(await langBody(), { ...after7, languageRows: { state: "ok", n: 0 } }, "a stored table keeping the defaults → 0");
  // An INVALID stored table: the defaults are served (→ 0) and the count raises NO alert (nothing written).
  await plantLanguages("{not json");
  const l2 = await snapshot();
  assert.deepEqual(await langBody(), { ...after7, languageRows: { state: "invalid" } }, "an invalid table → its own state, never a 0");
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(await snapshot(), l2, "an invalid table: no alert, nothing written");
  as(TENANT);
  const lt = await get();
  assert.equal(lt.status, 403);
  assert.ok(!lt.text.includes("languageRows"), "a tenant gets no eighth value");
  console.log("ok: the eighth value — the defaults 0, a stored model row without he 1, a kept table 0, an invalid one its own state with no alert; admin-only, nothing written");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
