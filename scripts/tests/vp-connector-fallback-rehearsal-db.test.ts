// REHEARSAL of the VP's live proof (connector ENGINE × LANGUAGE fallback),
// against a THROWAWAY Postgres, through the REAL routes, step by step. It
// PRINTS each step's HTTP status and the relevant response fields, and
// asserts what main does today (a regression guard for the checklist).
//
// Start state = the admin test account as in prod: role admin, account engine
// xai, primaryLanguage "fr", the receptionist on its ONE number (mock +1555),
// its voice served as `provider=xai voice=leo source=override`; one connector
// ("Agent de démonstration") attached to THAT same number, OFF, with a voice
// of its own (ballad). CONNECTORS_WRITE=admin, CLIENT_AGENT=all (set LOCALLY,
// for this test only). prod: CLIENT_AGENT is already 'all': do not touch it;
// only CONNECTORS_WRITE is set for the sitting and removed after.
//   1. admin: account engine → OpenAI (PUT /api/admin/configs/[userId]);
//   2. admin: primaryLanguage → "he" (same route);
//   3. admin: pin the connector's engine to xai
//      (PATCH /api/dashboard/connectors/[id]?asUserId=, { voiceConfig: { engine: "xai" } })
//      → 409 engine_language_unsupported, nothing written (REGRESSION: main
//      accepted it, and every call on the number then ran on the language
//      fallback); the rest of the recipe runs on the unpinned connector;
//   4. admin: connector ON (PATCH { enabled: true });
//   5. the session-config for the number → the route, the engine fields, the
//      alert(s), the worker's [voice] line; GET /api/admin/users/[userId]/engine;
//   6. a 2nd call the same day → no second alert;
//   R1 unpin (engine "auto"), R2 connector OFF, R3 "fr", R4 xai; the wrong
//   order (R4 before R3) → 409 engine_language_unsupported; R5 the call after
//   the restore; the end rows == the start rows.
// Then B, the save-time gates through the real routes (the 4 cases each):
//   B1 the connector PATCH pinning an engine (allowed / refused / unchanged
//      re-send / omitted keeps), "auto" never refused; B2 the connector POST;
//   B3 the reverse: a primaryLanguage change a live connector's PINNED engine
//      can't speak → 409 language_unsupported_by_engine { connectorIds };
//   B4 a pin stored BEFORE the rule, on a he account: the call falls back and
//      the alert names the connector and its pinned engine.
// The session-config is built by buildInboundConfig (the code
// /api/agent/session-config runs for origin=phone) with the live alert sink
// and an injected DNS resolver (no network).
// Plain `npm test` skips it. Run it with:  bash scripts/vp-connector-fallback-rehearsal-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.test, +1555).

import assert from "node:assert/strict";

import { workerSpeaks, type WorkerPayload } from "./fixtures/connector-voice-engine/worker-oracle";

const url = process.env.VP_REHEARSAL_DB_TEST_URL;
if (!url) {
  console.log("skip: VP connector fallback rehearsal DB part (no VP_REHEARSAL_DB_TEST_URL — see scripts/vp-connector-fallback-rehearsal-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|GEMINI|GROK|EMAIL_FROM|ADMIN_ALERT|TAMARAVOX|SECRETS_KEY|CLIENT_AGENT|CONNECTORS_WRITE|PRODUCT_ORDERS/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/vp-connector-fallback-rehearsal-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CONNECTORS_WRITE = "admin";
// prod: CLIENT_AGENT is already 'all': do not touch it; only CONNECTORS_WRITE
// is set for the sitting and removed after. Set here for this process only.
process.env.CLIENT_AGENT = "all";
// A MOCK sealing key (32 bytes of 0x07), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mockvp";

// Nothing leaves the process.
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;

const ADMIN = "00000000-0000-4000-8000-00000000a0ad";
const NUMBER = "+15550004242";
const HOOK = "https://demo-agent.example.test/hook";
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };

/**
 * The worker's `[voice]` line for a payload (worker #54, src/voice-resolution.ts
 * voiceLogLine / resolveSessionVoice, no GEMINI_VOICE / GROK_VOICE env): the
 * voice from the oracle, the source by the same branch order.
 */
export function workerVoiceLine(p: WorkerPayload): string {
  const s = workerSpeaks(p);
  let source: string;
  if (s.branch === "override") source = "override";
  else if (s.branch === "voice-column") source = "column";
  else {
    const tenant = s.engine === "xai" ? p.voice.trim().toLowerCase() : p.voice.trim();
    source = s.voice === tenant ? "native" : ["marin", "cedar", "coral"].includes(tenant) ? "mapped" : "gender_fallback";
  }
  return `[voice] provider=${s.engine} voice=${s.voice} source=${source}`;
}

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { createConnector } = await import("../../lib/connectors/write");
  const { catalogueIdFor } = await import("../../lib/voice/catalogue");
  const { buildInboundConfig, LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { resolveCallRouteSafely } = await import("../../lib/connectors/route-load");
  const { engineLanguageFallbackAlertKey } = await import("../../lib/engine-language-guard-load");
  const { shouldDeliver } = await import("../../lib/monitoring-rules");
  const adminConfig = await import("../../app/api/admin/configs/[userId]/route");
  const connectorRoute = await import("../../app/api/dashboard/connectors/[id]/route");
  const engineRoute = await import("../../app/api/admin/users/[userId]/engine/route");

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const check = { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] };
  const asAdmin = () => (g.__campgateSession = { user: { id: ADMIN, email: "admin@vp-rehearsal.example.test" } });
  const out = (label: string, x: unknown) => console.log(`${label} ${typeof x === "string" ? x : JSON.stringify(x)}`);

  // ── Seed (mock only): the admin test account as in prod ────────────────
  const paidUntil = new Date(Date.now() + 30 * 86400_000).toISOString();
  const tools = JSON.stringify({
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent: { enabled: false, url: "", mode: "lead", secret: null },
  });
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
    VALUES (${ADMIN}, 'admin@vp-rehearsal.example.test', 'x', 'admin', 'premium', 'active', 'monthly', ${paidUntil}, true, 'fr')`);
  // The receptionist: ballad with its xai override leo (what the worker logs today).
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config, realtime_provider, voice_profile)
    VALUES (${ADMIN}, 'Mock instructions.', 'Bonjour, ici Mock.', 'Mock', 'ballad', 'fr', ${tools}::jsonb, 'xai', ${JSON.stringify({ voiceOverrides: { xai: "leo" } })}::jsonb)`);
  const [{ id: pid }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${ADMIN}, ${NUMBER}) RETURNING id`);
  const created = await createConnector({ userId: ADMIN, sessionIsAdmin: true, viaAsUserId: true }, {
    name: "Agent de démonstration", url: HOOK, mode: "lead", phoneNumberId: pid, enabled: false, acknowledgeLegacyConversion: false,
    // ballad as the picker sends it on this xai account: the option id of its xai voice (leo).
    voiceConfig: { voiceId: catalogueIdFor("xai", "leo")! },
  }, check);
  assert.equal(created.status, 201, `seed connector: ${JSON.stringify(created.body)}`);
  const CID = (created.body.connector as { id: string }).id;

  type State = { account: Record<string, unknown>; connector: Record<string, unknown> };
  const state = async (): Promise<State> => {
    const [account] = await rows<Record<string, unknown>>(sql`SELECT realtime_provider, model, primary_language, voice, voice_profile::text AS voice_profile, voice_config::text AS voice_config FROM agent_configs WHERE user_id = ${ADMIN}`);
    const [connector] = await rows<Record<string, unknown>>(sql`SELECT enabled, url, mode, phone_number_id, deleted_at, voice_config::text AS voice_config FROM connectors WHERE id = ${CID}`);
    return { account, connector };
  };

  // ── The calls ──────────────────────────────────────────────────────────
  const alertKeys: string[] = [];
  const alertBodies: string[] = [];
  const fx = {
    ...LIVE_INBOUND_EFFECTS,
    urlCheck: check,
    alertAdmins: async (a: Parameters<typeof LIVE_INBOUND_EFFECTS.alertAdmins>[0]) => {
      alertKeys.push(a.key);
      alertBodies.push(a.body);
      return LIVE_INBOUND_EFFECTS.alertAdmins(a);
    },
  };
  const sentCount = async (key: string) =>
    (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = 'admin_alert_sent' AND metadata->>'key' = ${key}`))[0].n;
  const FALLBACK_KEY = engineLanguageFallbackAlertKey(ADMIN);
  type Payload = WorkerPayload & { voiceConfig?: { engine?: string; voiceId?: string }; clientAgent?: { url?: string } };
  const session = async (label: string) => {
    alertKeys.length = 0;
    alertBodies.length = 0;
    const [cfg] = await rows<{ tools_config: unknown }>(sql`SELECT tools_config FROM agent_configs WHERE user_id = ${ADMIN}`);
    const route = await resolveCallRouteSafely({ accountId: ADMIN, phone: NUMBER, switchOn: true, toolsConfig: cfg.tools_config, alert: async () => true });
    const res = await buildInboundConfig(new URLSearchParams({ phone: NUMBER }), fx);
    await new Promise((r) => setTimeout(r, 200)); // the fire-and-forget alert sinks
    const p = (await res.json()) as Payload;
    const line = workerVoiceLine(p);
    out(`${label}: session-config phone=${NUMBER} → HTTP ${res.status}`, {
      route: route.kind,
      clientAgentUrl: p.clientAgent?.url ?? null,
      realtimeProvider: p.realtimeProvider,
      "voiceConfig.engine": p.voiceConfig?.engine,
      "voiceConfig.voiceId": p.voiceConfig?.voiceId,
      voice: p.voice,
      "voiceProfile.voiceOverrides": p.voiceProfile?.voiceOverrides ?? null,
      alertsRaised: [...alertKeys],
      [`admin_alert_sent(${FALLBACK_KEY})`]: await sentCount(FALLBACK_KEY),
    });
    out(`${label}: worker would log`, line);
    return { status: res.status, route: route.kind, p, line, alerts: [...alertKeys], bodies: [...alertBodies] };
  };
  type Res = { status: number; body: Record<string, unknown> };
  const adminPut = async (label: string, body: unknown): Promise<Res> => {
    asAdmin();
    const res = await adminConfig.PUT(
      new NextRequest(`http://localhost/api/admin/configs/${ADMIN}`, { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ userId: ADMIN }) },
    );
    const b = (await res.json()) as Record<string, unknown>;
    out(`${label}: PUT /api/admin/configs/${ADMIN} ${JSON.stringify(body)} → HTTP ${res.status}`,
      res.status === 200 ? { realtimeProvider: b.realtimeProvider ?? null, primaryLanguage: b.primaryLanguage, model: b.model } : b);
    return { status: res.status, body: b };
  };
  const patch = async (label: string, body: unknown): Promise<Res> => {
    asAdmin();
    const path = `/api/dashboard/connectors/${CID}?asUserId=${ADMIN}`;
    const res = await connectorRoute.PATCH(
      new NextRequest(`http://localhost${path}`, { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ id: CID }) },
    );
    const b = (await res.json()) as Record<string, unknown>;
    const stored = (await state()).connector;
    out(`${label}: PATCH ${path} ${JSON.stringify(body)} → HTTP ${res.status}`,
      res.status === 200 ? { "connector.enabled": (b.connector as { enabled?: boolean } | null)?.enabled, storedVoiceConfig: JSON.parse(String(stored.voice_config)) } : b);
    return { status: res.status, body: b };
  };
  const engineGet = async (label: string) => {
    asAdmin();
    const res = await engineRoute.GET(new Request(`http://localhost/api/admin/users/${ADMIN}/engine`), { params: Promise.resolve({ userId: ADMIN }) });
    const b = (await res.json()) as { products?: unknown[] };
    out(`${label}: GET /api/admin/users/${ADMIN}/engine → HTTP ${res.status}`, b.products ?? b);
    return b;
  };

  console.log(`env: CONNECTORS_WRITE=${process.env.CONNECTORS_WRITE} CLIENT_AGENT=${process.env.CLIENT_AGENT}; connector ${CID} on number ${NUMBER} (the receptionist's)`);
  // As in prod, the account was saved through the admin route at least once
  // (and switched engines before): the FULL voice_profile / voice_config the
  // routes write. (A partial stored profile would come back filled with the
  // defaults after the engine switches: the same values, other bytes.)
  const { effectiveVoiceProfile } = await import("../../lib/voice-profile");
  assert.equal((await adminPut("SEED", { voiceProfile: effectiveVoiceProfile({ voiceOverrides: { xai: "leo" } }) })).status, 200);
  const start = await state();
  out("START rows", start);
  const s0 = await session("START");
  assert.equal(s0.route, "reception", "connector OFF: the number answers as the receptionist");
  assert.equal(s0.line, "[voice] provider=xai voice=leo source=override");

  // 1. Account engine → OpenAI.
  assert.equal((await adminPut("1", { realtimeProvider: "openai" })).status, 200);
  // 2. primaryLanguage → he.
  assert.equal((await adminPut("2", { primaryLanguage: "he" })).status, 200);
  // 3. Pin the connector's engine to xai: REFUSED (xai speaks no he), nothing written.
  const before3 = await state();
  const p3 = await patch("3", { voiceConfig: { engine: "xai" } });
  assert.deepEqual([p3.status, p3.body], [409, { error: "engine_language_unsupported", language: "he", engine: "xai", model: "grok-voice-3.0" }], "a pinned engine that can't speak he is refused");
  assert.deepEqual(await state(), before3, "3: nothing written");
  const before4 = await session("before 4 (connector OFF)");
  assert.equal(before4.route, "reception");
  // 4. Connector ON.
  assert.equal((await patch("4", { enabled: true })).status, 200);
  // 5. The call on the connector's number.
  const delivered = shouldDeliver("warning", new Date());
  console.log(`(alert delivery window now: ${delivered ? "open" : "closed (recorded, not sent)"})`);
  const s5 = await session("5");
  assert.equal(s5.route, "connector", "connector ON: the number answers as the connector");
  assert.equal(s5.p.realtimeProvider, "openai", "the connector follows the account's engine (OpenAI speaks he)");
  assert.deepEqual(s5.alerts.filter((k) => k === FALLBACK_KEY), [], "no language fallback: no alert");
  assert.equal(await sentCount(FALLBACK_KEY), 0);
  await engineGet("5");
  // 6. A 2nd call the same day.
  const s6 = await session("6");
  assert.equal(s6.p.realtimeProvider, "openai");
  assert.equal(await sentCount(FALLBACK_KEY), 0, "still no alert");

  // The wrong order: R4 (xai) while still he → refused, nothing written.
  const wrong = await adminPut("WRONG ORDER (R4 before R3)", { realtimeProvider: "xai" });
  assert.deepEqual([wrong.status, wrong.body.error], [409, "engine_language_unsupported"], "the checklist must keep R3 before R4");

  // Restore, in order.
  assert.equal((await patch("R1", { voiceConfig: { engine: "auto" } })).status, 200);
  assert.equal((await patch("R2", { enabled: false })).status, 200);
  const afterR2 = await session("after R2 (connector OFF)");
  assert.equal(afterR2.route, "reception");
  assert.equal((await adminPut("R3", { primaryLanguage: "fr" })).status, 200);
  assert.equal((await adminPut("R4", { realtimeProvider: "xai" })).status, 200);
  const r5 = await session("R5");
  assert.equal(r5.route, "reception");
  assert.equal(r5.line, "[voice] provider=xai voice=leo source=override", "after the restore: the start voice line");
  const end = await state();
  out("END rows", end);
  const diff = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => ({ field: k, start: a[k], end: b[k] }));
  const dAcc = diff(start.account, end.account);
  const dCon = diff(start.connector, end.connector);
  out("END == START?", { account: dAcc.length ? dAcc : "identical", connector: dCon.length ? dCon : "identical" });
  assert.deepEqual(dAcc, [], "the account row is back to the start");
  assert.deepEqual(dCon, [], "the connector row is back to the start");
  console.log("ok: VP connector fallback rehearsal: every step printed, step 3 refused (409), the restore lands on the start rows");

  // ── B. The save-time gates, through the real routes ────────────────────
  type Voiced = { engine: string };
  const storedEngine = async () => (JSON.parse(String((await state()).connector.voice_config)) as Voiced).engine;
  // B1. The connector PATCH, account on OpenAI + he.
  assert.equal((await adminPut("B1 setup", { realtimeProvider: "openai" })).status, 200);
  assert.equal((await adminPut("B1 setup", { primaryLanguage: "he" })).status, 200);
  {
    const before = await state();
    const r = await patch("B1 refused", { voiceConfig: { engine: "gemini" } });
    assert.deepEqual([r.status, r.body.error, r.body.engine], [409, "engine_language_unsupported", "gemini"], "B1: gemini (no he) refused");
    assert.deepEqual(await state(), before, "B1: nothing written");
    assert.equal((await patch("B1 allowed", { voiceConfig: { engine: "openai" } })).status, 200, "B1: a pinned OpenAI speaks he");
    assert.equal(await storedEngine(), "openai");
    assert.equal((await patch("B1 unchanged re-send", { voiceConfig: { engine: "openai" } })).status, 200);
    assert.equal((await patch("B1 omitted", { name: "Agent de démonstration" })).status, 200);
    assert.equal(await storedEngine(), "openai", "B1: omitted keeps the pin");
    assert.equal((await patch("B1 auto", { voiceConfig: { engine: "auto" } })).status, 200, "B1: auto is never refused");
    // A pin stored before the rule (xai on a he account): an unchanged re-send passes.
    await db.execute(sql`UPDATE connectors SET voice_config = jsonb_set(voice_config, '{engine}', '"xai"') WHERE id = ${CID}`);
    assert.equal((await patch("B1 unchanged re-send (stored before the rule)", { voiceConfig: { engine: "xai" } })).status, 200);
    assert.equal(await storedEngine(), "xai");
    assert.equal((await patch("B1 auto", { voiceConfig: { engine: "auto" } })).status, 200);
  }
  // B2. The connector POST (a second mock number; several connectors on one account).
  process.env.PRODUCT_ORDERS = "on";
  {
    const [{ id: pid2 }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${ADMIN}, '+15550004243') RETURNING id`);
    // createConnector = what POST /api/dashboard/connectors runs after its gate and
    // its body parse; called directly to inject the DNS resolver (the route's
    // url check resolves the host: no network here).
    const post = async (label: string, voiceConfig: Record<string, unknown>) => {
      const r = await createConnector({ userId: ADMIN, sessionIsAdmin: true, viaAsUserId: true }, {
        name: "Agent B2", url: HOOK, mode: "lead", phoneNumberId: pid2, enabled: false, acknowledgeLegacyConversion: false, voiceConfig,
      }, check);
      const b = r.body as Record<string, unknown>;
      out(`${label}: createConnector (POST /api/dashboard/connectors) ${JSON.stringify({ voiceConfig })} → ${r.status}`, r.status === 201 ? { id: (b.connector as { id: string }).id } : b);
      return { status: r.status, body: b };
    };
    const n = async () => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM connectors WHERE user_id = ${ADMIN}`))[0].n;
    const count0 = await n();
    const refused = await post("B2 refused", { voiceId: catalogueIdFor("xai", "leo")!, engine: "xai" });
    assert.deepEqual([refused.status, refused.body.error], [409, "engine_language_unsupported"], "B2: a create pinned to xai on a he account");
    assert.equal(await n(), count0, "B2: nothing written");
    const ok = await post("B2 allowed", { voiceId: catalogueIdFor("openai", "ballad")!, engine: "openai" });
    assert.equal(ok.status, 201, "B2: pinned OpenAI allowed");
    await db.execute(sql`DELETE FROM connectors WHERE id = ${(ok.body.connector as { id: string }).id}`);
    await db.execute(sql`DELETE FROM phone_numbers WHERE id = ${pid2}`);
  }
  delete process.env.PRODUCT_ORDERS;
  // B3. The reverse: the account back on fr with the connector pinned to xai (allowed: xai speaks fr), then he.
  assert.equal((await adminPut("B3 setup", { primaryLanguage: "fr" })).status, 200);
  assert.equal((await patch("B3 allowed (xai speaks fr)", { voiceConfig: { engine: "xai" } })).status, 200);
  {
    const before = await state();
    const r = await adminPut("B3 refused", { primaryLanguage: "he" });
    assert.deepEqual([r.status, r.body], [409, { error: "language_unsupported_by_engine", language: "he", connectorIds: [CID] }], "B3: the pinned connector named");
    assert.deepEqual(await state(), before, "B3: nothing written");
    asAdmin();
    const dashRoute = await import("../../app/api/dashboard/config/route");
    const dr = await dashRoute.PUT(new NextRequest("http://localhost/api/dashboard/config", { method: "PUT", body: JSON.stringify({ primaryLanguage: "he" }), headers: { "content-type": "application/json" } }));
    const db2 = (await dr.json()) as Record<string, unknown>;
    out(`B3 refused: PUT /api/dashboard/config {"primaryLanguage":"he"} → HTTP ${dr.status}`, db2);
    assert.deepEqual([dr.status, db2], [409, { error: "language_unsupported_by_engine", language: "he", connectorIds: [CID] }], "B3: the dashboard route, same refusal");
    assert.equal((await adminPut("B3 allowed (xai speaks en)", { primaryLanguage: "en" })).status, 200);
    assert.equal((await adminPut("B3 back to fr", { primaryLanguage: "fr" })).status, 200);
    assert.equal((await adminPut("B3 omitted", { agentName: "Mock" })).status, 200);
    assert.equal((await state()).account.primary_language, "fr", "B3: omitted keeps the stored language");
  }
  // B4. A pin stored BEFORE the rule on a he account: the call falls back and the alert names the connector.
  {
    await db.execute(sql`UPDATE agent_configs SET primary_language = 'he' WHERE user_id = ${ADMIN}`);
    assert.equal((await adminPut("B4 unchanged re-send (stored before the rule)", { primaryLanguage: "he" })).status, 200);
    assert.equal((await patch("B4 connector ON", { enabled: true })).status, 200);
    const s = await session("B4");
    assert.deepEqual([s.route, s.p.realtimeProvider], ["connector", "openai"], "B4: the pinned xai can't speak he → openai");
    const body = s.bodies[s.alerts.indexOf(FALLBACK_KEY)];
    out("B4 alert body", body);
    // The fallback is SERVED ON OpenAI with the account's default model: the latest offered
    // (VP 2026-12-08, lib/openai-latest-model.ts; was the legacy gpt-realtime-2). Only that id moves.
    const latest = (await import("../../lib/openai-latest-model")).latestOpenaiModel();
    assert.equal(body, `The connector Agent de démonstration of account ${ADMIN} is pinned to xai grok-voice-3.0, which does not speak its language (he); its calls run on openai ${latest} instead.`);
    // The name reaches the alert ONLY: a distinctive mock name never appears in
    // the session-config body (no key, no value), while the alert text has it.
    const ODD = "Zq9-demo-name";
    assert.equal((await patch("B4 rename", { name: ODD })).status, 200);
    alertKeys.length = 0;
    alertBodies.length = 0;
    const res = await buildInboundConfig(new URLSearchParams({ phone: NUMBER }), fx);
    await new Promise((r) => setTimeout(r, 200));
    const text = await res.text();
    assert.equal(res.status, 200);
    assert.equal((JSON.parse(text) as { realtimeProvider?: string }).realtimeProvider, "openai", "B4: still on the fallback");
    assert.equal(text.includes(ODD), false, "B4: the connector's name is nowhere in the served body");
    const oddAlert = alertBodies[alertKeys.indexOf(FALLBACK_KEY)] ?? "";
    assert.ok(oddAlert.includes(`The connector ${ODD} of account`), "B4: the alert names it");
    out("B4 name check", { nameInServedBody: text.includes(ODD), nameInAlert: oddAlert.includes(ODD) });
    assert.equal((await patch("B4 rename back", { name: "Agent de démonstration" })).status, 200);
    // The receptionist's text is unchanged: connector OFF, the account itself on xai + he (stored before the rule).
    assert.equal((await patch("B4 connector OFF", { enabled: false })).status, 200);
    await db.execute(sql`UPDATE agent_configs SET realtime_provider = 'xai' WHERE user_id = ${ADMIN}`);
    const r = await session("B4 receptionist");
    assert.equal(r.route, "reception");
    const rb = r.bodies[r.alerts.indexOf(FALLBACK_KEY)];
    out("B4 receptionist alert body", rb);
    // Grok + he → the fallback SERVED ON OpenAI with the default model: the latest offered (only that id moves).
    assert.equal(rb, `The engine xai grok-voice-3.0 of account ${ADMIN} does not speak its language (he). Its inbound calls run on openai ${(await import("../../lib/openai-latest-model")).latestOpenaiModel()} instead until this is fixed.`);
  }
  g.__campgateSession = null;
  console.log("ok: B. save-time gates (connector PATCH / POST, the reverse primaryLanguage refusal; 4 cases each) and the alert texts (connector / receptionist)");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
