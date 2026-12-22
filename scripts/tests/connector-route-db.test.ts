// Number → connector routing (B2) against a THROWAWAY Postgres, through the
// real inbound handler (buildInboundConfig, the code /api/agent/config and
// /api/agent/session-config run):
//   1. zero connector rows + the account-level agent ON: the account's
//      clientAgent on every number, byte-identical to the routing BYPASSED
//      (connectorDeps null: the pre-B2 path, no lookup);
//   2. an account with 2 numbers + 1 enabled connector on number B: a call to
//      B serves the connector's clientAgent (url / mode / the sealed secret
//      opened), the rest of the payload is the account's; a call to A serves
//      NO clientAgent although the account-level agent is ON; a web call
//      (userId) none either;
//   3. the connector OFF → no clientAgent on B (= the call on A, byte for byte);
//   4. its voice_config served when set (voiceConfig + the legacy voice fields);
//  4b. the call's ONE language: a v2 voice's preferred language (a start
//      language) → served primaryLanguage, the instructions' directive, the
//      worker's lock line and the sentence all name it; no preferred / es /
//      ar / ru → the account's language, instructions = the receptionist's
//      (agent preferred × account primaryLanguage fr/he/en × lock × spoken ×
//      engine × the voice's admin languageHint = 1008 calls): the agent's
//      language wins over the hint; the receptionist keeps its hint as is;
//   5. a secret that can't be opened → not served (reported); no secret → not
//      served + the deduped alert; an unsafe url → not served;
//   6. throw injection at each read / a bad row → the response is
//      byte-identical to the "reception" response + ONE connector_route_failed
//      alert (daily); an alert sink that throws changes nothing;
//   7. never served: the connector's name, id and test results;
//   8. a soft-deleted connector (deleted_at set) never routes, even with its
//      number still on the row: a call to B → reception (another live
//      connector on A); deleted rows only (zero LIVE rows) → still reception:
//      once the account has ever had a row, the legacy agent never answers;
//   9. (VP, B7) a CONVERTED account (rows ever, all soft-deleted): the legacy
//      PUT /api/dashboard/tools (gated by CLIENT_AGENT, not CONNECTORS_WRITE)
//      switching the account-level clientAgent OFF then ON with a valid
//      secret + url can't bring an agent back: no clientAgent on any number
//      nor on the web;
//  10. a NUMBERLESS connector (created before its number), enabled with a
//      valid url / secret, never routes: every number and the web → reception.
// No DNS (injected resolver), no provider call. Plain `npm test` skips it.
// Run it with:  bash scripts/connector-route-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.com, +1555).

import assert from "node:assert/strict";

const url = process.env.CONNECTOR_ROUTE_DB_TEST_URL;
if (!url) {
  console.log("skip: connector route DB part (no CONNECTOR_ROUTE_DB_TEST_URL — see scripts/connector-route-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|AGENT_WEBHOOK/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CLIENT_AGENT = "all";
// Mock sealing keys (32 zero / one bytes): never a real key.
const KEY_1 = Buffer.alloc(32, 1).toString("base64");
const KEY_2 = Buffer.alloc(32, 2).toString("base64");
process.env.SECRETS_KEY = KEY_1;
process.env.SECRETS_KEY_ID = "mock1";

const ACC = "00000000-0000-4000-8000-0000000b2001";
const PA = "+15550000101";
const PB = "+15550000102";
const ACCOUNT_HOOK = "https://account.example.com/hook";
const BOT_HOOK = "https://bot.example.com/hook";
const CONNECTOR_NAME = "Mock Bot B2";
const ACCOUNT_SECRET = "mock-account-secret";
const CONNECTOR_SECRET = "mock-connector-secret";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { sealSecret } = await import("../../lib/crypto/secret-box");
  const { connectorRouteFailedAlertKey, connectorNoSecretAlertKey } = await import("../../lib/connectors/route-load");
  const { servedConnectorVoice } = await import("../../lib/connectors/route");
  const { LEGACY_DEFAULT_OPENAI_MODEL, latestOpenaiModel } = await import("../../lib/openai-latest-model");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { CALL_LANGUAGES, DEFAULT_VOICE_V2, parseVoiceV2 } = await import("tamara-voice");
  const { languageRule, profileInstructions, resolveVoiceProfile } = await import("tamara-voice/engine");
  const { servedLanguageRule } = await import("../../lib/agent/call-language-rule");
  const { DEFAULT_PERSONA } = await import("../../lib/persona/contract");
  const { languageStatements } = await import("./fixtures/call-language-statements");
  type Effects = typeof DRY_INBOUND_EFFECTS;

  // ── Fixture: one account, two numbers, the account-level agent ON ──────
  await db.execute(sql`DELETE FROM users WHERE id = ${ACC}`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, subscription_plan, subscription_status, email_verified)
    VALUES (${ACC}, 'b2@connector-route.example.com', 'x', 'Route Mock', 'premium', 'active', true)`);
  const tools = {
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent: { enabled: true, url: ACCOUNT_HOOK, mode: "lead", secret: ACCOUNT_SECRET },
  };
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config)
    VALUES (${ACC}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en', ${JSON.stringify(tools)}::jsonb)`);
  await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${ACC}, ${PA}), (${ACC}, ${PB})`);
  const [{ id: PB_ID }] = (await db.execute(sql`SELECT id FROM phone_numbers WHERE phone_number = ${PB}`)) as unknown as Array<{ id: string }>;

  // ── Effects: everything captured, no DNS (a public mock address) ──────
  const alerts: Array<{ key: string; dedupMs: number }> = [];
  const events: Array<{ event: string; metadata?: Record<string, unknown> }> = [];
  const unreadable: string[] = [];
  const fx = (over: Partial<Effects> = {}): Effects => ({
    ...DRY_INBOUND_EFFECTS,
    logEvent: (async (e: { event: string; metadata?: Record<string, unknown> }) => {
      events.push(e);
    }) as unknown as Effects["logEvent"],
    alertAdmins: async (a) => {
      alerts.push(a as { key: string; dedupMs: number });
      return true;
    },
    reportUnreadable: (kind) => {
      unreadable.push(kind);
    },
    // internal.example.com stands for a name that resolves to a private address.
    urlCheck: { resolver: async (h) => [{ address: h === "internal.example.com" ? "10.0.0.1" : "93.184.216.34", family: 4 }] },
    ...over,
  });
  const reset = () => {
    alerts.length = 0;
    events.length = 0;
    unreadable.length = 0;
  };
  const call = async (q: Record<string, string>, f: Effects = fx()) => {
    const res = await buildInboundConfig(new URLSearchParams(q), f);
    assert.equal(res.status, 200, `status for ${JSON.stringify(q)}`);
    // Let fire-and-forget sinks run.
    await new Promise((r) => setImmediate(r));
    // B3: the route token carries iat (seconds): normalised here, checked in 2b.
    return (await res.text()).replace(/"updatedAt":"[^"]+"/g, '"updatedAt":"*"').replace(/"connectorRoute":"[^"]+"/g, '"connectorRoute":"*"');
  };
  const parse = (t: string) => JSON.parse(t) as Record<string, unknown>;
  const without = (t: string, k: string) => {
    const o = parse(t);
    delete o[k];
    return JSON.stringify(o);
  };
  const onA = { phone: PA };
  const onB = { phone: PB };
  const web = { userId: ACC };

  // ── 1. Zero rows: today's payload, identical to the routing bypassed ───
  const zeroA = await call(onA);
  const zeroB = await call(onB);
  const zeroWeb = await call(web);
  assert.equal(zeroA, await call(onA, fx({ connectorDeps: null })), "zero rows on A = bypassed");
  assert.equal(zeroB, await call(onB, fx({ connectorDeps: null })), "zero rows on B = bypassed");
  assert.equal(zeroWeb, await call(web, fx({ connectorDeps: null })), "zero rows on web = bypassed");
  assert.deepEqual(parse(zeroA).clientAgent, { url: ACCOUNT_HOOK, secret: ACCOUNT_SECRET, mode: "lead" }, "the account-level agent");
  assert.equal(zeroA, zeroB, "zero rows: every number gets the account's agent");
  assert.ok(!events.some((e) => e.event === "connector_route"), "zero rows: no route event");
  assert.equal(alerts.length, 0);
  console.log("ok: 1. zero rows + account agent ON = today's payload (= routing bypassed), on A, B and web");

  // ── 1b. A phone call with no time zone stored is counted, once per account ─
  {
    const { LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
    const { NO_TIME_ZONE_EVENT } = await import("../../lib/no-time-zone-event");
    const { EVENT_CLASSES } = await import("../../lib/event-classes");
    assert.equal(EVENT_CLASSES[NO_TIME_ZONE_EVENT], "admin");
    assert.equal(DRY_INBOUND_EFFECTS.noteCallWithoutTimeZone, undefined, "the dry run counts nothing");
    const written = async () =>
      (await db.execute(sql`SELECT message, metadata FROM events WHERE user_id = ${ACC} AND event = ${NO_TIME_ZONE_EVENT}`)) as unknown as Array<{ message: string; metadata: unknown }>;
    const pending: Promise<void>[] = [];
    const counted = fx({
      noteCallWithoutTimeZone: (id, site) => {
        const p = LIVE_INBOUND_EFFECTS.noteCallWithoutTimeZone!(id, site);
        pending.push(p);
        return p;
      },
    });
    const callCounted = async (q: Record<string, string>) => {
      const text = await call(q, counted);
      await Promise.all(pending);
      return text;
    };
    await callCounted(web);
    assert.equal(pending.length, 0, "a dashboard test is not a call");
    await db.execute(sql`UPDATE users SET time_zone = 'Europe/Paris' WHERE id = ${ACC}`);
    await callCounted(onA);
    assert.equal(pending.length, 0, "a stored zone is not counted");
    await db.execute(sql`UPDATE users SET time_zone = NULL WHERE id = ${ACC}`);
    assert.equal(await callCounted(onA), zeroA, "the payload does not change");
    await callCounted(onB);
    await callCounted(onA);
    const rows = await written();
    assert.equal(rows.length, 1, "three calls, one event");
    assert.deepEqual(rows[0].metadata, { site: "reception" });
    await db.execute(sql`DELETE FROM events WHERE user_id = ${ACC} AND event = ${NO_TIME_ZONE_EVENT}`);
    await db.execute(sql`UPDATE users SET site = 'vox' WHERE id = ${ACC}`);
    await callCounted(onA);
    assert.deepEqual((await written()).map((r) => r.metadata), [{ site: "vox" }]);
    await db.execute(sql`UPDATE users SET site = 'reception' WHERE id = ${ACC}`);
    const boom = fx({ noteCallWithoutTimeZone: async () => { throw new Error("mock failure"); } });
    assert.equal(await call(onA, boom), zeroA, "a failing count changes nothing on the call");
    console.log("ok: 1b. a phone call with no zone stored: one admin event per account, with its site; tests and stored zones not counted");
  }

  // ── 2. One enabled connector on B ──────────────────────────────────────
  const sealed = sealSecret(CONNECTOR_SECRET);
  assert.ok(sealed !== CONNECTOR_SECRET && !sealed.includes(CONNECTOR_SECRET), "the stored secret is sealed");
  const [{ id: K }] = (await db.execute(sql`INSERT INTO connectors (user_id, name, url, mode, secret, phone_number_id, last_test_at, last_test_ok)
    VALUES (${ACC}, ${CONNECTOR_NAME}, ${BOT_HOOK}, 'voice', ${sealed}, ${PB_ID}, now(), true) RETURNING id`)) as unknown as Array<{ id: string }>;
  const setRow = (patch: ReturnType<typeof sql>) => db.execute(sql`UPDATE connectors SET ${patch} WHERE id = ${K}`);
  reset();
  const connB = await call(onB);
  assert.deepEqual(parse(connB).clientAgent, { url: BOT_HOOK, secret: CONNECTOR_SECRET, mode: "voice" }, "the connector's agent, secret opened");
  assert.equal(without(without(connB, "clientAgent"), "connectorRoute"), without(zeroA, "clientAgent"), "the rest of the payload is the account's");
  assert.deepEqual(
    Object.keys(parse(connB)).filter((k) => k !== "connectorRoute"),
    Object.keys(parse(zeroA)),
    "same keys, same order (B3's connectorRoute is the only new served field)",
  );
  assert.equal(parse(connB).connectorRoute, "*", "B3: the connector route token is served on the connector route");
  assert.deepEqual(events.filter((e) => e.event === "connector_route").map((e) => e.metadata), [
    { kind: "connector", connectorId: K, failed: false, accountAgentIgnored: false },
  ]);
  reset();
  const recA = await call(onA);
  assert.ok(!("clientAgent" in parse(recA)), "number A: no clientAgent, even with the account-level agent ON");
  assert.equal(recA, without(zeroA, "clientAgent"), "number A = today's payload minus clientAgent");
  assert.deepEqual(events.filter((e) => e.event === "connector_route").map((e) => e.metadata), [
    { kind: "reception", connectorId: null, failed: false, accountAgentIgnored: true },
  ]);
  const recWeb = await call(web);
  assert.ok(!("clientAgent" in parse(recWeb)), "web (no number) with rows: no clientAgent");
  assert.equal(alerts.length, 0, "no alert on the normal paths");
  console.log("ok: 2. connector on B: its agent (url / mode / opened secret), the rest = the account's; A and web: no clientAgent");

  // ── 2b. B3: the served route token verifies for this account and connector ─
  {
    const { verifyConnectorRoute, connectorRouteKey } = await import("../../lib/connectors/route-token");
    const raw = await buildInboundConfig(new URLSearchParams(onB), fx());
    const token = ((await raw.json()) as Record<string, unknown>).connectorRoute;
    assert.equal(typeof token, "string");
    assert.deepEqual(verifyConnectorRoute(token, { accountId: ACC, key: connectorRouteKey() }), { ok: true, connectorId: K });
    assert.ok(!(token as string).includes(K), "the id is not served in clear");
    assert.ok(!("connectorRoute" in parse(recA)) && !("connectorRoute" in parse(recWeb)), "reception payloads: no token");
    assert.ok(!("connectorRoute" in parse(zeroA)) && !("connectorRoute" in parse(zeroWeb)), "legacy payloads: no token");
    // No SECRETS_KEY → no token: the rest of the connector payload is unchanged.
    const saved = { k: process.env.SECRETS_KEY, id: process.env.SECRETS_KEY_ID };
    delete process.env.SECRETS_KEY;
    delete process.env.SECRETS_KEY_ID;
    // A plain secret, so the connector's agent is still served without a key.
    await setRow(sql`secret = ${CONNECTOR_SECRET}`);
    const noKey = await call(onB);
    process.env.SECRETS_KEY = saved.k;
    process.env.SECRETS_KEY_ID = saved.id;
    await setRow(sql`secret = ${sealed}`);
    assert.ok(!("connectorRoute" in parse(noKey)), "no SECRETS_KEY: no token");
    assert.equal(noKey, without(connB, "connectorRoute"), "no SECRETS_KEY: the connector payload minus the token");
    console.log("ok: 2b. B3 token: served on the connector route only, verifies (account + connector), absent without SECRETS_KEY");
  }

  // ── 2d. The SAMPLE agent's address: its machine names join the key terms ─
  // PROVOKED DB STATE (restored below): the connector's address, then its voice.
  {
    const { SAMPLE_AGENT_URL, sampleMachineNames } = await import("../../lib/sample-agent");
    const terms = (t: string) => (parse(t).voiceProfile as { keyTerms: string[] }).keyTerms;
    const stored = async () => JSON.stringify(await db.execute(sql`SELECT voice_config FROM connectors WHERE id = ${K}`));
    assert.deepEqual(terms(connB), [], "presence: no key term on the customer's own address");
    const storedBefore = await stored();
    await setRow(sql`url = ${SAMPLE_AGENT_URL}`);
    const sample = await call(onB);
    assert.deepEqual(terms(sample), sampleMachineNames("en"), "the sample's address: the names in the call's language");
    const o = parse(sample);
    const b = parse(connB);
    (o.voiceProfile as { keyTerms: string[] }).keyTerms = [];
    assert.equal(JSON.stringify({ ...o, clientAgent: 0 }), JSON.stringify({ ...b, clientAgent: 0 }), "nothing else changes");
    assert.equal(await stored(), storedBefore, "nothing is stored");
    await setRow(sql`voice_config = ${JSON.stringify({ ...DEFAULT_VOICE, keyTerms: ["Acme", "moka"] })}::jsonb`);
    assert.deepEqual(terms(await call(onB)), ["Acme", "moka", ...sampleMachineNames("en").filter((n) => n !== "Moka")], "the customer's own first, no duplicate");
    for (const near of [`${SAMPLE_AGENT_URL}/`, `${SAMPLE_AGENT_URL}?x=1`]) {
      await setRow(sql`url = ${near}`);
      assert.deepEqual(terms(await call(onB)), ["Acme", "moka"], `not the sample's exact address: ${near}`);
    }
    // The sample's connector switched off: its agent isn't served, so neither are its names.
    await setRow(sql`url = ${SAMPLE_AGENT_URL}, voice_config = NULL, enabled = false`);
    assert.equal(await call(onB), recA, "switched off: the reception payload, byte for byte");
    await setRow(sql`url = ${BOT_HOOK}, enabled = true`);
    assert.equal(await call(onB), connB, "back on the customer's own address: today's bytes, nothing left behind");
    console.log("ok: 2d. the sample's exact address: its machine names as key terms, nothing stored, any other address unchanged");
  }

  // ── 2c. "lead": the agent's own script, never the receptionist's ───────
  // PROVOKED DB STATE (restored below): the connector in "lead" mode, a
  // company sheet, orders on and a transfer number on the account.
  {
    const { leadAgentGreeting } = await import("../../lib/agent/lead-agent");
    const [before] = (await db.execute(sql`SELECT tools_config, transfer_number, business, greeting_instructions FROM agent_configs WHERE user_id = ${ACC}`)) as unknown as Array<Record<string, unknown>>;
    await db.execute(sql`UPDATE agent_configs SET transfer_number = '+15550000199', business = ${JSON.stringify({ centres: [{ id: "c1", name: "Mock Centre" }] })}::jsonb,
      instructions = 'SCRIPT-RECEPTION', greeting_instructions = 'Greet the caller briefly.' WHERE user_id = ${ACC}`);
    // A RECEPTION account keeps its receptionist in "lead" mode: only the agent's own field tells the modes apart.
    {
      const asVoice = parse(await call(onB));
      await setRow(sql`mode = 'lead'`);
      const asLead = parse(await call(onB));
      assert.deepEqual(asLead.clientAgent, { url: BOT_HOOK, secret: CONNECTOR_SECRET, mode: "lead" }, "presence: lead is served");
      assert.ok((asLead.instructions as string).includes("SCRIPT-RECEPTION"));
      assert.equal(JSON.stringify({ ...asLead, clientAgent: 0 }), JSON.stringify({ ...asVoice, clientAgent: 0 }), "reception account: the receptionist's payload, byte for byte");
      await setRow(sql`mode = 'voice'`);
    }
    await db.execute(sql`UPDATE users SET site = 'vox' WHERE id = ${ACC}`);
    const voiceMode = parse(await call(onB));
    const reception = parse(await call(onA));
    await setRow(sql`mode = 'lead'`);
    const lead = parse(await call(onB));
    const text = lead.instructions as string;
    // Presence controls: the receptionist's script and tools ARE there on the other routes.
    for (const p of [voiceMode, reception]) {
      assert.ok((p.instructions as string).includes("SCRIPT-RECEPTION"));
      assert.equal((p.features as Record<string, boolean>).calendar, true);
      assert.ok(p.business, "the sheet's tools");
      assert.match(p.greetingInstructions as string, /^Greet the caller briefly/);
    }
    assert.deepEqual(lead.clientAgent, { url: BOT_HOOK, secret: CONNECTOR_SECRET, mode: "lead" });
    assert.match(text, /appelle d'abord `ask_client_agent`/);
    assert.match(text, /transfer_call/);
    assert.ok(!text.includes("SCRIPT-RECEPTION") && !/CAPACITÉS ACTIVÉES/.test(text), "nothing of the receptionist's script");
    assert.ok(!text.includes(CONNECTOR_NAME), "the internal name is never said");
    assert.deepEqual(languageStatements(text).slice(0, 1), ["en"], "the call's language block is kept");
    const f = lead.features as Record<string, boolean>;
    assert.deepEqual([f.calendar, f.crm, lead.ordersEnabled, lead.business, lead.knowledge], [false, false, false, null, null], "no booking, contact, order or sheet tool");
    assert.ok(!("calendarPlaces" in lead));
    assert.equal(lead.transferNumber, "+15550000199", "transfer kept");
    assert.equal(lead.greetingInstructions, leadAgentGreeting("en"), "a spoken greeting, not the account's directive");
    assert.ok(!/book_appointment|caller_hint/.test(lead.perCallContextTemplate as string));
    const MINE = ["instructions", "greetingInstructions", "features", "ordersEnabled", "business", "knowledge", "perCallContextTemplate", "calendarPlaces", "clientAgent"];
    for (const k of new Set([...Object.keys(lead), ...Object.keys(voiceMode)]))
      if (!MINE.includes(k)) assert.deepEqual(lead[k], voiceMode[k], `${k}: unchanged by the mode`);
    // A caller with past visits: known to the receptionist, never to the agent's voice (it knows nothing about the business).
    {
      const visits = { visits: 3, lastVisitAt: "2026-01-05T10:00:00.000Z", nextVisitAt: null, regular: false, name: "Mocka" };
      const known = { ...fx(), getClientProfile: async () => visits } as unknown as Effects;
      assert.equal(parse(await call(onB, known)).clientProfile, null, "lead: no visit history");
      await setRow(sql`mode = 'voice'`);
      assert.deepEqual(parse(await call(onB, known)).clientProfile, visits, "presence: voice mode is still served it");
      await setRow(sql`mode = 'lead'`);
    }
    // The agent can't be asked (no secret): no promise to ask it, and still not the receptionist's script.
    await setRow(sql`secret = NULL`);
    const alone = parse(await call(onB));
    assert.ok(!("clientAgent" in alone));
    assert.ok(!/ask_client_agent|SCRIPT-RECEPTION/.test(alone.instructions as string));
    assert.match(alone.instructions as string, /N'invente aucun fait/);
    assert.equal((alone.features as Record<string, boolean>).calendar, false);
    assert.equal(alone.greetingInstructions, leadAgentGreeting("en"));
    await setRow(sql`secret = ${sealed}, mode = 'voice'`);
    await db.execute(sql`UPDATE users SET site = 'reception' WHERE id = ${ACC}`);
    await db.execute(sql`UPDATE agent_configs SET transfer_number = ${before.transfer_number as string}, business = ${before.business === null ? null : JSON.stringify(before.business)}::jsonb,
      instructions = 'Mock instructions.', greeting_instructions = ${before.greeting_instructions as string} WHERE user_id = ${ACC}`);
    assert.equal(await call(onB), connB, "2c restored: voice mode is section 2's payload again, byte for byte");
    reset();
    console.log("ok: 2c. lead: its own instructions / greeting, no reception tool, transfer kept; agent not served → no promise, no script");
  }

  // ── 3. The connector OFF ───────────────────────────────────────────────
  await setRow(sql`enabled = false`);
  const offB = await call(onB);
  assert.equal(offB, recA, "connector OFF on B = the reception payload, byte for byte");
  await setRow(sql`enabled = true`);
  console.log("ok: 3. connector OFF → no clientAgent on B (= reception, byte-identical)");

  // ── 4. The connector's voice ───────────────────────────────────────────
  const v = { ...DEFAULT_VOICE, voiceId: "cedar", patience: 2 };
  await setRow(sql`voice_config = ${JSON.stringify(v)}::jsonb`);
  const voiced = parse(await call(onB));
  // OpenAI-SERVED with the default model (account OpenAI, column default; connector "auto", no model):
  // today's voice with ONLY the model → the latest offered (VP 2026-12-08, lib/openai-latest-model.ts).
  const todayVoice = servedConnectorVoice(v, LEGACY_DEFAULT_OPENAI_MODEL);
  assert.deepEqual(voiced.voiceConfig, { ...todayVoice, advanced: { ...todayVoice.advanced, model: latestOpenaiModel() } }, "voiceConfig = the connector's voice");
  assert.equal(voiced.voice, "cedar", "legacy voice field from the connector's voice");
  assert.equal((voiced.voiceProfile as { turnSensitivity: number }).turnSensitivity, 2);
  assert.notEqual(parse(zeroA).voice, "cedar", "the account's voice differs (the test is meaningful)");
  assert.deepEqual(voiced.clientAgent, { url: BOT_HOOK, secret: CONNECTOR_SECRET, mode: "voice" });
  // On A the account's voice, untouched.
  assert.equal(await call(onA), recA, "A keeps the account's voice");
  await setRow(sql`voice_config = NULL`);
  assert.equal(await call(onB), connB, "voice_config NULL = the account's voice again");
  console.log("ok: 4. voice_config served when set (voiceConfig + legacy fields); NULL = the account's");

  // ── 4b. The call's ONE language ──────────────────────────────────────
  // DB state provoked (restored below): agent_configs.primary_language,
  // persona_config and voice_profile of the mock account, the connector's
  // voice_config.
  {
    const START = ["fr", "he", "en"];
    const [orig] = (await db.execute(sql`SELECT primary_language, persona_config, voice_profile FROM agent_configs WHERE user_id = ${ACC}`)) as unknown as Array<{
      primary_language: string | null;
      persona_config: unknown;
      voice_profile: unknown;
    }>;
    const HINTS = ["auto", "fr", "he", "en"] as const;
    let n = 0;
    // primary_language is NOT NULL in the database: "unset" is covered by voice-v2-reader.test.ts.
    for (const primaryLanguage of ["fr", "he", "en"])
      for (const others of [false, true]) {
        const accountPrimary = primaryLanguage ?? "fr";
        const other = accountPrimary === "en" ? "he" : "en";
        const persona = others ? JSON.stringify({ ...DEFAULT_PERSONA, primaryLanguage: accountPrimary, languages: [other] }) : null;
        await db.execute(sql`UPDATE agent_configs SET primary_language = ${primaryLanguage}, persona_config = ${persona}::jsonb WHERE user_id = ${ACC}`);
        // The receptionist on A (no connector): the reference instructions.
        const rec = parse(await call(onA));
        assert.equal(rec.primaryLanguage, primaryLanguage, "receptionist: the stored primaryLanguage, as is");
        // The receptionist with an admin hint: served as is (the hint still decides there).
        for (const languageHint of HINTS) {
          await db.execute(sql`UPDATE agent_configs SET voice_profile = ${JSON.stringify({ languageHint })}::jsonb WHERE user_id = ${ACC}`);
          const rh = parse(await call(onA));
          assert.equal((rh.voiceProfile as { languageHint: string }).languageHint, languageHint, `receptionist: hint ${languageHint} served as is`);
          assert.equal(rh.instructions, rec.instructions, "receptionist: the hint never changes the instructions");
          assert.equal(rh.primaryLanguage, primaryLanguage);
        }
        await db.execute(sql`UPDATE agent_configs SET voice_profile = ${orig.voice_profile === null ? null : JSON.stringify(orig.voice_profile)}::jsonb WHERE user_id = ${ACC}`);
        for (const preferred of [...CALL_LANGUAGES, undefined])
          for (const languageLock of [false, true])
            for (const engine of ["openai", "gemini", "xai"] as const)
              for (const languageHint of HINTS) {
              const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, engine, languageLock, advanced: { ...DEFAULT_VOICE_V2.advanced, languageHint }, ...(preferred ? { language: { preferred } } : {}) });
              assert.ok(r.ok);
              await setRow(sql`voice_config = ${JSON.stringify(r.value)}::jsonb`);
              const p = parse(await call(onB));
              const label = `account ${primaryLanguage} × agent ${preferred} × lock ${languageLock} × spoken ${others} × ${engine} × hint ${languageHint}`;
              const fromAgent = preferred !== undefined && START.includes(preferred);
              const effective = fromAgent ? (preferred as string) : accountPrimary;
              assert.equal(p.primaryLanguage, fromAgent ? effective : primaryLanguage, `${label}: served primaryLanguage`);
              const prof = p.voiceProfile as Parameters<typeof resolveVoiceProfile>[0];
              // The worker's prompt lines (config-fetcher keeps a start language, else "fr").
              const worker = profileInstructions(resolveVoiceProfile(prof), p.realtimeProvider as "openai", {
                model: p.model as string,
                speed: p.speed as number,
                primaryLanguage: (p.primaryLanguage as string | null) ?? undefined,
                webhookMode: false,
              });
              const prompt = [p.instructions as string, worker].join("\n\n");
              const hintNamesOther = languageHint !== "auto" && languageHint !== effective;
              assert.equal((prof as { languageHint: string }).languageHint, fromAgent && hintNamesOther ? "auto" : languageHint, `${label}: served hint`);
              // A hint naming another language off the agent's calls: today's behaviour (not one language).
              if (fromAgent || !hintNamesOther) {
                assert.deepEqual([...new Set(languageStatements(prompt))], [effective], `${label}: exactly one language, effectiveLanguage\n${prompt}`);
              }
              // Voice v2: never a language sentence in the style line (the prompt's language block carries the ONE rule).
              const sentence = /Start the call in/.test((prof as { speakingStyle: string }).speakingStyle);
              assert.equal(sentence, false, `${label}: no language sentence in the style line`);
              if (!fromAgent) {
                // Voice v2: the receptionist's instructions byte for byte, EXCEPT the language rule, which is the
                // CALL's: the served engine's languages (a pinned Gemini / Grok names no hébreu) and the agent's lock.
                const RULE_RE = /\nLangue : [^\n]*(?:\n- [^\n]*)*/;
                const served = servedLanguageRule({ primary: effective, spoken: others ? [other] : [], engine: String(p.realtimeProvider), model: String(p.model), lock: languageLock });
                const callRule = `\n${languageRule({ call: effective, supported: served.supported, lock: languageLock, lang: "fr" })}`;
                assert.ok(RULE_RE.test(rec.instructions as string), `${label}: the receptionist has a language rule (presence control)`);
                assert.equal(p.instructions, (rec.instructions as string).replace(RULE_RE, () => callRule), `${label}: the receptionist's instructions, byte for byte except the call's language rule`);
              }
              n++;
              }
      }
    assert.equal(n, 1008);
    await setRow(sql`voice_config = NULL`);
    await db.execute(sql`UPDATE agent_configs SET primary_language = ${orig.primary_language}, persona_config = ${orig.persona_config === null ? null : JSON.stringify(orig.persona_config)}::jsonb WHERE user_id = ${ACC}`);
    assert.equal(await call(onB), connB, "4b restored: the connector call is section 2's again");
    reset();
    console.log(`ok: 4b. ${n} combinations through buildInboundConfig: one language per call, the effective one`);
  }

  // ── 5. Safety rules ────────────────────────────────────────────────────
  // A secret sealed with another key can't be opened → not served (reported).
  reset();
  const prevKey = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = KEY_2;
  process.env.SECRETS_KEY_ID = "mock2";
  const foreign = sealSecret(CONNECTOR_SECRET);
  process.env.SECRETS_KEY = prevKey;
  process.env.SECRETS_KEY_ID = "mock1";
  await setRow(sql`secret = ${foreign}`);
  assert.equal(await call(onB), recA, "unopenable secret → not served (= reception)");
  assert.deepEqual(unreadable, ["client_agent"], "reported once");
  // No secret → not served + the deduped alert.
  reset();
  await setRow(sql`secret = NULL`);
  assert.equal(await call(onB), recA, "no secret → not served (= reception)");
  assert.deepEqual(alerts.map((a) => [a.key, a.dedupMs]), [[connectorNoSecretAlertKey(ACC), 24 * 60 * 60 * 1000]]);
  assert.equal(connectorNoSecretAlertKey(ACC), `client_agent_no_secret:${ACC}`);
  assert.ok(events.some((e) => e.event === "client_agent_no_secret"));
  // An unsafe url → not served: refused by the static shape (an IP literal)
  // or by the full check at serve time (a name resolving to a private address).
  await setRow(sql`secret = ${sealed}, url = 'https://127.0.0.1/hook'`);
  assert.equal(await call(onB), recA, "IP-literal url → not served (= reception)");
  reset();
  await setRow(sql`url = 'https://internal.example.com/hook'`);
  assert.equal(await call(onB), recA, "url resolving to a private address → not served (= reception)");
  assert.ok(events.some((e) => e.event === "client_agent_unsafe"), "checkAgentUrl refused it at serve time");
  // A plain (pre-E1) secret is served as is.
  await setRow(sql`secret = ${CONNECTOR_SECRET}, url = ${BOT_HOOK}`);
  assert.equal(await call(onB), connB, "a plain secret serves the same payload");
  await setRow(sql`secret = ${sealed}`);
  assert.equal(await call(onB), connB);
  console.log("ok: 5. unopenable secret / no secret (+ alert) / unsafe url → not served");

  // ── 6. Fail-open: throw injection ──────────────────────────────────────
  const real = (await import("../../lib/connectors/route-load")).LIVE_CONNECTOR_ROUTE_DEPS;
  const injections: Array<[string, Partial<Effects>]> = [
    ["rows read rejects", { connectorDeps: { ...real, loadRows: async () => Promise.reject(new Error("mock db down")) } }],
    ["rows read throws synchronously", { connectorDeps: { ...real, loadRows: (() => { throw new Error("mock sync"); }) as never } }],
    ["number read rejects", { connectorDeps: { ...real, dialedPhoneRowId: async () => Promise.reject(new Error("mock db down")) } }],
    ["bad row (mode)", { connectorDeps: { ...real, loadRows: async (a) => (await real.loadRows(a)).map((r) => ({ ...r, mode: "boss" })) } }],
    ["bad row (voice_config)", { connectorDeps: { ...real, loadRows: async (a) => (await real.loadRows(a)).map((r) => ({ ...r, voiceConfig: { voiceId: "x" } })) } }],
  ];
  for (const [name, over] of injections) {
    reset();
    assert.equal(await call(onB, fx(over)), recA, `${name}: byte-identical to the reception payload`);
    assert.deepEqual(alerts.map((a) => [a.key, a.dedupMs]), [[connectorRouteFailedAlertKey(ACC), 24 * 60 * 60 * 1000]], `${name}: one alert`);
    assert.ok(events.some((e) => e.event === "connector_route" && e.metadata?.failed === true));
  }
  // An alert sink that throws (sync / async) and an event sink that throws: nothing changes.
  const failing: Partial<Effects> = { connectorDeps: { ...real, loadRows: async () => Promise.reject(new Error("mock db down")) } };
  for (const sink of [() => { throw new Error("sync sink"); }, async () => Promise.reject(new Error("async sink"))]) {
    assert.equal(await call(onB, fx({ ...failing, alertAdmins: sink as never })), recA, "a throwing alert sink changes nothing");
  }
  assert.equal(connectorRouteFailedAlertKey(ACC), `connector_route_failed:${ACC}`);
  console.log(`ok: 6. fail-open: ${injections.length} injections → the reception payload byte for byte + one daily alert`);

  // ── 7. Never served ────────────────────────────────────────────────────
  for (const t of [connB, recA, recWeb]) {
    assert.ok(!t.includes(CONNECTOR_NAME), "the connector's name is never served");
    assert.ok(!t.includes(K), "the connector's id is never served");
    assert.ok(!t.includes(PB_ID), "the number's row id is never served");
    assert.ok(!/lastTest|last_test|connectorId|phoneNumberId/.test(t), "no connector column served");
    assert.ok(!t.includes(sealed), "the sealed secret is never served");
  }
  console.log("ok: 7. never served: connector name / id / number id / test results / sealed value");

  // ── 7b. The avatar is purely visual: the payload is byte-identical ─────
  {
    const before = await call(onB);
    await setRow(sql`avatar = '07'`);
    const [{ avatar }] = (await db.execute(sql`SELECT avatar FROM connectors WHERE id = ${K}`)) as unknown as Array<{ avatar: string | null }>;
    assert.equal(avatar, "07", "presence: the avatar is stored");
    assert.ok("clientAgent" in parse(before), "presence: the connector is served");
    assert.equal(await call(onB), before, "the same payload with an avatar, byte for byte");
    await setRow(sql`avatar = NULL`);
    console.log("ok: 7b. an avatar changes no byte of the call payload");
  }

  // ── 8. A soft-deleted connector never routes ───────────────────────────
  // Worst case: deleted_at set but the number NOT cleared (the DELETE route
  // clears it too): the deleted_at filter alone keeps it off the call path.
  const [{ id: PA_ID }] = (await db.execute(sql`SELECT id FROM phone_numbers WHERE phone_number = ${PA}`)) as unknown as Array<{ id: string }>;
  await db.execute(sql`INSERT INTO connectors (user_id, name, url, mode, secret, phone_number_id, enabled)
    VALUES (${ACC}, 'Mock bot A', 'https://bot-a.example.com/hook', 'lead', ${sealed}, ${PA_ID}, false)`);
  await setRow(sql`deleted_at = now()`);
  reset();
  assert.equal(await call(onB), recA, "a deleted connector on B → reception (byte-identical)");
  assert.deepEqual(events.filter((e) => e.event === "connector_route").map((e) => e.metadata), [
    { kind: "reception", connectorId: null, failed: false, accountAgentIgnored: true },
  ], "routed as reception, never to the deleted id");
  await db.execute(sql`DELETE FROM connectors WHERE user_id = ${ACC} AND deleted_at IS NULL`);
  reset();
  for (const q of [onA, onB]) assert.equal(await call(q), recA, `deleted rows only → reception, never the legacy agent (${q.phone})`);
  assert.ok(!("clientAgent" in parse(await call(web))), "web: no clientAgent either");
  assert.ok(events.filter((e) => e.event === "connector_route").every((e) => e.metadata?.kind === "reception"));
  console.log("ok: 8. a soft-deleted connector never routes (B → reception; deleted rows only → reception, not legacy)");

  // ── 9. A converted account: the legacy PUT can't bring an agent back ────
  {
    const { NextRequest } = await import("next/server");
    const toolsRoute = await import("../../app/api/dashboard/tools/route");
    const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
    assert.ok((globalThis as { __campgateHooks?: boolean }).__campgateHooks, "auth double loaded (scripts/connector-route-db.sh)");
    g.__campgateSession = { user: { id: ACC, email: "b2@connector-route.example.com" } };
    const put = async (clientAgent: Record<string, unknown>) => {
      const res = await toolsRoute.PUT(
        new NextRequest("http://localhost/api/dashboard/tools", { method: "PUT", body: JSON.stringify({ tools: { clientAgent } }), headers: { "content-type": "application/json" } }),
      );
      return res.status;
    };
    const [{ live, ever }] = (await db.execute(
      sql`SELECT count(*) FILTER (WHERE deleted_at IS NULL)::int AS live, count(*)::int AS ever FROM connectors WHERE user_id = ${ACC}`,
    )) as unknown as Array<{ live: number; ever: number }>;
    assert.deepEqual([live, ever > 0], [0, true], "converted: rows ever, none live");
    // An IP-literal public address: the PUT's url check needs no DNS.
    const LEGACY_BACK = "https://93.184.216.34/hook";
    assert.equal(await put({ enabled: false }), 200, "PUT: the account-level agent OFF");
    assert.equal(await put({ enabled: true, url: LEGACY_BACK, mode: "lead", secret: "mock-legacy-back-secret" }), 200, "PUT: ON again with a valid secret + url");
    const [{ stored }] = (await db.execute(sql`SELECT tools_config->'clientAgent'->>'enabled' AS stored FROM agent_configs WHERE user_id = ${ACC}`)) as unknown as Array<{
      stored: string;
    }>;
    assert.equal(stored, "true", "the PUT did store the account-level agent ON");
    reset();
    for (const q of [onA, onB, web]) {
      const t = await call(q);
      assert.ok(!("clientAgent" in parse(t)), `converted account: no clientAgent after the legacy PUT (${JSON.stringify(q)})`);
      assert.ok(!t.includes(LEGACY_BACK) && !t.includes("mock-legacy-back-secret"), "nor its url / secret anywhere");
    }
    assert.ok(events.filter((e) => e.event === "connector_route").every((e) => e.metadata?.kind === "reception"), "every call routed as reception");
    g.__campgateSession = null;
    console.log("ok: 9. converted account: the legacy PUT (OFF then ON, valid secret + url) serves no clientAgent on any number nor the web");
  }

  // ── 10. A NUMBERLESS connector never routes ─────────────────────────────
  // Created before its number (POST without phoneNumberId), enabled, a valid
  // url and secret: no call reaches it, on any number nor on the web.
  const [{ id: NL }] = (await db.execute(sql`INSERT INTO connectors (user_id, name, url, mode, secret, phone_number_id, enabled)
    VALUES (${ACC}, 'Mock numberless', ${BOT_HOOK}, 'voice', ${sealed}, NULL, true) RETURNING id`)) as unknown as Array<{ id: string }>;
  reset();
  for (const q of [onA, onB]) assert.equal(await call(q), recA, `a numberless connector: ${q.phone} → reception (byte-identical)`);
  const nlWeb = await call(web);
  assert.ok(!("clientAgent" in parse(nlWeb)) && !("connectorRoute" in parse(nlWeb)), "web: no clientAgent, no route token");
  assert.ok(events.filter((e) => e.event === "connector_route").every((e) => e.metadata?.kind === "reception" && e.metadata?.connectorId === null), "never routed to the numberless id");
  assert.ok(![await call(onA), await call(onB), nlWeb].some((t) => t.includes(NL)), "its id never served");
  console.log("ok: 10. a numberless connector never routes (A, B, web → reception)");

  await db.execute(sql`DELETE FROM users WHERE id = ${ACC}`);
  console.log("ALL CONNECTOR ROUTE DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
