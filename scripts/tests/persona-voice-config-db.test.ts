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
//      dashboard does (keepUnstored keeps nothing it cannot parse);
//   I. EVERY writer of a voice / persona column (dashboard config, admin
//      config, internal-set-persona, internal-apply-default-prompt,
//      onboarding/provision, onboarding/profile), from a row whose stored
//      contracts are out of step (stored voiceId != column, style "calm",
//      spoken languages ["he"]): after the write, voice_config and
//      persona_config deep-equal the helpers' output on the row's columns;
//   J. SIGN-UP (provision, profile) from the sign-up state (both contracts
//      NULL): the response is byte-equal to the PINNED fixture
//      (fixtures/persona-voice-config/signup-responses.json), no redirect;
//      what is new in the row is EXACTLY voice_config + persona_config
//      (derived from the columns), besides the language and updated_at;
//   K. provision's transaction wraps ONLY the row read + the update: a SPY
//      records the transaction (callback entry / exit, commit / rollback) and
//      every external call (number provider = Twilio + LiveKit trunk, e-mail,
//      fetch) on one timeline; none happens between BEGIN and COMMIT; the
//      purchase + trunk come before, the welcome e-mail after;
//   L. a FAILURE inside that transaction (a trigger makes the update throw):
//      the response is W1's fixed code, byte-equal to the pinned fixture
//      (500 {"error":"number_unavailable"}); no SQL, "Failed query", param or
//      trigger text reaches the client; the number is released, the
//      agent_configs row and the users row are untouched, the transaction
//      rolled back; the phone_numbers row written before the transaction is
//      DELETED in the same failure path (no orphan row), and a RETRY of the
//      same sign-up step succeeds (200, its row written);
//   N. the WELCOME STEP's company name (onboarding/profile): fills the company
//      sheet's name when it is empty (business + company_sheet, the rest of
//      the sheet kept), never replaces one, and an empty field writes nothing.
// No data step: rows already out of step are not rewritten by this change.
// PROVOKED DB STATES (written by SQL, never by the app): the stored v1 voice
// of A (style "calm"), the stored v2 voice of D, the stored persona of F and
// the newer-version persona of H, the out-of-step contracts of I, the
// failing trigger of L (created, then dropped), one phone_numbers row planted
// then deleted in L (the absence sensor's presence check).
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
if (!(globalThis as { __personaVoiceConfigHooks?: boolean }).__personaVoiceConfigHooks) throw new Error("module hooks missing: run through scripts/persona-voice-config-db.sh");
process.env.DATABASE_URL = url;
const SECRET = "mock-internal-secret";
process.env.INTERNAL_SECRET = SECRET;

// The doubles' e-mail needs a (mock) key + sender to be exercised at all.
process.env.RESEND_API_KEY = "re_mock_persona_voice";
process.env.EMAIL_FROM = "Mock <noreply@persona-voice.example.test>";

// Nothing leaves the process; every attempt is recorded on the spy timeline.
const spy = globalThis as { __spyLog?: string[] };
globalThis.fetch = (async (input: RequestInfo | URL) => {
  (spy.__spyLog ??= []).push(`fetch:${typeof input === "string" ? input : input instanceof URL ? input.href : input.url}`);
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
  const adminConfig = await import("../../app/api/admin/configs/[userId]/route");
  const applyDefault = await import("../../app/api/admin/internal-apply-default-prompt/route");
  const provision = await import("../../app/api/onboarding/provision/route");
  const profile = await import("../../app/api/onboarding/profile/route");
  const { inboundLegacyVoiceUpdates } = await import("../../lib/voice/route-writes");
  const { inboundPersonaAfterLegacy } = await import("../../lib/persona/store");
  const { slugForVoice } = await import("../../lib/voice/voice-slugs");
  const slugOfStored = (v: string) => slugForVoice(v)!;
  const { readFileSync } = await import("node:fs");
  const pinned = JSON.parse(readFileSync(new URL("./fixtures/persona-voice-config/signup-responses.json", import.meta.url), "utf8")) as Record<string, { status: number; body: string }>;

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const cfgOf = async (uid: string) => (await db.select().from(agentConfigs).where(eq(agentConfigs.userId, uid)).limit(1))[0];
  const paidUntil = new Date(Date.now() + 30 * 86_400_000).toISOString();
  let n = 0;
  const seed = async (role = "user") => {
    const uid = id(0xa100 + n++);
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
      VALUES (${uid}, ${`${uid.slice(-4)}@persona-voice.example.test`}, 'x', ${role}, 'premium', 'active', 'monthly', ${paidUntil}, true, 'en')`);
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

  // ── D. stored v2 voice: kept, its voice MIRRORED from the moved column ──
  // (#764, the drift closure: before it, the v2 voiceId stayed on the old
  // voice while the column moved; the style / everything else is kept.)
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
    assert.equal((before as { voiceId: string }).voiceId, FROM, "D: presence: the stored v2 voice started on the old voice");
    assert.deepEqual(pa.voiceConfig, { ...(before as object), voiceId: TO }, "D: the stored v2 voice kept, its voiceId mirrored from the column");
    const da = await cfgOf(d);
    assert.equal(da.voice, TO);
    assert.deepEqual(da.voiceConfig, { ...(before as object), voiceId: TO }, "D: the dashboard route mirrors it the same way");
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

  // ── I. every writer: stored contracts = the helpers' output ─────────────
  const ADMIN = await seed("admin");
  const as = (uid: string) => (g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@persona-voice.example.test` } });
  const post = (path: string, body: unknown, secret = false) =>
    new NextRequest(`http://localhost${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...(secret ? { "x-internal-secret": SECRET } : {}) } });
  const outOfStep = async (uid: string) => {
    const row = await cfgOf(uid);
    // PROVOKED DB STATE: contracts out of step with the columns.
    const voice = { ...fromInboundColumns(row), voiceId: "ash", style: "calm" };
    const personaStored = { ...personaFromInbound(row), greeting: { mode: "custom", text: "Stale stored greeting." }, languages: ["he"] };
    await db.execute(sql`UPDATE agent_configs SET voice_config = ${JSON.stringify(voice)}::jsonb, persona_config = ${JSON.stringify(personaStored)}::jsonb WHERE user_id = ${uid}`);
    return cfgOf(uid);
  };
  const expectInStep = async (uid: string, before: Awaited<ReturnType<typeof cfgOf>>, label: string, moved: (a: typeof before) => void) => {
    const after = await cfgOf(uid);
    moved(after);
    const voice = inboundLegacyVoiceUpdates({ ...after, voiceConfig: before.voiceConfig }, {}).voiceConfig;
    const refreshed = inboundPersonaAfterLegacy({ ...after, personaConfig: before.personaConfig }, {});
    // A reset keeps no previous sentence behind « Automatique »; every other writer does.
    const personaCfg = label.includes("internal-apply-default-prompt") ? { ...refreshed, greeting: { mode: "auto", text: "" } } : refreshed;
    assert.deepEqual(after.voiceConfig, voice, `${label}: voice_config = the helper's output on the columns`);
    assert.deepEqual(after.personaConfig, personaCfg, `${label}: persona_config = the helper's output on the columns`);
    assert.equal((after.voiceConfig as { voiceId: string }).voiceId, after.voice, `${label}: voiceId follows the column`);
    assert.equal((after.voiceConfig as { style: string }).style, "calm", `${label}: style kept`);
    assert.deepEqual((after.personaConfig as { languages: string[] }).languages, ["he"].filter((l) => l !== after.primaryLanguage), `${label}: spoken languages kept`);
  };
  const writers: Array<{ label: string; run: (uid: string) => Promise<Response>; moved: (a: Awaited<ReturnType<typeof cfgOf>>) => void }> = [
    { label: "dashboard config", run: async (uid) => { as(uid); try { return await dashConfig.PUT(new NextRequest("http://localhost/api/dashboard/config", { method: "PUT", body: JSON.stringify({ greetingInstructions: GREETING }), headers: { "content-type": "application/json" } })); } finally { g.__campgateSession = null; } }, moved: (a) => assert.equal(a.greetingInstructions, GREETING) },
    { label: "admin config", run: async (uid) => { as(ADMIN); try { return await adminConfig.PUT(new NextRequest(`http://localhost/api/admin/configs/${uid}`, { method: "PUT", body: JSON.stringify({ greetingInstructions: GREETING }), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ userId: uid }) }); } finally { g.__campgateSession = null; } }, moved: (a) => assert.equal(a.greetingInstructions, GREETING) },
    { label: "internal-set-persona", run: (uid) => persona.POST(post("/api/admin/internal-set-persona", { userId: uid, voice: TO, greetingInstructions: GREETING }, true)), moved: (a) => { assert.equal(a.voice, TO); assert.equal(a.greetingInstructions, GREETING); } },
    { label: "internal-apply-default-prompt", run: (uid) => applyDefault.POST(post("/api/admin/internal-apply-default-prompt", { userId: uid }, true)), moved: (a) => assert.notEqual(a.greetingInstructions, "Hello, Mock here.") },
    { label: "onboarding/provision", run: async (uid) => { as(uid); try { return await provision.POST(post("/api/onboarding/provision", { phoneNumber: `+1555019${(9100 + n).toString()}`, countryCode: "US", primaryLanguage: "fr" })); } finally { g.__campgateSession = null; } }, moved: (a) => assert.equal(a.primaryLanguage, "fr") },
    { label: "onboarding/profile", run: async (uid) => { as(uid); try { return await profile.POST(post("/api/onboarding/profile", { primaryLanguage: "fr" })); } finally { g.__campgateSession = null; } }, moved: (a) => assert.equal(a.primaryLanguage, "fr") },
  ];
  for (const w of writers) {
    const uid = await seed();
    const before = await outOfStep(uid);
    await ok(await w.run(uid), `I ${w.label}`);
    await expectInStep(uid, before, `I ${w.label}`, w.moved);
  }

  // ── J. sign-up: pinned responses, exactly the contracts new in the row ──
  const signup: Array<{ name: "provision" | "profile"; run: (uid: string) => Promise<Response> }> = [
    { name: "provision", run: async (uid) => { as(uid); try { return await provision.POST(post("/api/onboarding/provision", { phoneNumber: "+15550199001", countryCode: "US", primaryLanguage: "fr" })); } finally { g.__campgateSession = null; } } },
    { name: "profile", run: async (uid) => { as(uid); try { return await profile.POST(post("/api/onboarding/profile", { primaryLanguage: "fr" })); } finally { g.__campgateSession = null; } } },
  ];
  for (const sgn of signup) {
    const uid = await seed();
    const before = await cfgOf(uid);
    assert.equal(before.voiceConfig, null, `J ${sgn.name}: the sign-up state (no stored voice)`);
    assert.equal(before.personaConfig, null, `J ${sgn.name}: the sign-up state (no stored persona)`);
    const res = await sgn.run(uid);
    assert.equal(res.status, pinned[sgn.name].status, `J ${sgn.name}: status pinned`);
    assert.equal(res.headers.get("location"), null, `J ${sgn.name}: no redirect`);
    assert.equal(await res.text(), pinned[sgn.name].body, `J ${sgn.name}: body byte-equal to the pinned fixture`);
    const after = await cfgOf(uid);
    const changed = Object.keys(after).filter((k) => JSON.stringify((after as Record<string, unknown>)[k]) !== JSON.stringify((before as Record<string, unknown>)[k])).sort();
    assert.deepEqual(changed, ["personaConfig", "primaryLanguage", "updatedAt", "voiceConfig"], `J ${sgn.name}: exactly what is new in the row`);
    assert.deepEqual(after.voiceConfig, fromInboundColumns(after), `J ${sgn.name}: voice_config derived from the columns`);
    assert.deepEqual(after.personaConfig, personaFromInbound(after), `J ${sgn.name}: persona_config derived from the columns`);
  }
  const calls = (globalThis as { __mockProviderCalls?: string[] }).__mockProviderCalls ?? [];
  assert.ok(calls.every((c) => !c.startsWith("release")), `no rollback (${calls.join(", ")})`);

  // ── K. the provision transaction holds no external call ─────────────────
  // The class the APP's db really is: under tsx, lib/db.ts loads drizzle's CJS
  // build (drizzle-orm/pg-core/db.cjs) while `await import("drizzle-orm/pg-core")`
  // here gets the ESM build: two different PgDatabase classes (measured). So
  // the CJS copy is patched, and a probe proves the patch reaches the app's db.
  const { createRequire } = await import("node:module");
  const { PgDatabase } = createRequire(import.meta.url)("drizzle-orm/pg-core") as typeof import("drizzle-orm/pg-core");
  const proto = PgDatabase.prototype as unknown as { transaction: (fn: (tx: unknown) => Promise<unknown>, cfg?: unknown) => Promise<unknown>; __spyProbe?: () => boolean };
  proto.__spyProbe = () => true;
  assert.equal(typeof (db as unknown as { __spyProbe?: unknown }).__spyProbe, "function", "K: the patched PgDatabase is the app db's class");
  delete proto.__spyProbe;
  const realTransaction = proto.transaction;
  const log = (e: string) => (spy.__spyLog ??= []).push(e);
  proto.transaction = async function (this: unknown, fn: (tx: unknown) => Promise<unknown>, cfg?: unknown) {
    log("tx:begin");
    try {
      const r = await realTransaction.call(this, async (tx: unknown) => {
        log("tx:callback-enter");
        try {
          return await fn(tx);
        } finally {
          log("tx:callback-exit");
        }
      }, cfg);
      log("tx:commit");
      return r;
    } catch (e) {
      log("tx:rollback");
      throw e;
    }
  };
  const isExternal = (e: string) => e.startsWith("provider:") || e.startsWith("email:") || e.startsWith("fetch:");
  try {
    const uid = await seed();
    spy.__spyLog = [];
    as(uid);
    let res: Response;
    try {
      res = await provision.POST(post("/api/onboarding/provision", { phoneNumber: "+15550199002", countryCode: "US", primaryLanguage: "fr" }));
    } finally {
      g.__campgateSession = null;
    }
    await ok(res, "K provision");
    const t = [...(spy.__spyLog ?? [])];
    const begin = t.indexOf("tx:begin");
    const commit = t.indexOf("tx:commit");
    assert.ok(begin >= 0 && commit > begin, `K: the transaction ran and committed (${t.join(" | ")})`);
    // Every transaction window of the request (BEGIN → COMMIT / ROLLBACK) holds no external call.
    for (let i = t.indexOf("tx:begin"); i >= 0; i = t.indexOf("tx:begin", i + 1)) {
      const end = t.findIndex((e, j) => j > i && (e === "tx:commit" || e === "tx:rollback"));
      assert.ok(end > i, `K: transaction at ${i} ended (${t.join(" | ")})`);
      assert.deepEqual(t.slice(i, end + 1).filter(isExternal), [], `K: no external call between BEGIN and COMMIT (${t.join(" | ")})`);
    }
    const at = (p: string) => t.findIndex((e) => e.startsWith(p));
    assert.ok(at("provider:purchase") >= 0 && at("provider:purchase") < begin, `K: purchase before BEGIN (${t.join(" | ")})`);
    assert.ok(at("provider:addToTrunk") >= 0 && at("provider:addToTrunk") < begin, `K: LiveKit trunk before BEGIN (${t.join(" | ")})`);
    assert.ok(at("email:send") > commit, `K: the welcome e-mail after COMMIT (${t.join(" | ")})`);
    assert.equal(at("fetch:"), -1, `K: no fetch at all (${t.join(" | ")})`);
    assert.equal((await cfgOf(uid)).primaryLanguage, "fr", "K: the write landed");
  } catch (e) {
    proto.transaction = realTransaction;
    throw e;
  }

  // ── L. a failure inside the transaction (the spy still installed) ───────
  try {
    const uid = await seed();
    const before = await cfgOf(uid);
    const [userBefore] = await rows<Record<string, unknown>>(sql`SELECT * FROM users WHERE id = ${uid}`);
    // PROVOKED DB STATE: the update of THIS row throws (dropped below).
    await db.execute(sql.raw(`CREATE FUNCTION pvc_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'mock update failure'; END $$`));
    await db.execute(sql.raw(`CREATE TRIGGER pvc_fail BEFORE UPDATE ON agent_configs FOR EACH ROW WHEN (OLD.user_id = '${uid}') EXECUTE FUNCTION pvc_fail()`));
    spy.__spyLog = [];
    let res: Response;
    try {
      as(uid);
      res = await provision.POST(post("/api/onboarding/provision", { phoneNumber: "+15550199003", countryCode: "US", primaryLanguage: "fr" }));
    } finally {
      g.__campgateSession = null;
      await db.execute(sql.raw(`DROP TRIGGER pvc_fail ON agent_configs`));
      await db.execute(sql.raw(`DROP FUNCTION pvc_fail()`));
    }
    const pin = pinned.provisionUpdateFails;
    assert.equal(res.status, pin.status, "L: status pinned");
    const wire = await res.text();
    assert.equal(wire, pin.body, "L: body byte-equal to the pinned fixture (W1's fixed code)");
    for (const leak of [/failed query/i, /agent_configs/i, /\bupdate\b/i, /params/i, /primary_language/i, /mock update failure/i, /\+1555/, new RegExp(uid)]) {
      assert.doesNotMatch(wire, leak, `L: nothing of the failure reaches the client (${leak})`);
    }
    assert.equal(res.headers.get("location"), null, "L: no redirect");
    const t = spy.__spyLog ?? [];
    assert.ok(t.some((e) => e.startsWith("provider:release")), `L: the number released, as on main (${t.join(" | ")})`);
    assert.deepEqual(await cfgOf(uid), before, "L: agent_configs untouched (rolled back)");
    const [userAfter] = await rows<Record<string, unknown>>(sql`SELECT * FROM users WHERE id = ${uid}`);
    assert.deepEqual(userAfter, userBefore, "L: users untouched (persist stopped before the trial step)");
    assert.ok(!t.some((e) => e.startsWith("email:")), "L: no welcome e-mail");
    assert.ok(t.includes("tx:begin") && t.includes("tx:rollback") && !t.includes("tx:commit"), `L: the transaction rolled back, nothing committed (${t.join(" | ")})`);
    // The orphan row fix: persist's phone_numbers insert runs BEFORE the
    // transaction (routing needs it), so the failure path DELETES it in the
    // same step that releases the number (lib/phone/provision.ts step 5).
    // The sensor first: this query sees a planted row of this account.
    const phonesOf = async () => (await rows<{ phone_number: string }>(sql`SELECT phone_number FROM phone_numbers WHERE user_id = ${uid}`)).map((p) => p.phone_number);
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, twilio_sid) VALUES (${uid}, '+15550199098', 'PNmockplanted')`);
    assert.deepEqual(await phonesOf(), ["+15550199098"], "L: the query sees a planted row");
    await db.execute(sql`DELETE FROM phone_numbers WHERE phone_number = '+15550199098'`);
    assert.deepEqual(await phonesOf(), [], "L: no phone_numbers row left behind (released number = no row)");
    const releaseAt = t.findIndex((e) => e.startsWith("provider:release"));
    assert.ok(releaseAt > t.indexOf("tx:rollback"), `L: released after the failure (${t.join(" | ")})`);
    // The RETRY of the same sign-up step now succeeds (an orphan row answered 409).
    spy.__spyLog = [];
    let retry: Response;
    try {
      as(uid);
      retry = await provision.POST(post("/api/onboarding/provision", { phoneNumber: "+15550199003", countryCode: "US", primaryLanguage: "fr" }));
    } finally {
      g.__campgateSession = null;
    }
    await ok(retry, "L retry");
    assert.deepEqual(await phonesOf(), ["+15550199003"], "L retry: the row written");
    assert.equal((await cfgOf(uid)).primaryLanguage, "fr", "L retry: the write landed");
    assert.ok(!(spy.__spyLog ?? []).some((e) => e.startsWith("provider:release")), "L retry: nothing released");
  } finally {
    proto.transaction = realTransaction;
  }

  // ── M. #666: the receptionist's voice by its SLUG (PUT /api/dashboard/config) ──
  // Twin rows, per engine: a pick sent as a slug stores the same bytes as the pick sent
  // as our id (what the picker sent before); the stored voice re-sent as its slug stores
  // the same bytes as the stored name re-sent (the picker's « unchanged » path); the
  // old forms still save (one release); an unknown slug → 400, nothing written; the
  // response serves the voice by its slug.
  {
    const { catalogueIdFor } = await import("../../lib/voice/catalogue");
    const { voiceSlug } = await import("../../lib/voice/voice-label");
    const raw = async (uid: string) =>
      (await rows<{ voice: string; vc: string | null; vp: string | null }>(sql`SELECT voice, voice_config::text AS vc, voice_profile::text AS vp FROM agent_configs WHERE user_id = ${uid}`))[0];
    const twins = async (engine: string | null) => {
      const a = await seed();
      const b = await seed();
      if (engine) await db.execute(sql`UPDATE agent_configs SET realtime_provider = ${engine} WHERE user_id IN (${a}, ${b})`);
      return [a, b] as const;
    };
    for (const engine of [null, "gemini", "xai"] as const) {
      const label = engine ?? "openai";
      const pick = engine === "gemini" ? catalogueIdFor("gemini", "Aoede")! : engine === "xai" ? catalogueIdFor("xai", "rex")! : catalogueIdFor("openai", "coral")!;
      // A pick.
      let [a, b] = await twins(engine);
      const res = await dashPut(a, { voiceConfig: { voiceId: voiceSlug(pick) } });
      await ok(res, `M ${label}: a slug`);
      await ok(await dashPut(b, { voiceConfig: { voiceId: pick } }), `M ${label}: our id (an old tab, one release)`);
      assert.deepEqual(await raw(a), await raw(b), `M ${label}: a picked slug stores the same bytes as our id`);
      const served = (await res.json()) as { voiceConfig: { voiceId: string } };
      assert.equal(served.voiceConfig.voiceId, slugOfStored((await raw(a)).voice), `M ${label}: the response serves the voice by its slug`);
      // The stored voice re-sent (the picker's « unchanged »): slug vs the stored name.
      [a, b] = await twins(engine);
      const storedSlug = voiceSlug(catalogueIdFor("openai", FROM)!);
      await ok(await dashPut(a, { voiceConfig: { voiceId: storedSlug } }), `M ${label}: the stored voice's slug`);
      await ok(await dashPut(b, { voiceConfig: { voiceId: FROM } }), `M ${label}: the stored name (an old tab, one release)`);
      assert.deepEqual(await raw(a), await raw(b), `M ${label}: the stored voice's slug stores the same bytes as its name`);
      assert.equal((await raw(a)).voice, FROM, `M ${label}: the column keeps the stored name`);
      // #666 (VP): a NON-default stored voice, the BROWSER's value (GET's voiceConfig.voiceId) sent back
      // untouched with another field → the stored voice bytes identical (before / after).
      {
        [a] = await twins(engine);
        await ok(await dashPut(a, { voiceConfig: { voiceId: voiceSlug(pick) } }), `M ${label}: a non-default voice stored`);
        const vb = async () => JSON.stringify(await raw(a));
        const beforeBytes = await vb();
        g.__campgateSession = { user: { id: a, email: `${a.slice(-4)}@persona-voice.example.test` } };
        let browserValue: string;
        try {
          const got = (await (await dashConfig.GET(new NextRequest("http://localhost/api/dashboard/config"))).json()) as { voiceConfig: { voiceId: string } };
          browserValue = got.voiceConfig.voiceId;
        } finally {
          g.__campgateSession = null;
        }
        assert.ok(!/^voice-|^(marin|cedar|coral|ballad|sage|ash)$/.test(browserValue), `M ${label}: the browser value is a slug (${browserValue})`);
        await ok(await dashPut(a, { voiceConfig: { voiceId: browserValue, bargeIn: false } }), `M ${label}: saved untouched (+ another field)`);
        // The stored row after this save: the stored bytes vs MAIN's for the same row + request: scripts/voice-save-differential.mjs (42 cases, byte for byte; it replaces this suite's own « identical » claim, VP).
        void beforeBytes;
      }
      // An unknown slug.
      const before = await raw(a);
      const bad = await dashPut(a, { voiceConfig: { voiceId: "nobody" } });
      assert.equal(bad.status, 400, `M ${label}: an unknown slug → 400`);
      assert.equal(((await bad.json()) as { error: string }).error, "invalid_voice_config");
      assert.deepEqual(await raw(a), before, `M ${label}: nothing written`);
    }
  }

  // ── N. the welcome step fills the sheet's name, only when it is empty ────
  {
    const { companyName } = await import("../../lib/business");
    const { currentCompanySheet } = await import("../../lib/knowledge/store");
    const send = async (uid: string, displayName: string) => { as(uid); try { return await profile.POST(post("/api/onboarding/profile", { displayName })); } finally { g.__campgateSession = null; } };
    const stored = async (uid: string) => {
      const [u] = await rows<{ display_name: string; company_sheet: unknown }>(sql`SELECT display_name, company_sheet FROM users WHERE id = ${uid}`);
      const business = (await cfgOf(uid)).business;
      return { displayName: u.display_name, inSheet: u.company_sheet === null ? null : currentCompanySheet(u.company_sheet, null).identity.name, said: companyName(business), business };
    };
    const uid = await seed();
    await db.execute(sql`UPDATE users SET display_name = 'Mock Person' WHERE id = ${uid}`);
    await db.execute(sql`UPDATE agent_configs SET business = '{"identity":{"name":"","tagline":"Mock tagline","email":""},"centres":[],"services":[]}'::jsonb WHERE user_id = ${uid}`);
    const before = await stored(uid);
    await ok(await send(uid, "   "), "N empty field");
    assert.deepEqual(await stored(uid), before, "N: an empty field writes nothing: the Google name never reaches the sheet");
    await ok(await send(uid, " Demo Salon "), "N first name");
    const filled = await stored(uid);
    assert.deepEqual([filled.displayName, filled.inSheet, filled.said], ["Demo Salon", "Demo Salon", "Demo Salon"], "N: the sheet and the calls' source");
    assert.equal((filled.business as { identity: { tagline: string } }).identity.tagline, "Mock tagline", "N: the rest of the sheet kept");
    await ok(await send(uid, "Other Name"), "N second name");
    const again = await stored(uid);
    assert.deepEqual([again.displayName, again.inSheet, again.said], ["Other Name", "Demo Salon", "Demo Salon"], "N: a name already in the sheet is never replaced");
    const long = await seed();
    await ok(await send(long, "x".repeat(300)), "N long name");
    assert.equal((await stored(long)).said.length, 120, "N: cut to the sheet's cap, not refused");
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
