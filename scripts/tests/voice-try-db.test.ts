// The vox real-voice try (#669) against a THROWAWAY Postgres:
//   1. the try account's ensure: idempotent (a second run writes nothing:
//      every row's xmin unchanged), and a DRIFT (an edited row, a second
//      connector) is reported, never overwritten, and the route refuses (503
//      + one voice_try_account_drift event);
//   2. the caps on the REAL limiter (consumeRateLimit, app_settings): 1
//      active, 2 per visitor, the global cap; each both ways; fail closed (the
//      ledger table gone → 503, no token); the windows rolled by AGEING the
//      stored timestamps, never by a wait;
//   3. INERT, each place as a behavioural case with a presence control (a
//      normal seeded account IS found / listed / counted / processed, the try
//      account is not): sign-in reads, the session guard, trial-cleanup,
//      billing expiry, usage warnings, renewal reminders, minutes admin
//      alerts, number propose and the admin number assign, the checkout,
//      internal-tenants-status, voice counts, the daily digest's figures, the
//      owner digest, admin Finance (its own line);
//   4. the cleanup at FIXED instants: a try test row aged VOICE_TRY_HISTORY_DAYS
//      + 1 h purged, − 1 h kept, a CUSTOMER's row aged the window + 1 day kept; the try ledgers pruned to their
//      window (49 h and 47 h gone after a run, 1 h kept), another bucket
//      untouched; a failing step raises voice_try_purge_failed.
//   5. (Realtime try) the seeded rows serve a LEAD connector on OpenAI with the
//      try's voice: the REAL session config (buildInboundConfig) for the
//      minted marker carries the opening line and the content rules in the
//      minted language, an empty greeting, the sample as the lead client
//      agent; rows in the OLD shape (connector in « voice » mode, no sheet)
//      → drift kind "try_rows_old_mode", NOTHING written, the route 503 + one
//      voice_try_account_drift { tables: ["try_rows_old_mode"] }; an admin
//      per-plan greeting template SET is never served to the try (a
//      customer on the same setup gets it).
// Provoked DB states (declared): the try rows put back on the PREVIOUS (salon)
// seed, then edited (the seed upgrade), the try account's rows edited then restored
// (drift, trialing / paid-period variants to prove each predicate is what
// excludes it), the try rows put back in the OLD shape then restored, the
// per-plan greeting template setting set then deleted, a
// second connector on it, app_settings ledgers with planted
// timestamps, app_settings renamed then renamed back (fail closed).
// Mock data only (example.com, +1555; documentation IPs). The session is a
// module double. Run with:  bash scripts/voice-try-db.sh

import assert from "node:assert/strict";

const url = process.env.VOICE_TRY_DB_TEST_URL;
if (!url) {
  console.log("skip: voice-try DB suite (no VOICE_TRY_DB_TEST_URL — see scripts/voice-try-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __voiceTryHooks?: boolean }).__voiceTryHooks) throw new Error("module hooks missing: run through scripts/voice-try-db.sh");
process.env.DATABASE_URL = url;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT|OPENAI|SECRETS_KEY)/.test(k)) delete process.env[k];
}
// NETWORK BLOCKED before any driver is imported (every module below is a
// dynamic import inside main): fetch throws AND is recorded, and the run FAILS
// if any attempt was made, even one a fail-open path swallowed. (Sockets stay
// open: the suite talks to its throwaway 127.0.0.1 Postgres.)
const networkAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  networkAttempts.push(String(input));
  throw new Error(`network disabled in voice-try-db: ${String(input)}`);
}) as typeof fetch;

const HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const PROXY_SECRET = "vt-db-mock-proxy-secret";
const AUTH_SECRET = "vt-db-mock-auth-secret";
const VOX_ORIGIN = "https://vox.aitamara.example.com";
Object.assign(process.env, {
  SITE_HOSTS: HOSTS,
  SITE_PROXY_SECRET: PROXY_SECRET,
  AUTH_SECRET,
  VOICE_TRY: "on",
  INTERNAL_SECRET: "mock-internal-secret",
  // DUMMY signer: the token is signed locally, nothing is sent anywhere.
  LIVEKIT_URL: "wss://mock.invalid",
  LIVEKIT_API_KEY: "mock_key",
  LIVEKIT_API_SECRET: "mock_secret_0123456789abcdef0123456789",
});

const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0x9a0);
const NORMAL_VOX = id(0x9a1); // a paying vox customer (active, paid period, connect)
const NORMAL_TRIAL = id(0x9a2); // a vox trial, ended (the cron pauses it)
const NORMAL_REC = id(0x9a3); // a reception customer
const NORMAL_CONN = id(0x9b1);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { ensureTryAccount, TRY_ACCOUNT_ID, TRY_CONNECTOR_ID, TRY_AGENT_CONFIG_ID, TRY_ACCOUNT_EMAIL } = await import("../../lib/voice-try/account");
  const { handleVoiceTry } = await import("../../lib/voice-try/handler");
  const { SAMPLE_AGENT_URL } = await import("../../lib/sample-agent");
  const { voiceTryDeps } = await import("../../lib/voice-try/deps");
  // The handler fires its report and forgets it (lib/voice-try/handler.ts `report`): a
  // fixed sleep raced it on a slow runner (main CI 10f1ca32: 0 rows after 50 ms). The
  // tests wrap deps.report to keep each report's promise, then AWAIT them: deterministic.
  const pendingReports: Promise<unknown>[] = [];
  const tracked = <D extends { report: (e: never) => Promise<void> }>(d: D): D => ({
    ...d,
    report: ((e: never) => {
      const p = d.report(e);
      pendingReports.push(p);
      return p;
    }) as D["report"],
  });
  const reportsSettled = async (atLeast: number) => {
    // The handler calls report in a microtask after it returns: let that turn run first.
    await Promise.resolve();
    assert.ok(pendingReports.length >= atLeast, `presence: ${atLeast} report(s) fired (got ${pendingReports.length})`);
    await Promise.allSettled(pendingReports.splice(0));
  };
  const { purgeTryHistory, pruneTryLedgers, runVoiceTryCleanup, VOICE_TRY_CLEANUP_DEPS } = await import("../../lib/voice-try/purge");
  const { VOICE_TRY_BUCKETS, VOICE_TRY_PLACE_SECONDS } = await import("../../lib/voice-try/policy");
  const { voiceTrySeed, VOICE_TRY_VOICE, VOICE_TRY_ENGINE, VOICE_TRY_OPENING } = await import("../../lib/voice-try/seed");
  const { reportVoiceTryOnce } = await import("../../lib/voice-try/deps");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => Array.from((await db.execute(q)) as unknown as Row[]);
  const one = async (q: ReturnType<typeof sql>) => (await rows(q))[0];
  const iso = (ms: number) => new Date(ms).toISOString();

  // ── Seed: one admin, three customers, each with a config ───────────────
  const T = Date.now();
  async function seedUser(uid: string, o: { email: string; site: string; status: string; paidUntil?: number | null; trialEndsAt?: number | null; role?: string; products?: unknown; verified?: boolean }) {
    await db.execute(sql`
      INSERT INTO users (id, email, password_hash, role, subscription_status, site, email_verified, paid_until, trial_ends_at, products, locale, created_at)
      VALUES (${uid}, ${o.email}, '$2a$04$mockmockmockmockmockmuQ1y0oZJ8cE4kqV0Xx1xYwz9nB2c3d4e', ${o.role ?? "user"}, ${o.status}, ${o.site},
              ${o.verified ?? true}, ${o.paidUntil == null ? null : iso(o.paidUntil)}::timestamptz,
              ${o.trialEndsAt == null ? null : iso(o.trialEndsAt)}::timestamptz,
              ${o.products === undefined ? null : JSON.stringify(o.products)}::jsonb, 'fr', ${iso(T - 40 * DAY)}::timestamptz)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions) VALUES (${uid}, 'mock', 'mock')`);
  }
  await seedUser(ADMIN, { email: "admin-vt@example.com", site: "reception", status: "active", role: "admin" });
  await seedUser(NORMAL_VOX, { email: "vox-vt@example.com", site: "vox", status: "active", paidUntil: T + 2 * DAY, products: { base: "connect", addons: [] } });
  await seedUser(NORMAL_TRIAL, { email: "trial-vt@example.com", site: "vox", status: "trialing", trialEndsAt: T - HOUR, products: { base: "connect", addons: [] } });
  await seedUser(NORMAL_REC, { email: "rec-vt@example.com", site: "reception", status: "active" });
  await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, secret) VALUES (${NORMAL_CONN}, ${NORMAL_VOX}, 'Mock', 'https://agent.example.com/ask', 'voice', 'mock-secret')`);

  const xmins = async () =>
    rows(sql`
      SELECT 'users' AS t, xmin::text AS x FROM users WHERE id = ${TRY_ACCOUNT_ID}
      UNION ALL SELECT 'agent_configs', xmin::text FROM agent_configs WHERE user_id = ${TRY_ACCOUNT_ID}
      UNION ALL SELECT 'connectors', xmin::text FROM connectors WHERE user_id = ${TRY_ACCOUNT_ID}
      ORDER BY 1`);

  // ── 1. The ensure ───────────────────────────────────────────────────────
  await test("ensure: the first run creates exactly the three rows as specified", async () => {
    assert.equal((await rows(sql`SELECT 1 FROM users WHERE id = ${TRY_ACCOUNT_ID}`)).length, 0, "absent before");
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    const u = await one(sql`SELECT email, password_hash, role, site, subscription_status, trial_ends_at, paid_until, email_verified, auto_renew, products FROM users WHERE id = ${TRY_ACCOUNT_ID}`);
    assert.equal(u.email, TRY_ACCOUNT_EMAIL);
    assert.ok(!String(u.password_hash).startsWith("$2"), "not a bcrypt hash");
    assert.deepEqual([u.role, u.site, u.subscription_status, u.trial_ends_at, u.paid_until, u.email_verified, u.auto_renew], ["user", "vox", "active", null, null, false, false]);
    assert.deepEqual(u.products, { base: "connect", addons: [] });
    const seed = voiceTrySeed();
    const sheet = await one(sql`SELECT company_sheet FROM users WHERE id = ${TRY_ACCOUNT_ID}`);
    assert.deepEqual(sheet.company_sheet, seed.companySheet, "the minimal company sheet");
    const cfg = await rows(sql`SELECT id, instructions, greeting_instructions, primary_language, agent_name, voice, ai_disclosure_enabled, inherit_admin_globals, business FROM agent_configs WHERE user_id = ${TRY_ACCOUNT_ID}`);
    assert.deepEqual(cfg.map((r) => r.id), [TRY_AGENT_CONFIG_ID]);
    assert.equal(cfg[0].instructions, seed.agentConfig.instructions);
    for (const lang of ["fr", "en"] as const) assert.ok(String(cfg[0].instructions).includes(VOICE_TRY_OPENING[lang]), `the ${lang} opening line`);
    assert.deepEqual(
      [cfg[0].greeting_instructions, cfg[0].primary_language, cfg[0].agent_name, cfg[0].voice, cfg[0].ai_disclosure_enabled, cfg[0].inherit_admin_globals],
      ["", "fr", "Tamara", VOICE_TRY_VOICE, false, false],
    );
    assert.deepEqual(cfg[0].business, seed.agentConfig.business, "the business JSON the calls read = the sheet");
    const c = await rows(sql`SELECT id, url, mode, enabled, secret, deleted_at, phone_number_id, voice_config FROM connectors WHERE user_id = ${TRY_ACCOUNT_ID}`);
    assert.equal(c.length, 1);
    assert.equal(c[0].id, TRY_CONNECTOR_ID);
    assert.equal(c[0].url, SAMPLE_AGENT_URL);
    assert.equal(c[0].mode, "lead", "Tamara's model leads; the sample is the client agent");
    assert.deepEqual(c[0].voice_config, seed.connector.voiceConfig);
    assert.deepEqual([(c[0].voice_config as Row).voiceId, (c[0].voice_config as Row).engine], [VOICE_TRY_VOICE, VOICE_TRY_ENGINE]);
    assert.equal(c[0].enabled, true);
    assert.ok(typeof c[0].secret === "string" && c[0].secret !== "", "a secret: a connector without one is never served");
  });

  await test("ensure is IDEMPOTENT: a second and third run write nothing (xmin unchanged); presence control: an UPDATE does change xmin", async () => {
    const before = await xmins();
    assert.equal(before.length, 3);
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.deepEqual(await xmins(), before);
    // The sensor sees a write.
    await db.execute(sql`UPDATE users SET display_name = display_name WHERE id = ${TRY_ACCOUNT_ID}`);
    assert.notDeepEqual(await xmins(), before);
  });

  const voxReq = (ip: string, body: unknown = { locale: "fr" }) =>
    new Request("https://aitamara.example.com/api/public/voice-try", {
      method: "POST",
      headers: {
        host: "aitamara.example.com",
        "content-type": "application/json",
        origin: VOX_ORIGIN,
        "x-tamara-site-host": "vox.aitamara.example.com",
        "x-tamara-site-proxy-secret": PROXY_SECRET,
        "x-tamara-client-ip": ip,
      },
      body: JSON.stringify(body),
    });
  /** One request. A free place by default (the other limits are what most tests are about); keepPlaces: the places as they are. */
  const post = async (ip: string, keepPlaces = false) => {
    if (!keepPlaces) await db.execute(sql`DELETE FROM app_settings WHERE key = 'rate_limit:voice_try_places'`);
    const res = await handleVoiceTry(voxReq(ip), tracked(voiceTryDeps()));
    const text = await res.text();
    await reportsSettled(0); // every fire-and-forget report this request made
    return { status: res.status, json: text ? (JSON.parse(text) as Row) : null };
  };
  const clearLedgers = async () => db.execute(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:voice_try_%'`);
  /** Moves every timestamp of a bucket back by `ms` (what the database sees `ms` later). */
  const ageBucket = async (bucket: string, ms: number) => {
    const r = await one(sql`SELECT value FROM app_settings WHERE key = ${`rate_limit:${bucket}`}`);
    if (!r) return;
    const v = JSON.parse(String(r.value)) as Record<string, number[]>;
    for (const k of Object.keys(v)) v[k] = v[k].map((t) => t - ms);
    await db.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(v)} WHERE key = ${`rate_limit:${bucket}`}`);
  };

  await test("DRIFT: an edited users row / connector / a second connector → reported, NOT overwritten; the route answers 503 + one voice_try_account_drift event; restored → 200", async () => {
    await clearLedgers();
    await db.execute(sql`UPDATE users SET email_verified = true WHERE id = ${TRY_ACCOUNT_ID}`);
    assert.deepEqual(await ensureTryAccount(), { ok: false, drift: ["users"] });
    assert.equal((await one(sql`SELECT email_verified FROM users WHERE id = ${TRY_ACCOUNT_ID}`)).email_verified, true, "never overwritten");
    const r = await post("198.51.100.20");
    assert.equal(r.status, 503);
    assert.deepEqual(r.json, { error: "unavailable" });
    const ev = await rows(sql`SELECT user_id, metadata FROM events WHERE event = 'voice_try_account_drift'`);
    assert.equal(ev.length, 1);
    assert.deepEqual([ev[0].user_id, ev[0].metadata], [null, { tables: ["users"] }]);
    await db.execute(sql`UPDATE users SET email_verified = false WHERE id = ${TRY_ACCOUNT_ID}`);

    await db.execute(sql`UPDATE connectors SET url = 'https://agent.example.com/other' WHERE id = ${TRY_CONNECTOR_ID}`);
    assert.deepEqual(await ensureTryAccount(), { ok: false, drift: ["connectors"] });
    assert.equal((await one(sql`SELECT url FROM connectors WHERE id = ${TRY_CONNECTOR_ID}`)).url, "https://agent.example.com/other");
    await db.execute(sql`UPDATE connectors SET url = ${SAMPLE_AGENT_URL} WHERE id = ${TRY_CONNECTOR_ID}`);

    const second = id(0x9b9);
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, secret) VALUES (${second}, ${TRY_ACCOUNT_ID}, 'Extra', 'https://agent.example.com/x', 'lead', 'x')`);
    assert.deepEqual(await ensureTryAccount(), { ok: false, drift: ["connectors"] });
    await db.execute(sql`DELETE FROM connectors WHERE id = ${second}`);

    assert.deepEqual(await ensureTryAccount(), { ok: true });
    await clearLedgers();
    assert.equal((await post("198.51.100.21")).status, 200, "presence: restored rows mint again");
  });

  await test("SERVED (the real session config, the minted marker): a LEAD client agent (the sample), OpenAI + the try's voice, the minted language, the opening line + the content rules in it, an empty greeting; presence control: without the marker the web session routes to no connector", async () => {
    const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
    const { VOICE_TEST_PARAM } = await import("../../lib/live-test/voice-test-profile");
    const { mintVoiceTryToken } = await import("../../lib/live-test/mint");
    const before = process.env.CLIENT_AGENT;
    process.env.CLIENT_AGENT = "all"; // the client agent switch, mock env for this case only
    try {
      const fx = { ...DRY_INBOUND_EFFECTS, urlCheck: { resolver: async () => [{ address: "93.184.216.34", family: 4 }] } };
      const RULE = {
        fr: "Ne collecte jamais de données personnelles : ne demande ni nom, ni numéro, ni e-mail.",
        en: "Never collect personal data: never ask for a name, a number or an e-mail.",
      } as const;
      for (const locale of ["fr", "en"] as const) {
        const t = await mintVoiceTryToken({ url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" }, { locale });
        const meta = JSON.parse(String(JSON.parse(Buffer.from(t.token.split(".")[1], "base64url").toString("utf8")).metadata)) as { userId: string; connectorId: string; profile: unknown };
        const marker = Buffer.from(JSON.stringify({ connectorId: meta.connectorId, profile: meta.profile }), "utf8").toString("base64url");
        const res = await buildInboundConfig(new URLSearchParams({ userId: meta.userId, [VOICE_TEST_PARAM]: marker }), fx as never);
        assert.equal(res.status, 200, locale);
        const p = (await res.json()) as Row & { clientAgent?: Row; instructions: string };
        assert.equal(p.clientAgent?.mode, "lead", `${locale}: the sample leads as the client agent`);
        assert.equal(p.clientAgent?.url, SAMPLE_AGENT_URL);
        assert.deepEqual([p.realtimeProvider, p.voice], [VOICE_TRY_ENGINE, VOICE_TRY_VOICE], `${locale}: OpenAI + the try's voice`);
        assert.equal(p.primaryLanguage, locale, `${locale}: the minted language`);
        assert.equal(p.greetingInstructions, "", `${locale}: nothing spoken literally`);
        assert.ok(p.instructions.includes(VOICE_TRY_OPENING[locale]), `${locale}: the opening line`);
        assert.ok(p.instructions.includes(RULE[locale]), `${locale}: no personal data`);
        assert.ok(p.instructions.includes("Comptoir Exemple"), `${locale}: the company sheet`);
      }
      // The per-plan greeting template SET by an admin (« Bonjour, cabinet X » for every plan):
      // the try is never served it; presence control: a customer on the same setup IS.
      // PROVOKED DB STATE (declared): app_settings greeting_fallback_template_by_plan set, then deleted.
      // Keyed by EVERY real plan key (lib/plans.ts PLANS: getGreetingFallbackTemplateByPlan keeps those
      // only), so whatever plan an account resolves to (an unknown stored plan, e.g. the seeded
      // « essential », falls back to PLANS[0]) is served the template.
      const TEMPLATE = "Bonjour, cabinet X";
      const { PLANS } = await import("../../lib/plans");
      await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('greeting_fallback_template_by_plan', ${JSON.stringify(Object.fromEntries(PLANS.map((p) => [p.key, TEMPLATE])))})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      try {
        const t = await mintVoiceTryToken({ url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" }, { locale: "fr" });
        const meta = JSON.parse(String(JSON.parse(Buffer.from(t.token.split(".")[1], "base64url").toString("utf8")).metadata)) as { userId: string; connectorId: string; profile: unknown };
        const marker = Buffer.from(JSON.stringify({ connectorId: meta.connectorId, profile: meta.profile }), "utf8").toString("base64url");
        const tp = (await (await buildInboundConfig(new URLSearchParams({ userId: meta.userId, [VOICE_TEST_PARAM]: marker }), fx as never)).json()) as Row & { instructions: string };
        assert.deepEqual([tp.greetingInstructions, tp.greetingFallbackTemplate], ["", ""], "the try: nothing the worker could speak before its own opening line");
        assert.ok(tp.instructions.includes(VOICE_TRY_OPENING.fr), "the first line stays the instructions' opening line");
        const customer = (await (await buildInboundConfig(new URLSearchParams({ userId: NORMAL_VOX }), fx as never)).json()) as Row;
        assert.equal(customer.greetingFallbackTemplate, TEMPLATE, "presence: the setup serves the template to a customer");
      } finally {
        await db.execute(sql`DELETE FROM app_settings WHERE key = 'greeting_fallback_template_by_plan'`);
      }
      // Presence control: the same account without the marker → no connector route, no client agent.
      const bare = (await (await buildInboundConfig(new URLSearchParams({ userId: TRY_ACCOUNT_ID }), fx as never)).json()) as Row;
      assert.equal(bare.clientAgent, undefined, "presence: the sensor sees a payload without the client agent");
    } finally {
      if (before === undefined) delete process.env.CLIENT_AGENT;
      else process.env.CLIENT_AGENT = before;
    }
  });

  await test("OLD rows (connector in « voice » mode, no voice, no sheet: the seed before the Realtime try) → drift try_rows_old_mode, NOTHING written (xmin unchanged), the route 503 + ONE voice_try_account_drift { tables: [try_rows_old_mode] }; presence control: restored → ok", async () => {
    await clearLedgers();
    // PROVOKED DB STATE (declared): the try rows put back in the OLD seed's shape.
    await db.execute(sql`UPDATE connectors SET mode = 'voice', voice_config = NULL WHERE id = ${TRY_CONNECTOR_ID}`);
    await db.execute(sql`UPDATE users SET company_sheet = NULL WHERE id = ${TRY_ACCOUNT_ID}`);
    const before = await xmins();
    assert.deepEqual(await ensureTryAccount(), { ok: false, drift: ["try_rows_old_mode"] });
    assert.deepEqual(await xmins(), before, "nothing written: no overwrite, no data step");
    const c = await one(sql`SELECT mode, voice_config FROM connectors WHERE id = ${TRY_CONNECTOR_ID}`);
    assert.deepEqual([c.mode, c.voice_config], ["voice", null], "never overwritten");
    // The route, with the real report (the once-a-day ledger cleared above; the in-process
    // throttle stepped past by the report's clock: the DRIFT case above already reported).
    await db.execute(sql`DELETE FROM events WHERE event = 'voice_try_account_drift'`);
    const deps = tracked({ ...voiceTryDeps(), report: (e: Parameters<typeof reportVoiceTryOnce>[0]) => reportVoiceTryOnce(e, Date.now() + 11 * 60_000) });
    const res = await handleVoiceTry(voxReq("198.51.100.22"), deps);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: "unavailable" });
    await reportsSettled(1); // the drift report, awaited (was a 50 ms sleep: the CI race)
    const ev = await rows(sql`SELECT user_id, level, message, metadata FROM events WHERE event = 'voice_try_account_drift'`);
    assert.equal(ev.length, 1);
    assert.deepEqual([ev[0].user_id, ev[0].level, ev[0].metadata], [null, "error", { tables: ["try_rows_old_mode"] }]);
    assert.match(String(ev[0].message), /OLD shape/);
    // Restored by a human (here: the seed's values written back) → ok, and the route mints again.
    const seed = voiceTrySeed();
    await db.execute(sql`UPDATE connectors SET mode = 'lead', voice_config = ${JSON.stringify(seed.connector.voiceConfig)}::jsonb WHERE id = ${TRY_CONNECTOR_ID}`);
    await db.execute(sql`UPDATE users SET company_sheet = ${JSON.stringify(seed.companySheet)}::jsonb WHERE id = ${TRY_ACCOUNT_ID}`);
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    await clearLedgers();
    assert.equal((await post("198.51.100.23")).status, 200, "presence: restored rows mint again");
  });

  await test("SEED UPGRADE (the salon → the coffee shop, 21/12): rows EXACTLY on the previous seed → upgraded in place (same ids), ONE voice_try_seed_upgraded event; already on today's seed → untouched (xmin); a previous row edited → drift, never overwritten; two concurrent first calls → ONE upgrade, ONE event", async () => {
    const { voiceTryPreviousSeed, sameJson } = await import("../../lib/voice-try/seed");
    const prev = voiceTryPreviousSeed();
    const seed = voiceTrySeed();
    // PROVOKED DB STATE (declared): the try rows put back on the previous (salon) seed, then edited.
    const putPrevious = async () => {
      await db.execute(sql`UPDATE users SET company_sheet = ${JSON.stringify(prev.companySheet)}::jsonb WHERE id = ${TRY_ACCOUNT_ID}`);
      await db.execute(sql`UPDATE agent_configs SET instructions = ${prev.instructions}, business = ${JSON.stringify(prev.business)}::jsonb WHERE id = ${TRY_AGENT_CONFIG_ID}`);
    };
    const state = async () => {
      const u = await one(sql`SELECT company_sheet FROM users WHERE id = ${TRY_ACCOUNT_ID}`);
      const c = await rows(sql`SELECT id, instructions, business FROM agent_configs WHERE user_id = ${TRY_ACCOUNT_ID}`);
      const k = await rows(sql`SELECT id FROM connectors WHERE user_id = ${TRY_ACCOUNT_ID}`);
      return { u, c, k };
    };
    const onSeed = (st: Awaited<ReturnType<typeof state>>, x: { companySheet: unknown; instructions: string; business: unknown }) =>
      sameJson(st.u.company_sheet, x.companySheet) && st.c.length === 1 && st.c[0].instructions === x.instructions && sameJson(st.c[0].business, x.business);
    const today = { companySheet: seed.companySheet, instructions: seed.agentConfig.instructions, business: seed.agentConfig.business };
    const events = async () => rows(sql`SELECT user_id, level, metadata FROM events WHERE event = 'voice_try_seed_upgraded'`);
    await db.execute(sql`DELETE FROM events WHERE event = 'voice_try_seed_upgraded'`);
    assert.ok(!sameJson(prev.companySheet, seed.companySheet) && prev.instructions !== seed.agentConfig.instructions, "the two seeds differ (else this test proves nothing)");

    // 1. On the previous seed → upgraded, same ids, one event.
    await putPrevious();
    assert.ok(onSeed(await state(), prev), "presence: the rows ARE on the previous seed before the call");
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    const after = await state();
    assert.ok(onSeed(after, today), "upgraded to today's seed");
    assert.deepEqual([after.c[0].id, after.k.map((r) => r.id)], [TRY_AGENT_CONFIG_ID, [TRY_CONNECTOR_ID]], "in place: the same fixed ids, no new row");
    let ev = await events();
    assert.equal(ev.length, 1, "ONE upgrade event");
    assert.deepEqual([ev[0].user_id, ev[0].level, ev[0].metadata], [null, "info", { tables: ["users", "agent_configs"] }], "admin event: table names only");
    await clearLedgers();
    assert.equal((await post("198.51.100.24")).status, 200, "the try mints right after the upgrade: no downtime");

    // 2. Already on today's seed → nothing written, no event.
    const before = await xmins();
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.deepEqual(await xmins(), before, "untouched (xmin unchanged)");
    assert.equal((await events()).length, 1, "no second event");

    // 3. A previous row edited (equal to NEITHER seed) → drift, never overwritten, no event.
    await putPrevious();
    await db.execute(sql`UPDATE agent_configs SET instructions = ${prev.instructions + "\n- edited by a human"} WHERE id = ${TRY_AGENT_CONFIG_ID}`);
    assert.deepEqual(await ensureTryAccount(), { ok: false, drift: ["users", "agent_configs"] });
    let st = await state();
    assert.ok(sameJson(st.u.company_sheet, prev.companySheet), "the users row is NOT upgraded alone (never half)");
    assert.equal(st.c[0].instructions, prev.instructions + "\n- edited by a human", "the edited row is never overwritten");
    assert.equal((await events()).length, 1, "no event for a drift");
    // …and the other way round: the users row edited, the config on the previous seed.
    await putPrevious();
    await db.execute(sql`UPDATE users SET company_sheet = ${JSON.stringify({ ...(prev.companySheet as object), notes: "edited by a human" })}::jsonb WHERE id = ${TRY_ACCOUNT_ID}`);
    assert.deepEqual(await ensureTryAccount(), { ok: false, drift: ["users", "agent_configs"] });
    st = await state();
    assert.equal(st.c[0].instructions, prev.instructions, "the config is NOT upgraded alone");

    // 4. Two concurrent first calls on the previous seed → both ok, ONE upgrade, ONE event.
    await putPrevious();
    await db.execute(sql`DELETE FROM events WHERE event = 'voice_try_seed_upgraded'`);
    const both = await Promise.all([ensureTryAccount(), ensureTryAccount()]);
    assert.deepEqual(both, [{ ok: true }, { ok: true }]);
    assert.ok(onSeed(await state(), today), "upgraded");
    ev = await events();
    assert.equal(ev.length, 1, "ONE event for two concurrent calls");
    assert.deepEqual(await ensureTryAccount(), { ok: true }, "restored: on today's seed");
  });

  // ── 2. The caps on the real limiter ─────────────────────────────────────
  const ACTIVE_MS = (60 + 15) * 1000;
  await test("per visitor on the real limiter: 2 tries, the 3rd 429 visitor (remaining 0); another visitor passes; after 24 h it passes again", async () => {
    await clearLedgers();
    const ip = "198.51.100.30";
    const a = await post(ip);
    assert.equal(a.status, 200);
    assert.equal(a.json!.remaining, 1);
    await ageBucket(VOICE_TRY_BUCKETS.active, ACTIVE_MS);
    const b = await post(ip);
    assert.equal(b.status, 200);
    assert.equal(b.json!.remaining, 0);
    await ageBucket(VOICE_TRY_BUCKETS.active, ACTIVE_MS);
    const c = await post(ip);
    assert.equal(c.status, 429);
    assert.deepEqual(c.json, { error: "try_rate_limited", scope: "visitor", remaining: 0 });
    assert.equal((await post("198.51.100.31")).status, 200, "presence: another visitor");
    await ageBucket(VOICE_TRY_BUCKETS.visitor, DAY);
    await ageBucket(VOICE_TRY_BUCKETS.active, ACTIVE_MS);
    assert.equal((await post(ip)).status, 200, "the window rolled");
    const raw = JSON.stringify(await rows(sql`SELECT value FROM app_settings WHERE key LIKE 'rate_limit:voice_try_%'`));
    assert.ok(!raw.includes(ip), "the raw IP is stored nowhere");
  });

  await test("1 active on the real limiter: an immediate second try → 429 active; once the 75 s have passed → 200", async () => {
    await clearLedgers();
    const ip = "198.51.100.40";
    assert.equal((await post(ip)).status, 200);
    const busy = await post(ip);
    assert.equal(busy.status, 429);
    assert.deepEqual(busy.json, { error: "try_rate_limited", scope: "active" });
    await ageBucket(VOICE_TRY_BUCKETS.active, ACTIVE_MS);
    assert.equal((await post(ip)).status, 200);
  });

  await test("global on the real limiter: VOICE_TRY_DAILY_CAP=3 → the 4th visitor 429 global; presence control: the default lets it through", async () => {
    await clearLedgers();
    process.env.VOICE_TRY_DAILY_CAP = "3";
    for (const ip of ["198.51.100.51", "198.51.100.52", "198.51.100.53"]) assert.equal((await post(ip)).status, 200, ip);
    const fourth = await post("198.51.100.54");
    assert.equal(fourth.status, 429);
    assert.deepEqual(fourth.json, { error: "try_rate_limited", scope: "global" });
    delete process.env.VOICE_TRY_DAILY_CAP;
    assert.equal((await post("198.51.100.55")).status, 200);
  });

  await test("places on the real limiter: 6 visitors at the same moment → exactly 2 pass, 4 read global and lose nothing; a place frees itself", async () => {
    await clearLedgers();
    const ips = [1, 2, 3, 4, 5, 6].map((n) => `203.0.113.${n}`);
    const all = await Promise.all(ips.map((ip) => post(ip, true)));
    assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 429, 429, 429, 429]);
    for (const r of all.filter((x) => x.status === 429)) assert.deepEqual(r.json, { error: "try_rate_limited", scope: "global" });
    for (const b of [VOICE_TRY_BUCKETS.visitor, VOICE_TRY_BUCKETS.active, VOICE_TRY_BUCKETS.global, VOICE_TRY_BUCKETS.places]) {
      const { value } = await one(sql`SELECT value FROM app_settings WHERE key = ${`rate_limit:${b}`}`);
      assert.equal(Object.values(JSON.parse(String(value)) as Record<string, number[]>).flat().length, 2, `${b}: the two accepted tries only`);
    }
    await ageBucket(VOICE_TRY_BUCKETS.places, VOICE_TRY_PLACE_SECONDS * 1000);
    const later = await post(ips[all.findIndex((r) => r.status === 429)], true);
    assert.deepEqual([later.status, later.json!.remaining], [200, 1], "its first try");
  });

  const { voiceTryKey, voiceTryVisitorKey } = await import("../../lib/voice-try/handler");
  const visitorCount = async (bucket: string, ip: string) => {
    const r = await one(sql`SELECT value FROM app_settings WHERE key = ${`rate_limit:${bucket}`}`);
    if (!r) return 0;
    const v = JSON.parse(String(r.value)) as Record<string, number[]>;
    return (v[visitorTryKey(ip)] ?? []).length;
  };
  const visitorTryKey = (ip: string) => voiceTryVisitorKey(voiceTryKey(process.env)!, ip);
  const globalCount = async () => {
    const r = await one(sql`SELECT value FROM app_settings WHERE key = 'rate_limit:voice_try_global'`);
    return r ? ((JSON.parse(String(r.value)) as Record<string, number[]>).all ?? []).length : 0;
  };

  await test("#678 on the real limiter: a global cap hit leaves the visitor's count unchanged (no active / visitor entry written)", async () => {
    await clearLedgers();
    process.env.VOICE_TRY_DAILY_CAP = "1";
    try {
      assert.equal((await post("198.51.100.70")).status, 200, "presence: a minted try is counted");
      assert.equal(await visitorCount(VOICE_TRY_BUCKETS.visitor, "198.51.100.70"), 1);
      const r = await post("198.51.100.71");
      assert.equal(r.status, 429);
      assert.equal(r.json!.scope, "global");
      assert.equal(await visitorCount(VOICE_TRY_BUCKETS.visitor, "198.51.100.71"), 0);
      assert.equal(await visitorCount(VOICE_TRY_BUCKETS.active, "198.51.100.71"), 0);
      assert.equal(await globalCount(), 1);
    } finally {
      delete process.env.VOICE_TRY_DAILY_CAP;
    }
  });

  await test("#678 on the real limiter: a failed mint spends NO try (every bucket refunded); presence: the next real try is the visitor's 1st", async () => {
    await clearLedgers();
    const ip = "198.51.100.72";
    const failing = { ...voiceTryDeps(), mint: async () => Promise.reject(new Error("sign failed")) };
    const res = await handleVoiceTry(voxReq(ip), failing);
    assert.equal(res.status, 503);
    assert.equal(await visitorCount(VOICE_TRY_BUCKETS.visitor, ip), 0);
    assert.equal(await visitorCount(VOICE_TRY_BUCKETS.active, ip), 0);
    assert.equal(await globalCount(), 0);
    const ok = await post(ip);
    assert.equal(ok.status, 200);
    assert.equal(ok.json!.remaining, 1);
    assert.equal(await globalCount(), 1);
  });

  await test("FAIL CLOSED on the real storage: the ledger table gone → 503, no token; back → 200", async () => {
    await clearLedgers();
    await db.execute(sql`ALTER TABLE app_settings RENAME TO app_settings_gone`);
    try {
      const r = await post("198.51.100.60", true);
      assert.equal(r.status, 503);
      assert.deepEqual(r.json, { error: "unavailable" });
    } finally {
      await db.execute(sql`ALTER TABLE app_settings_gone RENAME TO app_settings`);
    }
    assert.equal((await post("198.51.100.61")).status, 200);
  });

  // ── 3. Inert ───────────────────────────────────────────────────────────
  await test("sign-in reads: the credentials lookup, the session read and the e-mail lookups never find the try account (even made verified); presence: a customer is found", async () => {
    const { credentialsDeps } = await import("../../lib/auth/credentials-deps");
    const { sessionJwtDeps } = await import("../../lib/auth/session-jwt-deps");
    const { findUserBySiteEmail } = await import("../../lib/auth/account-lookup");
    const { issueSignupSessionToken, consumeSignupSessionToken } = await import("../../lib/auth/signup-session");
    // Make the try account look sign-in-able: only the predicate can then refuse it.
    await db.execute(sql`UPDATE users SET email_verified = true, password_hash = '$2a$04$mockmockmockmockmockmuQ1y0oZJ8cE4kqV0Xx1xYwz9nB2c3d4e' WHERE id = ${TRY_ACCOUNT_ID}`);
    try {
      assert.equal(await credentialsDeps.findUser(TRY_ACCOUNT_EMAIL, "vox"), undefined);
      assert.equal((await credentialsDeps.findUser("vox-vt@example.com", "vox"))?.id, NORMAL_VOX);
      assert.equal(await sessionJwtDeps.findPasswordHash(TRY_ACCOUNT_ID, "vox"), undefined);
      assert.equal(typeof (await sessionJwtDeps.findPasswordHash(NORMAL_VOX, "vox")), "string");
      assert.equal(await sessionJwtDeps.findByEmail(TRY_ACCOUNT_EMAIL, "vox"), undefined);
      assert.equal(await findUserBySiteEmail("vox", TRY_ACCOUNT_EMAIL), null);
      assert.equal((await findUserBySiteEmail("vox", "vox-vt@example.com"))?.id, NORMAL_VOX);
      assert.equal(await consumeSignupSessionToken(await issueSignupSessionToken(TRY_ACCOUNT_ID, "vox"), "vox"), null);
      assert.equal((await consumeSignupSessionToken(await issueSignupSessionToken(NORMAL_VOX, "vox"), "vox"))?.id, NORMAL_VOX);
    } finally {
      await db.execute(sql`UPDATE users SET email_verified = false, password_hash = '!voice-try:no-login' WHERE id = ${TRY_ACCOUNT_ID}`);
    }
    assert.deepEqual(await ensureTryAccount(), { ok: true }, "restored exactly");
  });

  await test("the session guard: a token claiming the try account → 401; presence: a customer passes", async () => {
    const { requireSession } = await import("../../lib/api/auth-guards");
    g.__campgateSession = { user: { id: TRY_ACCOUNT_ID } };
    const r = await requireSession(new Request("https://x.example.com/api/dashboard/me", { method: "GET" }));
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.response.status, 401);
    g.__campgateSession = { user: { id: NORMAL_VOX } };
    assert.equal((await requireSession(new Request("https://x.example.com/api/dashboard/me", { method: "GET" }))).ok, true);
    g.__campgateSession = null;
  });

  await test("checkout (POST /api/dashboard/hyp/create-payment): the try account → 401, nothing created; presence: a customer gets past the session (not 401)", async () => {
    const { POST } = await import("../../app/api/dashboard/hyp/create-payment/route");
    const call = async (who: string) => {
      g.__campgateSession = { user: { id: who } };
      const res = await POST(new NextRequest("https://x.example.com/api/dashboard/hyp/create-payment", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
      g.__campgateSession = null;
      return res.status;
    };
    assert.equal(await call(TRY_ACCOUNT_ID), 401);
    assert.notEqual(await call(NORMAL_VOX), 401);
    assert.equal((await rows(sql`SELECT 1 FROM payment_orders WHERE user_id = ${TRY_ACCOUNT_ID}`)).length, 0);
  });

  await test("trial-cleanup: the try account made trialing + ended is NOT paused (xmin unchanged); presence: an ended customer trial IS paused", async () => {
    const { trialCleanupDeps } = await import("../../lib/trial-cleanup-deps");
    trialCleanupDeps.sendWarning = async () => ({ ok: true, id: "mock" }) as never;
    trialCleanupDeps.sendPaused = async () => ({ ok: true, id: "mock" }) as never;
    trialCleanupDeps.releaseNumbers = async () => ({ releasedCount: 0, failedCount: 0, errors: [] }) as never;
    const { GET } = await import("../../app/api/cron/trial-cleanup/route");
    await db.execute(sql`UPDATE users SET subscription_status = 'trialing', trial_ends_at = ${iso(T - HOUR)}::timestamptz WHERE id = ${TRY_ACCOUNT_ID}`);
    const before = await one(sql`SELECT xmin::text AS x FROM users WHERE id = ${TRY_ACCOUNT_ID}`);
    try {
      const res = await GET(new NextRequest("http://localhost/api/cron/trial-cleanup", { headers: { "x-internal-secret": "mock-internal-secret" } }));
      assert.equal(res.status, 200);
      assert.equal((await one(sql`SELECT subscription_status FROM users WHERE id = ${NORMAL_TRIAL}`)).subscription_status, "trial_paused", "presence");
      assert.deepEqual(await one(sql`SELECT xmin::text AS x FROM users WHERE id = ${TRY_ACCOUNT_ID}`), before, "the try row untouched");
      assert.equal((await rows(sql`SELECT 1 FROM events WHERE user_id = ${TRY_ACCOUNT_ID} AND event LIKE 'trial_%'`)).length, 0);
    } finally {
      await db.execute(sql`UPDATE users SET subscription_status = 'active', trial_ends_at = NULL WHERE id = ${TRY_ACCOUNT_ID}`);
    }
  });

  await test("billing expiry (cron billing): the try account with an ended paid period is NOT expired; presence: a customer IS", async () => {
    const { GET } = await import("../../app/api/cron/billing/route");
    const LAPSED = id(0x9a4);
    await seedUser(LAPSED, { email: "lapsed-vt@example.com", site: "reception", status: "active", paidUntil: T - HOUR });
    await db.execute(sql`UPDATE users SET paid_until = ${iso(T - HOUR)}::timestamptz WHERE id = ${TRY_ACCOUNT_ID}`);
    try {
      const res = await GET(new NextRequest("http://localhost/api/cron/billing", { headers: { "x-internal-secret": "mock-internal-secret" } }));
      assert.equal(res.status, 200);
      assert.equal((await one(sql`SELECT subscription_status FROM users WHERE id = ${LAPSED}`)).subscription_status, "expired", "presence");
      assert.equal((await one(sql`SELECT subscription_status FROM users WHERE id = ${TRY_ACCOUNT_ID}`)).subscription_status, "active");
    } finally {
      await db.execute(sql`UPDATE users SET paid_until = NULL, subscription_status = 'active' WHERE id = ${TRY_ACCOUNT_ID}`);
    }
  });

  await test("usage warnings / renewal reminders / minutes admin alerts: the try account (given a paid period) is never listed; presence: the vox customer is", async () => {
    const { listWarnableAccounts } = await import("../../lib/usage-warnings-deps");
    const { renewalReminderDeps } = await import("../../lib/renewal-reminder-deps");
    const { listMinutesAccounts } = await import("../../lib/minutes-admin-alerts-deps");
    await db.execute(sql`UPDATE users SET paid_until = ${iso(T + 2 * DAY)}::timestamptz WHERE id = ${TRY_ACCOUNT_ID}`);
    try {
      const warn = (await listWarnableAccounts()).map((a) => a.id);
      assert.ok(warn.includes(NORMAL_VOX) && !warn.includes(TRY_ACCOUNT_ID), "usage warnings");
      const renew = (await renewalReminderDeps.listCandidates(new Date(T))).map((a) => a.id);
      assert.ok(renew.includes(NORMAL_VOX) && !renew.includes(TRY_ACCOUNT_ID), "renewal reminders");
      assert.equal(await renewalReminderDeps.reread(TRY_ACCOUNT_ID), null);
      assert.equal((await renewalReminderDeps.reread(NORMAL_VOX))?.id, NORMAL_VOX);
      const minutes = (await listMinutesAccounts()).map((a) => a.id);
      assert.ok(minutes.includes(NORMAL_VOX) && !minutes.includes(TRY_ACCOUNT_ID), "minutes admin alerts");
    } finally {
      await db.execute(sql`UPDATE users SET paid_until = NULL WHERE id = ${TRY_ACCOUNT_ID}`);
    }
  });

  await test("numbers: propose for the try account → 404 before anything; presence: a customer gets past the account (503 offer_unavailable, no key)", async () => {
    const { proposeNumber } = await import("../../lib/connectors/numbers");
    const t = await proposeNumber({ userId: TRY_ACCOUNT_ID, sessionIsAdmin: false, viaAsUserId: false }, "dry", { country: "IL", exclude: null, connectorId: TRY_CONNECTOR_ID });
    assert.equal(t.status, 404);
    const n = await proposeNumber({ userId: NORMAL_VOX, sessionIsAdmin: false, viaAsUserId: false }, "dry", { country: "IL", exclude: null, connectorId: NORMAL_CONN });
    assert.notEqual(n.status, 404, JSON.stringify(n));
  });

  await test("admin number assign: the try account reads as absent (404), nothing written; presence: a reception customer gets a number", async () => {
    const { POST } = await import("../../app/api/admin/numbers/route");
    g.__campgateSession = { user: { id: ADMIN } };
    const assign = async (userId: string, phoneNumber: string) =>
      (await POST(new NextRequest("https://x.example.com/api/admin/numbers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, phoneNumber }) }))).status;
    assert.equal(await assign(TRY_ACCOUNT_ID, "+15550001001"), 404);
    assert.ok([200, 201].includes(await assign(NORMAL_REC, "+15550001002")));
    g.__campgateSession = null;
    assert.equal((await rows(sql`SELECT 1 FROM phone_numbers WHERE user_id = ${TRY_ACCOUNT_ID}`)).length, 0);
  });

  await test("internal-tenants-status: the try account is not listed; presence: every customer is", async () => {
    const { GET } = await import("../../app/api/admin/internal-tenants-status/route");
    const res = await GET(new NextRequest("http://localhost/api/admin/internal-tenants-status", { headers: { "x-internal-secret": "mock-internal-secret" } }));
    const text = await res.text();
    assert.ok(!text.includes(TRY_ACCOUNT_ID) && !text.includes(TRY_ACCOUNT_EMAIL));
    for (const u of [NORMAL_VOX, NORMAL_TRIAL, NORMAL_REC]) assert.ok(text.includes(u), u);
  });

  await test("voice counts: the try account (NULL voice_config) is not counted; presence: the customers' NULL voices are", async () => {
    const { getVoiceCounts } = await import("../../lib/admin/voice-counts");
    const nullVoices = Number((await one(sql`SELECT count(*)::int AS n FROM agent_configs WHERE voice_config IS NULL AND user_id <> ${TRY_ACCOUNT_ID}`)).n);
    assert.ok(nullVoices >= 3, "presence: customers with no stored voice exist");
    assert.equal((await getVoiceCounts()).noStoredVoice, nullVoices);
  });

  // Calls for the digest / Finance cases: the try account's test session (600 s) and a customer's call (120 s), yesterday.
  const YESTERDAY = T - DAY + HOUR;
  await db.execute(sql`INSERT INTO calls (user_id, duration_seconds, is_test, created_at) VALUES (${TRY_ACCOUNT_ID}, 600, true, ${iso(YESTERDAY)}::timestamptz)`);
  await db.execute(sql`INSERT INTO calls (user_id, duration_seconds, created_at) VALUES (${NORMAL_VOX}, 120, ${iso(YESTERDAY)}::timestamptz)`);

  await test("daily digest figures: the try account's minutes are not counted; presence: the customer's are", async () => {
    const { digestCallFigures } = await import("../../lib/monitoring");
    const f = await digestCallFigures(new Date(T - 2 * DAY));
    assert.deepEqual(f, { n: 1, secs: 120 });
  });

  await test("owner digest: the try account (given an owner number) is not a digest tenant; presence: a customer with one is", async () => {
    const { runOwnerDigests } = await import("../../lib/owner-digest-run");
    await db.execute(sql`UPDATE agent_configs SET owner_whatsapp = '+15550002001' WHERE user_id IN (${TRY_ACCOUNT_ID}, ${NORMAL_REC})`);
    try {
      const r = await runOwnerDigests(new Date(T));
      assert.equal(r.tenants, 1);
    } finally {
      await db.execute(sql`UPDATE agent_configs SET owner_whatsapp = '' WHERE user_id IN (${TRY_ACCOUNT_ID}, ${NORMAL_REC})`);
    }
  });

  await test("admin Finance: the try account's minutes are ONLY on its labelled line, never in the global figures or the tenants; scoped to it, it reads as any account", async () => {
    const { computeFinanceStats } = await import("../../lib/finance/cost");
    const { DEFAULT_COST_RATES } = await import("../../lib/finance/rates");
    const range = { rates: DEFAULT_COST_RATES, from: new Date(T - 3 * DAY), to: new Date(T + DAY), granularity: "month" as const };
    const global = await computeFinanceStats({ ...range, userId: null });
    assert.equal(global.usage.inboundMinutes, 2, "presence: the customer's 120 s, not the try's 600 s");
    assert.ok(global.tenants.some((t) => t.userId === NORMAL_VOX));
    assert.ok(!global.tenants.some((t) => t.userId === TRY_ACCOUNT_ID));
    assert.deepEqual([global.voiceTry?.label, global.voiceTry?.minutes], ["Essai voix (site vox)", 10]);
    assert.ok((global.voiceTry?.cost.total ?? 0) > 0);
    const scoped = await computeFinanceStats({ ...range, userId: TRY_ACCOUNT_ID });
    assert.equal(scoped.usage.inboundMinutes, 10);
    assert.equal(scoped.voiceTry, undefined);
  });

  // ── 4. The cleanup at fixed instants ────────────────────────────────────
  await test("history purge at a FIXED instant: a try test row / event aged VOICE_TRY_HISTORY_DAYS + 1 h gone, − 1 h kept; a CUSTOMER's row aged VOICE_TRY_HISTORY_DAYS + 1 day kept (present before and after)", async () => {
    const { VOICE_TRY_HISTORY_DAYS } = await import("../../lib/voice-try/policy");
    const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);
    const OLD = NOW - (VOICE_TRY_HISTORY_DAYS * DAY + HOUR);
    const RECENT = NOW - (VOICE_TRY_HISTORY_DAYS * DAY - HOUR);
    const CUSTOMER_OLD = NOW - (VOICE_TRY_HISTORY_DAYS + 1) * DAY;
    await db.execute(sql`DELETE FROM calls`);
    const ins = (uid: string, at: number, tag: number) =>
      db.execute(sql`INSERT INTO calls (user_id, duration_seconds, is_test, created_at) VALUES (${uid}, ${tag}, true, ${iso(at)}::timestamptz)`);
    // duration_seconds is only a tag (1 = old, 2 = recent, 3 = the customer's)
    await ins(TRY_ACCOUNT_ID, OLD, 1);
    await ins(TRY_ACCOUNT_ID, RECENT, 2);
    await ins(NORMAL_VOX, CUSTOMER_OLD, 3);
    await db.execute(sql`INSERT INTO events (user_id, source, event, message, created_at) VALUES
      (${TRY_ACCOUNT_ID}, 'agent', 'call_metrics', 'old', ${iso(OLD)}::timestamptz),
      (${TRY_ACCOUNT_ID}, 'agent', 'call_metrics', 'recent', ${iso(RECENT)}::timestamptz),
      (${NORMAL_VOX}, 'agent', 'call_metrics', 'customer-old', ${iso(CUSTOMER_OLD)}::timestamptz)`);
    assert.equal((await rows(sql`SELECT 1 FROM calls WHERE user_id = ${NORMAL_VOX} AND duration_seconds = 3`)).length, 1, "presence before");
    const r = await purgeTryHistory(new Date(NOW));
    assert.deepEqual(r, { calls: 1, events: 1 });
    const left = await rows(sql`SELECT user_id, duration_seconds FROM calls ORDER BY duration_seconds`);
    assert.deepEqual(left.map((x) => [x.user_id, x.duration_seconds]), [[TRY_ACCOUNT_ID, 2], [NORMAL_VOX, 3]]);
    const ev = await rows(sql`SELECT message FROM events WHERE event = 'call_metrics' ORDER BY message`);
    assert.deepEqual(ev.map((e) => e.message), ["customer-old", "recent"]);
  });

  await test("the second step on the REAL storage: 20 requests at once → one agent; the REAL config route then serves that room, twice, and no other; every other call gets the resolver's own answer; the record is dropped an hour later", async () => {
    await clearLedgers();
    const { voiceTryStartDeps } = await import("../../lib/voice-try/deps");
    const { handleVoiceTryStart } = await import("../../lib/voice-try/start");
    const { callIdOfRoom } = await import("../../lib/call-id");
    const { handleInboundConfig, buildInboundConfig, LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
    const minted = await post("198.51.100.90");
    assert.equal(minted.status, 200);
    const permit = String(minted.json!.start);
    const callId = callIdOfRoom(String(minted.json!.roomName));
    const sent: string[] = [];
    const deps = { ...voiceTryStartDeps(), send: async (room: string) => void sent.push(room) };
    const start = () => handleVoiceTryStart(voxReq("198.51.100.90", { start: permit }), deps);
    const config = (query: string, id: string | null) =>
      handleInboundConfig(new NextRequest(`https://aitamara.example.com/api/agent/config?${query}`, { headers: { "x-internal-secret": "mock-internal-secret", ...(id ? { "x-call-id": id } : {}) } }));
    const refusedAs = async (res: Response) => [res.status, await res.json()];
    const TRY = `userId=${TRY_ACCOUNT_ID}`;
    assert.deepEqual(await refusedAs(await config(TRY, callId)), [404, { error: "unknown_number" }], "not started yet");
    const answers = await Promise.all(Array.from({ length: 20 }, start));
    assert.ok(answers.every((r) => r.status === 204));
    assert.deepEqual(sent, [minted.json!.roomName]);
    for (let i = 0; i < 2; i++) assert.equal((await config(TRY, callId)).status, 200);
    assert.deepEqual(await refusedAs(await config(TRY, "0123456789abcdef")), [404, { error: "unknown_number" }]);
    assert.deepEqual(await refusedAs(await config("", callId)), [404, { error: "unknown_number" }]);
    // Every other call: the route's answer = the resolver's, byte for byte, with the started room's id or another.
    for (const q of [`userId=${NORMAL_VOX}`, `userId=${NORMAL_REC}`, `userId=${NORMAL_TRIAL}`, "phone=%2B15550199", "userId=00000000-0000-4000-8000-00000000ffff"]) {
      const want = await buildInboundConfig(new URLSearchParams(q), LIVE_INBOUND_EFFECTS);
      const wantText = await want.text();
      for (const callHeader of [callId, "0123456789abcdef", null]) {
        const got = await config(q, callHeader);
        assert.deepEqual([got.status, await got.text()], [want.status, wantText], q);
      }
    }
    const bare = await buildInboundConfig(new URLSearchParams(""), LIVE_INBOUND_EFFECTS);
    assert.deepEqual(await refusedAs(await config("", "0123456789abcdef")), await refusedAs(bare), "no account, no number, another room");
    const { value } = await one(sql`SELECT value FROM app_settings WHERE key = 'rate_limit:voice_try_started'`);
    assert.deepEqual(Object.keys(JSON.parse(String(value))), [callId]);
    await pruneTryLedgers(new Date(Date.now() + 59 * 60_000));
    assert.equal((await config(TRY, callId)).status, 200, "kept within the hour");
    await pruneTryLedgers(new Date(Date.now() + HOUR + 1000));
    assert.equal((await one(sql`SELECT value FROM app_settings WHERE key = 'rate_limit:voice_try_started'`)).value, "{}");
    await clearLedgers();
  });

  await test("ledger prune at a FIXED instant: before it the 47-h and 49-h entries exist; after the run they are gone, the 1-h one kept; public_agent_test_ip untouched", async () => {
    const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);
    const planted = { old49: [NOW - 49 * HOUR], old47: [NOW - 47 * HOUR], fresh: [NOW - HOUR] };
    const other = { someone: [NOW - 49 * HOUR] };
    await clearLedgers();
    await db.execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES
      ('rate_limit:voice_try_ip', ${JSON.stringify(planted)}, now()),
      ('rate_limit:voice_try_global', ${JSON.stringify({ all: [NOW - 49 * HOUR, NOW - HOUR] })}, now()),
      ('rate_limit:voice_try_active', ${JSON.stringify({ old49: [NOW - 49 * HOUR] })}, now()),
      ('rate_limit:voice_try_places', ${JSON.stringify({ all: [NOW - HOUR] })}, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    await db.execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES ('rate_limit:public_agent_test_ip', ${JSON.stringify(other)}, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    const ledger = async (k: string) => JSON.parse(String((await one(sql`SELECT value FROM app_settings WHERE key = ${k}`)).value));
    assert.deepEqual(Object.keys(await ledger("rate_limit:voice_try_ip")).sort(), ["fresh", "old47", "old49"], "present before the purge");
    const dropped = await pruneTryLedgers(new Date(NOW));
    assert.equal(dropped, 5);
    assert.deepEqual(await ledger("rate_limit:voice_try_ip"), { fresh: [NOW - HOUR] });
    assert.deepEqual(await ledger("rate_limit:voice_try_global"), { all: [NOW - HOUR] });
    assert.deepEqual(await ledger("rate_limit:voice_try_active"), {});
    assert.deepEqual(await ledger("rate_limit:voice_try_places"), {});
    assert.deepEqual(await ledger("rate_limit:public_agent_test_ip"), other, "another bucket untouched");
  });

  await test("a failing cleanup step raises ONE voice_try_purge_failed (step + error class, no data) and never throws; presence control: a passing run raises none", async () => {
    await db.execute(sql`DELETE FROM events WHERE event = 'voice_try_purge_failed'`);
    const ok = await runVoiceTryCleanup(new Date(T));
    assert.equal(ok.failed, 0);
    assert.equal((await rows(sql`SELECT 1 FROM events WHERE event = 'voice_try_purge_failed'`)).length, 0);
    const out = await runVoiceTryCleanup(new Date(T), { ...VOICE_TRY_CLEANUP_DEPS, ledgers: async () => Promise.reject(new RangeError("planted")) });
    assert.equal(out.failed, 1);
    const ev = await rows(sql`SELECT user_id, metadata FROM events WHERE event = 'voice_try_purge_failed'`);
    assert.equal(ev.length, 1);
    assert.deepEqual([ev[0].user_id, ev[0].metadata], [null, { step: "ledgers", errorClass: "RangeError" }]);
  });

  assert.deepEqual(networkAttempts, [], "no network attempt during the run");
  console.log(`voice-try-db: ${passed} ok`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
