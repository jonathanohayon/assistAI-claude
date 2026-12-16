// ENGINE × LANGUAGE guard (VP rule) against a THROWAWAY Postgres, through the
// real code (the payload snapshots (b)/(c) live in scripts/engine-language-guard-db.sh):
//   1. call time: account a (Grok, fr) with a table where Grok speaks no
//      French → its inbound payload runs on OpenAI (the first of the fixed
//      order), the voice by the equivalence table (worker oracle: the voice
//      column, never the gender fallback), ONE deduplicated alert per
//      account per day; campaigns / outbound tests with OpenAI's env model
//      lacking French → an OpenAI model that has it (model leaves only), or,
//      when none does, today's bytes + the alert; (2026-12-16) when the ONLY
//      French-capable OpenAI model is a RETIRING id (gpt-realtime-2), the
//      guard never picks it (rule (d), mapped before the guard decides): the
//      guard's NEXT option on sales = none → today's bytes + the alert; fail-open: the guard's
//      table read throwing → today's bytes + one guard-failed alert;
//   2. save time, through the real routes, tenant AND admin, the 4 gate
//      cases each (allowed / refused, nothing written / unchanged re-send
//      passes / omitted keeps the stored value):
//        409 language_unsupported_by_engine (tenant: no engine name; admin: the engine),
//        409 engine_language_unsupported (admin engine choice; a tenant's is ignored as before),
//        400 voice_language_mismatch (voice profile language);
//   3. wouldFallBack on /api/admin/product-catalogue: GET and a PUT carrying
//      an engineOverride, computed, nothing else written;
//   4. the admin banner shows the language fallback (same pure guard).
// The session is a test double (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs).
// Plain `npm test` skips it. Run it with:  bash scripts/engine-language-guard-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.test).

import assert from "node:assert/strict";

const url = process.env.ENGINE_LANGUAGE_DB_TEST_URL;
if (!url) {
  console.log("skip: engine language guard DB part (no ENGINE_LANGUAGE_DB_TEST_URL — see scripts/engine-language-guard-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/engine-language-guard-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const sid = (s: string) => `00000000-0000-0000-0000-${s.padStart(12, "0")}`; // the seed's ids
const ADMIN = "00000000-0000-4000-8000-0000000000ad";
const A = sid("a"); // Grok (client set), fr, voice marin
const B = sid("b"); // OpenAI, he; agent c2 (he), campaign d2
const C = sid("c"); // OpenAI, en

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { SETTING_KEYS, getSetting, setSetting } = await import("../../lib/settings");
  const { LEDGER_SETTING } = await import("../../lib/alert-ledger");
  const { shouldDeliver } = await import("../../lib/monitoring-rules");
  const { LEGACY_DEFAULT_OPENAI_MODEL, latestOpenaiModel } = await import("../../lib/openai-latest-model");
  const { buildInboundConfig, LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { handleCampaignConfig } = await import("../../lib/agent/session-config/campaign");
  const { handleOutboundTestConfig } = await import("../../lib/agent/session-config/outbound-test");
  const { engineLanguageFallbackAlertKey, engineLanguageGuardFailedAlertKey } = await import("../../lib/engine-language-guard-load");
  const { catalogueIdFor, equivalentVoice } = await import("../../lib/voice/catalogue");
  const { effectiveEngineVoiceName } = await import("../../lib/voice/choice");
  const { parseVoice } = await import("../../lib/voice/contract");
  const { workerSpeaks } = await import("./fixtures/connector-voice-engine/worker-oracle");
  const dashRoute = await import("../../app/api/dashboard/config/route");
  const adminRoute = await import("../../app/api/admin/configs/[userId]/route");
  const onboardingRoute = await import("../../app/api/onboarding/profile/route");
  const catalogueRoute = await import("../../app/api/admin/product-catalogue/route");
  const engineRoute = await import("../../app/api/admin/users/[userId]/engine/route");

  const LANG_KEY = SETTING_KEYS.ENGINE_LANGUAGES;
  const setTable = (t: unknown) => setSetting(LANG_KEY, JSON.stringify(t));
  const clearSettings = () => db.execute(sql`DELETE FROM app_settings WHERE key IN (${LANG_KEY}, ${LEDGER_SETTING}, ${SETTING_KEYS.PRODUCT_CATALOGUE})`);
  const mask = (t: string) => t.replace(/"updatedAt":"[^"]+"/g, '"updatedAt":"*"');
  const H = { "x-internal-secret": "mock-internal-secret" };
  type Deps = NonNullable<Parameters<typeof buildInboundConfig>[1]["engineDeps"]>;
  type Alert = Parameters<typeof buildInboundConfig>[1]["alertAdmins"];
  const inbound = async (userId: string, deps?: Deps, alertAdmins?: Alert) =>
    mask(await (await buildInboundConfig(new URLSearchParams(`userId=${userId}`), { ...LIVE_INBOUND_EFFECTS, engineDeps: deps, ...(alertAdmins ? { alertAdmins } : {}) })).text());
  const campaign = async (d: string, e: string, deps?: Deps) =>
    mask(await (await handleCampaignConfig(new NextRequest(`http://localhost/x?campaignId=${sid(d)}&contactId=${sid(e)}`, { headers: H }), { deps })).text());
  const otest = async (agent: string, deps?: Deps) =>
    mask(await (await handleOutboundTestConfig(new NextRequest(`http://localhost/x?agentId=${sid(agent)}`, { headers: H }), { deps })).text());
  const ledgerKeys = async (prefix: string) => {
    const raw = await getSetting(LEDGER_SETTING);
    return raw ? Object.keys(JSON.parse(raw)).filter((k) => k.startsWith(prefix)).sort() : [];
  };
  const sentCount = async (key: string) => {
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM events WHERE event = 'admin_alert_sent' AND metadata->>'key' = ${key}`)) as unknown as Array<{ n: number }>;
    return n;
  };

  await db.execute(sql`DELETE FROM users WHERE email LIKE '%@englang.example.test'`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES (${ADMIN}, 'admin@englang.example.test', 'x', 'admin', true)`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${ADMIN}, 'Mock.', '', 'he')`);
  // Declared test data: the mission seed's accounts are verified (the verified
  // gate, lib/api/verified-gate.ts, is scripts/tests/verified-gate-routes.test.ts's subject).
  await db.execute(sql`UPDATE users SET email_verified = true WHERE email LIKE '%@example.test'`);
  await clearSettings();

  // ── 1. Call time ───────────────────────────────────────────────────────
  const todayA = await inbound(A);
  const todayB = await inbound(B);
  const todayCampaign = await campaign("d1", "e1");
  const todayOtest = await otest("c1");
  assert.equal(JSON.parse(todayA).realtimeProvider, "xai", "a runs on Grok today");
  // Grok speaks no French → a moves to OpenAI (first of the order), three calls, ONE alert.
  await setTable({ openai: { "*": ["fr", "en", "he"] }, gemini: { "*": ["fr", "en"] }, xai: { "*": ["en"] } });
  {
    const before = JSON.parse(todayA);
    let p: Record<string, unknown> = {};
    for (let i = 0; i < 3; i++) p = JSON.parse(await inbound(A));
    assert.equal(p.realtimeProvider, "openai", "the fallback engine");
    // The voice follows: the voice a's callers heard on Grok → its OpenAI equivalent.
    const todayVoice = parseVoice(before.voiceConfig);
    assert.ok(todayVoice.ok);
    const heardOnGrok = effectiveEngineVoiceName(todayVoice.value, "xai");
    const want = equivalentVoice(catalogueIdFor("xai", heardOnGrok)!, "openai")!.name;
    const spoken = workerSpeaks(p as never);
    assert.deepEqual(spoken, { engine: "openai", voice: want, branch: "voice-column" }, "the worker speaks the catalogue equivalent, never a gender fallback");
    // Only the engine fields move; every other field of the payload is today's.
    const strip = (x: Record<string, unknown>) => {
      const c = structuredClone(x) as Record<string, unknown> & { voiceConfig: Record<string, unknown> & { advanced: Record<string, unknown> }; voiceProfile: Record<string, unknown> };
      for (const k of ["realtimeProvider", "voice"]) delete c[k];
      for (const k of ["engine", "voiceId"]) delete c.voiceConfig[k];
      delete c.voiceConfig.advanced.voiceOverrides;
      delete c.voiceProfile.voiceOverrides;
      return c;
    };
    // The fallback is SERVED ON OpenAI with the default model: the model leaves move from today's
    // value (Grok-served: the legacy column default, byte-identical) to the latest offered (VP 2026-12-08).
    const pv = p as { model: string; voiceConfig: { advanced: { model: string } } };
    const bv = before as { model: string; voiceConfig: { advanced: { model: string } } };
    assert.deepEqual([bv.model, bv.voiceConfig.advanced.model], [LEGACY_DEFAULT_OPENAI_MODEL, LEGACY_DEFAULT_OPENAI_MODEL], "Grok-served today: today's value");
    assert.deepEqual([pv.model, pv.voiceConfig.advanced.model], [latestOpenaiModel(), latestOpenaiModel()], "OpenAI-served fallback: the latest offered");
    // Voice v2: the language rule names the SERVED engine's languages: Grok's today, OpenAI's on the fallback.
    const LIST_RE = /seulement vers : ([^.]+)\./;
    assert.equal(LIST_RE.exec(before.instructions as string)?.[1], "français, anglais", "Grok-served today: Grok's languages named");
    assert.equal(LIST_RE.exec(p.instructions as string)?.[1], "français, anglais, hébreu", "OpenAI-served fallback: OpenAI's languages named");
    const withTodayModel = (x: Record<string, unknown>) => {
      const c = structuredClone(x) as Record<string, unknown> & { voiceConfig: { advanced: Record<string, unknown> } };
      c.model = LEGACY_DEFAULT_OPENAI_MODEL;
      c.voiceConfig.advanced.model = LEGACY_DEFAULT_OPENAI_MODEL;
      c.instructions = (c.instructions as string).replace(LIST_RE, "seulement vers : français, anglais.");
      return c;
    };
    assert.deepEqual(strip(withTodayModel(p)), strip(before), "only the engine / voice leaves change (and the model and the language rule's list, above)");
    assert.equal(await inbound(B), todayB, "b (OpenAI, he) speaks: byte-identical");
    assert.equal(await campaign("d1", "e1"), todayCampaign, "sales on OpenAI (fr): byte-identical");
    await new Promise((r) => setTimeout(r, 200));
    const delivered = shouldDeliver("warning", new Date());
    assert.deepEqual(await ledgerKeys("engine_language_fallback:"), delivered ? [engineLanguageFallbackAlertKey(A)] : [], "one ledger entry, for a only");
    assert.equal(await sentCount(engineLanguageFallbackAlertKey(A)), delivered ? 1 : 0, "ONE alert for 3 calls (24 h dedup)");
  }
  // DECLARED edit (2026-12-16, rule (d)): OpenAI's env model (the latest) lacks French and ONLY the
  // RETIRING gpt-realtime-2 has it. Before: the guard picked gpt-realtime-2. Now every OpenAI candidate
  // is the SERVED model (the retiring id → the latest, which lacks French), so the guard never picks
  // the retiring id; its NEXT option on sales (OpenAI only) is none → today's bytes (the latest, never
  // a model the table says lacks French chosen AS a fallback, never the retiring id) + the alert.
  await clearSettings();
  await setTable({ openai: { "*": ["en", "he"], "gpt-realtime-2": ["fr", "en", "he"] }, gemini: { "*": ["fr", "en"] }, xai: { "*": ["fr", "en"] } });
  {
    const t = await campaign("d1", "e1");
    assert.equal(t, todayCampaign, "campaign: only a retiring model speaks French → none → today's bytes");
    assert.doesNotMatch(t, /"gpt-realtime-2"/, "campaign: the retiring id is never served");
    assert.doesNotMatch(t, /realtimeProvider/, "no new served field on sales payloads");
    const o = await otest("c1");
    assert.equal(o, todayOtest, "outbound test: same");
    assert.doesNotMatch(o, /"gpt-realtime-2"/, "outbound test: the retiring id is never served");
    await new Promise((r) => setTimeout(r, 200));
    const delivered = shouldDeliver("warning", new Date());
    assert.deepEqual(await ledgerKeys("engine_language_fallback:"), delivered ? [engineLanguageFallbackAlertKey(A)] : [], "the guard's verdict (none) alerts, once");
  }
  // Sales: no OpenAI model speaks French → today's bytes (never a failed call) + the alert.
  await clearSettings();
  await setTable({ openai: { "*": ["en", "he"] }, gemini: { "*": ["fr", "en"] }, xai: { "*": ["fr", "en"] } });
  {
    assert.equal(await campaign("d1", "e1"), todayCampaign, "campaign: none speaks it → today's bytes");
    assert.equal(await otest("c1"), todayOtest, "outbound test: today's bytes");
    await new Promise((r) => setTimeout(r, 200));
    const delivered = shouldDeliver("warning", new Date());
    assert.deepEqual(await ledgerKeys("engine_language_fallback:"), delivered ? [engineLanguageFallbackAlertKey(A)] : [], "the alert names a (its agent c1 is fr), once");
  }
  // Fail-open: the guard's table read throwing → today's bytes + ONE guard-failed alert per family.
  await clearSettings();
  {
    class LanguagesReadError extends Error {}
    const boom: Deps = { languages: async () => { throw new LanguagesReadError("mock"); } };
    const throwingSink: Alert = async () => { throw new Error("mock sink down"); };
    for (let i = 0; i < 2; i++) {
      assert.equal(await inbound(A, boom), todayA, "inbound: today's bytes");
      assert.equal(await inbound(A, boom, throwingSink), todayA, "inbound + the sink throwing: today's bytes");
      assert.equal(await campaign("d1", "e1", boom), todayCampaign, "campaign: today's bytes");
      assert.equal(await otest("c1", boom), todayOtest, "outbound test: today's bytes");
    }
    await new Promise((r) => setTimeout(r, 200));
    const delivered = shouldDeliver("warning", new Date());
    assert.deepEqual(
      await ledgerKeys("engine_language_guard_failed:"),
      delivered ? [engineLanguageGuardFailedAlertKey("reception"), engineLanguageGuardFailedAlertKey("sales")] : [],
      "one ledger entry per product family",
    );
    for (const fam of ["reception", "sales"] as const) assert.equal(await sentCount(engineLanguageGuardFailedAlertKey(fam)), delivered ? 1 : 0, `${fam}: once`);
  }
  await clearSettings();
  console.log("ok: 1. call time (inbound fallback + voice via the worker oracle, sales OpenAI model / today's bytes, one alert per account, fail-open)");

  // ── 2. Save time ───────────────────────────────────────────────────────
  type Res = { status: number; body: Record<string, unknown> };
  const dash = async (as: string, body: unknown): Promise<Res> => {
    g.__campgateSession = { user: { id: as } };
    const res = await dashRoute.PUT(new NextRequest("http://localhost/api/dashboard/config", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, body: await res.json() };
  };
  const adm = async (userId: string, body: unknown): Promise<Res> => {
    g.__campgateSession = { user: { id: ADMIN } };
    const res = await adminRoute.PUT(new NextRequest(`http://localhost/api/admin/configs/${userId}`, { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ userId }) });
    return { status: res.status, body: await res.json() };
  };
  type Row = { lang: string; rp: string | null; model: string; hint: string | null; x: string };
  const rowOf = async (userId: string): Promise<Row> => {
    const [r] = (await db.execute(
      sql`SELECT primary_language AS lang, realtime_provider AS rp, model, voice_profile->>'languageHint' AS hint, xmin::text AS x FROM agent_configs WHERE user_id = ${userId}`,
    )) as unknown as Row[];
    return r;
  };
  const refusedNothingWritten = async (userId: string, r: Res, status: number, body: Record<string, unknown>, before: Row, label: string) => {
    assert.deepEqual([r.status, r.body], [status, body], label);
    assert.deepEqual(await rowOf(userId), before, `${label}: nothing written`);
  };

  // 2a. language_unsupported_by_engine: a (Grok) → he. Tenant (its own dashboard) and admin.
  {
    let before = await rowOf(A);
    assert.deepEqual([before.lang, before.rp], ["fr", "xai"]);
    // Refused: tenant sees the code + the language only.
    await refusedNothingWritten(A, await dash(A, { primaryLanguage: "he" }), 409, { error: "language_unsupported_by_engine", language: "he" }, before, "tenant: he on Grok");
    await refusedNothingWritten(A, await dash(A, { personaConfig: { primaryLanguage: "he" } }), 409, { error: "language_unsupported_by_engine", language: "he" }, before, "tenant: he via personaConfig");
    // Admin: the engine is named.
    await refusedNothingWritten(A, await adm(A, { primaryLanguage: "he" }), 409, { error: "language_unsupported_by_engine", language: "he", engine: "xai" }, before, "admin: he on Grok");
    // Allowed: Grok speaks en.
    assert.equal((await dash(A, { primaryLanguage: "en" })).status, 200, "tenant: en allowed");
    assert.equal((await rowOf(A)).lang, "en");
    assert.equal((await adm(A, { primaryLanguage: "fr" })).status, 200, "admin: fr allowed");
    assert.equal((await rowOf(A)).lang, "fr");
    // Unchanged re-send passes, even on a state stored before the rule (Grok + he).
    await db.execute(sql`UPDATE agent_configs SET primary_language = 'he' WHERE user_id = ${A}`);
    assert.equal((await dash(A, { primaryLanguage: "he" })).status, 200, "tenant: unchanged re-send passes");
    assert.equal((await adm(A, { primaryLanguage: "he" })).status, 200, "admin: unchanged re-send passes");
    // Omitted keeps the stored value.
    assert.equal((await dash(A, { agentName: "Sarah" })).status, 200, "tenant: omitted");
    assert.equal((await adm(A, { agentName: "Sarah" })).status, 200, "admin: omitted");
    before = await rowOf(A);
    assert.equal(before.lang, "he", "omitted keeps the stored language");
    await db.execute(sql`UPDATE agent_configs SET primary_language = 'fr' WHERE user_id = ${A}`);
    // The onboarding route: same refusal, no engine name.
    before = await rowOf(A);
    g.__campgateSession = { user: { id: A } };
    const ob = await onboardingRoute.POST(new NextRequest("http://localhost/api/onboarding/profile", { method: "POST", body: JSON.stringify({ primaryLanguage: "he" }), headers: { "content-type": "application/json" } }));
    await refusedNothingWritten(A, { status: ob.status, body: await ob.json() }, 409, { error: "language_unsupported_by_engine", language: "he" }, before, "onboarding: he on Grok");
  }
  // 2b. engine_language_unsupported: b (he) → Grok. Admin refused; a tenant's engine field is ignored as before.
  {
    let before = await rowOf(B);
    assert.deepEqual([before.lang, before.rp], ["he", null]);
    await refusedNothingWritten(B, await adm(B, { realtimeProvider: "xai" }), 409, { error: "engine_language_unsupported", language: "he", engine: "xai", model: "grok-voice-3.0" }, before, "admin: Grok for a he account");
    await refusedNothingWritten(B, await adm(B, { voiceConfig: { engine: "gemini" } }), 409, { error: "engine_language_unsupported", language: "he", engine: "gemini", model: "gemini-4-live" }, before, "admin: Gemini via voiceConfig");
    // A tenant can't pick an engine: silently ignored (today's rule), nothing refused.
    assert.equal((await dash(B, { realtimeProvider: "xai" })).status, 200, "tenant: the engine field ignored");
    assert.equal((await rowOf(B)).rp, null);
    // Allowed: an OpenAI model that speaks he.
    assert.equal((await adm(B, { model: "gpt-realtime-2.1" })).status, 200, "admin: OpenAI 2.1 allowed");
    assert.equal((await rowOf(B)).model, "gpt-realtime-2.1");
    assert.equal((await adm(B, { model: "gpt-realtime-2" })).status, 200);
    // Unchanged re-send: b stored on Grok before the rule.
    await db.execute(sql`UPDATE agent_configs SET realtime_provider = 'xai' WHERE user_id = ${B}`);
    assert.equal((await adm(B, { realtimeProvider: "xai" })).status, 200, "admin: unchanged re-send passes");
    assert.equal((await adm(B, { agentName: "Dana" })).status, 200, "admin: omitted");
    assert.equal((await dash(B, { agentName: "Dana" })).status, 200, "tenant: omitted");
    before = await rowOf(B);
    assert.equal(before.rp, "xai", "omitted keeps the stored engine");
    await db.execute(sql`UPDATE agent_configs SET realtime_provider = NULL WHERE user_id = ${B}`);
    // An admin on its OWN dashboard (he): the same refusal.
    const own = await rowOf(ADMIN);
    await refusedNothingWritten(ADMIN, await dash(ADMIN, { realtimeProvider: "xai" }), 409, { error: "engine_language_unsupported", language: "he", engine: "xai", model: "grok-voice-3.0" }, own, "admin's own dashboard: Grok on he");
  }
  // 2c. voice_language_mismatch: c (en). Tenant through voiceConfig, admin through voiceProfile.
  {
    let before = await rowOf(C);
    assert.equal(before.lang, "en");
    await refusedNothingWritten(C, await dash(C, { voiceConfig: { advanced: { languageHint: "he" } } }), 400, { error: "voice_language_mismatch", language: "he", primaryLanguage: "en" }, before, "tenant: he hint on an en account");
    await refusedNothingWritten(C, await adm(C, { voiceProfile: { languageHint: "fr" } }), 400, { error: "voice_language_mismatch", language: "fr", primaryLanguage: "en" }, before, "admin: fr hint on an en account");
    assert.equal((await dash(C, { voiceConfig: { advanced: { languageHint: "en" } } })).status, 200, "tenant: the primary language allowed");
    assert.equal((await rowOf(C)).hint, "en");
    assert.equal((await adm(C, { voiceProfile: { languageHint: "auto" } })).status, 200, "admin: auto allowed");
    assert.equal((await rowOf(C)).hint, "auto");
    // Unchanged re-send: a hint stored before the rule.
    await db.execute(sql`UPDATE agent_configs SET voice_profile = jsonb_set(coalesce(voice_profile, '{}'::jsonb), '{languageHint}', '"he"'), voice_config = NULL WHERE user_id = ${C}`);
    assert.equal((await adm(C, { voiceProfile: { languageHint: "he" } })).status, 200, "admin: unchanged re-send passes");
    assert.equal((await dash(C, { voiceConfig: { advanced: { languageHint: "he" } } })).status, 200, "tenant: unchanged re-send passes");
    assert.equal((await dash(C, { agentName: "" })).status, 200, "tenant: omitted");
    assert.equal((await adm(C, { agentName: "" })).status, 200, "admin: omitted");
    before = await rowOf(C);
    assert.equal(before.hint, "he", "omitted keeps the stored hint");
  }
  console.log("ok: 2. save time: 409 language_unsupported_by_engine / engine_language_unsupported, 400 voice_language_mismatch — tenant + admin, allowed / refused / re-send / omitted");

  // ── 3. wouldFallBack ───────────────────────────────────────────────────
  {
    // OpenAI's DEFAULT model without Hebrew (per-model entry): b (he, OpenAI default model) falls back.
    // OpenAI's default = the latest offered (VP 2026-12-08; was gpt-realtime-2): the table keys it.
    await clearSettings();
    const latest = latestOpenaiModel();
    const table3 = { openai: { "*": ["fr", "en", "he"], [latest]: ["fr", "en"] }, gemini: { "*": ["fr", "en"] }, xai: { "*": ["fr", "en"] } };
    await setTable(table3);
    const cat = async (method: "GET" | "PUT", body?: unknown) => {
      g.__campgateSession = { user: { id: ADMIN } };
      const res = method === "GET" ? await catalogueRoute.GET() : await catalogueRoute.PUT(new NextRequest("http://localhost/api/admin/product-catalogue", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
      return { status: res.status, body: await res.json() };
    };
    const ledger = await getSetting(LEDGER_SETTING);
    const g0 = await cat("GET");
    assert.equal(g0.status, 200);
    // b and the admin account (he, default model) fall back; a (Grok fr) and c (en) don't.
    assert.equal(g0.body.wouldFallBack, 2, "GET: the accounts falling back with the stored overrides");
    // An override that speaks he on reception_multi (every seed account's product) → b no longer falls back.
    // An explicit OpenAI model OTHER than the default (mini, under "*": speaks he). Was 2.1: 2.1 is now the
    // latest offered, i.e. the default model this table makes mute in Hebrew.
    const p1 = await cat("PUT", { catalogue: { reception_multi: { engineOverride: { engine: "openai", model: "gpt-realtime-mini" } } } });
    assert.equal(p1.status, 200, "a default engine change is NOT refused");
    // Reception is covered; ONE account still falls back on its SALES path:
    // sales runs on OpenAI's latest offered (lib/voice/serve.ts outboundModel,
    // no longer the retiring literal), which table3 makes mute in Hebrew, and
    // a reception_multi override does not reach sales. Under the default table
    // (lib/engine-languages.ts: every OpenAI model speaks fr / en / he) it speaks.
    assert.equal(p1.body.wouldFallBack, 1, "PUT: computed with the NEW override (reception covered; one Hebrew sales path on the latest)");
    // Control (no write): the SAME overrides with the latest speaking Hebrew → 0,
    // so the one left is exactly the latest's Hebrew, not another path.
    const { countLanguageFallbacks } = await import("../../lib/engine-language-fallback-count");
    assert.ok(p1.body.engineOverrides, "the PUT answers the stored overrides");
    assert.equal(
      await countLanguageFallbacks(p1.body.engineOverrides, { languages: async () => ({ ...table3, openai: { "*": ["fr", "en", "he"] } }) }),
      0,
      "control: the latest speaking Hebrew → no account falls back",
    );
    const p2 = await cat("PUT", { catalogue: { reception_multi: { engineOverride: null } } });
    assert.equal(p2.body.wouldFallBack, 2, "cleared → back to 2");
    const p3 = await cat("PUT", { catalogue: {} });
    assert.equal(p3.body.wouldFallBack, undefined, "a body without engineOverride: no new key");
    assert.equal(await getSetting(LEDGER_SETTING), ledger, "computed: no alert");
    assert.equal(await getSetting(LANG_KEY), JSON.stringify(table3), "the table untouched");
    // 4. The banner: b's reception row shows the fallback (none here: no engine speaks he) with ignored.reason "language".
    g.__campgateSession = { user: { id: ADMIN } };
    const bRes = await engineRoute.GET(new Request(`http://localhost/api/admin/users/${B}/engine`), { params: Promise.resolve({ userId: B }) });
    const bRow = (await bRes.json()).products[0];
    assert.deepEqual(bRow.ignored, { reason: "language", wanted: { source: "default", engine: "openai", model: latest } });
    assert.equal(bRow.languageFallback, "none", "no engine of the order speaks he: today's kept");
    // Grok without French: a's banner shows OpenAI, the call's engine.
    await setTable({ openai: { "*": ["fr", "en", "he"] }, gemini: { "*": ["fr", "en"] }, xai: { "*": ["en"] } });
    const aRes = await engineRoute.GET(new Request(`http://localhost/api/admin/users/${A}/engine`), { params: Promise.resolve({ userId: A }) });
    const aRow = (await aRes.json()).products[0];
    assert.deepEqual(aRow.resolved, { engine: "openai", model: latest, source: "client" }, "the OpenAI-served fallback: the latest offered");
    assert.deepEqual(aRow.ignored, { reason: "language", wanted: { source: "client", engine: "xai", model: "grok-voice-3.0" } });
    assert.equal(aRow.languageFallback, "applied");
  }
  await clearSettings();
  console.log("ok: 3. wouldFallBack (GET + PUT with an engineOverride; computed, nothing written) + 4. the banner shows the language fallback");
  console.log("ALL ENGINE-LANGUAGE GUARD DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
