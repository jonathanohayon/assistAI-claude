// The call-center demo's voice try (lib/cc-voice-try) against a THROWAWAY
// Postgres, through the real limiter and the real routes. The voice server is
// a fake (the network is blocked); tokens are signed with dummy keys.
// Provoked DB states (declared): app_settings renamed then renamed back (a
// storage failure), ledgers with planted timestamps, events aged.
// Mock data only. Run with:  bash scripts/cc-voice-try-db.sh
import assert from "node:assert/strict";

const url = process.env.CC_VOICE_TRY_DB_TEST_URL;
if (!url) {
  console.log("skip: cc-voice-try DB suite (no CC_VOICE_TRY_DB_TEST_URL — see scripts/cc-voice-try-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
// NETWORK BLOCKED before any driver is imported; any attempt fails the run.
const network: string[] = [];
/** The fake voice server (mock.invalid): set by a test, else blocked too. */
let voiceServer: ((method: string, body: Record<string, unknown>) => Response) | null = null;
/** The alert e-mails, caught here (nothing is sent), while a test sets it. */
let mails: string[] | null = null;
globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
  const u = String(input);
  if (voiceServer && u.startsWith("https://mock.invalid/twirp/")) return voiceServer(u.split("/").at(-1)!, JSON.parse(init!.body!) as Record<string, unknown>);
  if (mails && u.startsWith("https://api.resend.com/")) return mails.push(String(init?.body)), Response.json({ id: "mock" });
  network.push(u);
  throw new Error("network disabled in cc-voice-try-db");
}) as typeof fetch;

const SECRET = "mock-cc-voice-try-secret-0123456789";
Object.assign(process.env, {
  DATABASE_URL: url,
  CC_VOICE_TRY: "on",
  CC_VOICE_TRY_SECRET: SECRET,
  AUTH_SECRET: "mock-auth-secret",
  INTERNAL_SECRET: "mock-internal-secret",
  LIVEKIT_URL: "wss://mock.invalid",
  LIVEKIT_API_KEY: "mock_key",
  LIVEKIT_API_SECRET: "mock_secret_0123456789abcdef0123456789",
});
const ACCOUNT = "00000000-0000-4000-8000-0000000cc001";
const AGENT = "00000000-0000-4000-8000-0000000cc002";
const DAY = 24 * 3600_000;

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
  const { callIdOfRoom } = await import("../../lib/call-id");
  const { ccTryTokenDeps, ccTryStartDeps, reportCcTryOnce, takeOverRunningRoom } = await import("../../lib/cc-voice-try/deps");
  const { ccTryKeys } = await import("../../lib/cc-voice-try/gate");
  const { handleCcVoiceTry } = await import("../../lib/cc-voice-try/handler");
  const { readPermit } = await import("../../lib/cc-voice-try/permit");
  const { CC_TRY_LIMITS } = await import("../../lib/cc-voice-try/policy");
  const { ccTryCleanupSafely } = await import("../../lib/cc-voice-try/purge");
  const { handleCcVoiceTryStart } = await import("../../lib/cc-voice-try/start");
  const { ccTryRunning, ccTryStartedRooms } = await import("../../lib/cc-voice-try/started");
  const { computeFinanceStats } = await import("../../lib/finance/cost");
  const { DEFAULT_COST_RATES } = await import("../../lib/finance/rates");
  const agentConfig = await import("../../app/api/agent/config/route");
  const outboundConfig = await import("../../app/api/agent/outbound-test-config/route");
  const sessionConfig = await import("../../app/api/agent/session-config/route");
  const eventsRoute = await import("../../app/api/events/route");
  const usageRoute = await import("../../app/api/agent/usage/route");
  const callsEnd = await import("../../app/api/calls/end/route");
  const tokenRoute = await import("../../app/api/public/cc-voice-try/route");
  const startRoute = await import("../../app/api/public/cc-voice-try/start/route");

  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => Array.from((await db.execute(q)) as unknown as Row[]);
  const ledger = async (bucket: string) => {
    const [r] = await rows(sql`SELECT value FROM app_settings WHERE key = ${`rate_limit:${bucket}`}`);
    return JSON.parse(String(r?.value ?? "{}")) as Record<string, number[]>;
  };
  const clearCounts = () => db.execute(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:cc_try%'`);
  const events = () => rows(sql`SELECT event, message, level, user_id, metadata FROM events ORDER BY created_at, id`);
  const clearEvents = () => db.execute(sql`DELETE FROM events`);
  const withStorageDown = async <T,>(run: () => Promise<T>): Promise<T> => {
    await db.execute(sql`ALTER TABLE app_settings RENAME TO app_settings_away`);
    try {
      return await run();
    } finally {
      await db.execute(sql`ALTER TABLE app_settings_away RENAME TO app_settings`);
    }
  };

  const publicReq = (ip: string, body: unknown) =>
    new Request("https://core.example.com/api/public/cc-voice-try", { method: "POST", headers: { "x-cc-voice-try-secret": SECRET, "x-cc-visitor-ip": ip }, body: JSON.stringify(body) });
  const quiet = { report: async () => undefined };
  const token = async (ip: string) => {
    const res = await handleCcVoiceTry(publicReq(ip, { locale: "fr", voiceId: "liat" }), { ...ccTryTokenDeps(), ...quiet });
    return { status: res.status, body: (await res.json()) as Row };
  };
  const roomOf = (permit: unknown) => readPermit(ccTryKeys(process.env)!.start, String(permit), Date.now())!.room;
  const sent: string[] = [];
  const start = async (permit: unknown, send: () => Promise<unknown> = async () => undefined) => {
    const deps = { ...ccTryStartDeps(), ...quiet, joined: async () => true, closeLater: () => undefined, send: async (room: string) => (sent.push(room), send()) };
    return (await handleCcVoiceTryStart(publicReq("198.51.100.7", { start: permit }), deps)).status;
  };
  const internal = (path: string, callId: string | null) =>
    new NextRequest(`https://core.example.com${path}`, { headers: { "x-internal-secret": "mock-internal-secret", ...(callId ? { "x-call-id": callId } : {}) } });
  const post = (path: string, body: unknown, callId?: string) =>
    new NextRequest(`https://core.example.com${path}`, { method: "POST", headers: { "x-internal-secret": "mock-internal-secret", ...(callId ? { "x-call-id": callId } : {}) }, body: JSON.stringify(body) });
  const answer = async (res: Response) => [res.status, await res.json()] as [number, Row];
  const REFUSED = [404, { error: "unknown_number" }];

  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_status, site, email_verified) VALUES (${ACCOUNT}, 'cc-try@example.com', 'mock', 'user', 'active', 'leads', true)`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions) VALUES (${ACCOUNT}, 'mock', 'mock')`);

  let room = "";
  await test("20 tokens asked at once → one; its counts are kept, the refused ones' are not", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => token(`203.0.113.${i}`)));
    const good = all.filter((r) => r.status === 200);
    assert.equal(good.length, 1);
    assert.ok(all.every((r) => r.status === 200 || (r.body.scope === "busy" && r.status === 429)));
    for (const c of ["active", "busy", "visitor", "global"] as const) assert.equal(Object.values(await ledger(CC_TRY_LIMITS[c].bucket)).flat().length, 1, c);
    room = roomOf(good[0].body.start);

    // 20 starts of that room at once.
    const starts = await Promise.all(Array.from({ length: 20 }, () => start(good[0].body.start)));
    assert.deepEqual([sent, new Set(starts)], [[room], new Set([204])]);
    assert.equal(await start(good[0].body.start), 204);
    assert.equal(sent.length, 1);
    assert.deepEqual((await ccTryStartedRooms()).map((r) => r.room), [room]);
  });
  const CALL = callIdOfRoom(room);
  await test("the running slot is that room's: no token while it is held, by the database's clock", async () => {
    const slot = await ccTryRunning();
    assert.equal(slot?.room, room);
    assert.ok(slot!.ageMs >= 0 && slot!.ageMs < 60_000);
    await db.execute(sql`DELETE FROM app_settings WHERE key IN ('rate_limit:cc_try_active', 'rate_limit:cc_try_busy')`);
    const before = (await ledger("cc_try_global")).all.length;
    const r = await token("198.51.100.30");
    assert.deepEqual([r.status, r.body.scope], [429, "busy"]);
    assert.equal((await ledger("cc_try_global")).all.length, before);
  });
  const clearButStarted = () => db.execute(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:cc_try%' AND key <> 'rate_limit:cc_try_started'`);
  await test("two starts of two rooms at the same instant, 10 times → one agent; the other's try is given back", async () => {
    for (let i = 0; i < 10; i++) {
      const permits: unknown[] = [];
      for (const n of [1, 2]) {
        await clearButStarted();
        permits.push((await token(`198.51.100.${40 + n}`)).body.start);
      }
      const before = sent.length;
      const answers = await Promise.all(permits.map((p) => start(p)));
      assert.deepEqual([...answers].sort(), [204, 503]);
      assert.equal(sent.length, before + 1);
      assert.deepEqual(Object.keys(await ledger("cc_try_running")), [sent.at(-1)]);
      assert.equal((await ledger("cc_try_global")).all?.length ?? 0, answers[1] === 503 ? 0 : 1, "the second room's try is the one recorded here");
    }
    await clearButStarted();
  });

  await test("a send refused by the server: the four counts are given back; a timeout keeps them; a repeat is 503", async () => {
    for (const [error, kept] of [[{ status: 403 }, 0], [{ name: "TimeoutError" }, 1]] as const) {
      await clearButStarted();
      const t = await token("198.51.100.7");
      assert.equal(t.status, 200);
      const before = sent.length;
      assert.equal(await start(t.body.start, async () => Promise.reject(Object.assign(new Error("mock"), error))), 503);
      assert.equal(await start(t.body.start), 503);
      assert.equal(sent.length, before + 1);
      for (const c of ["active", "busy", "visitor", "global"] as const) assert.equal(Object.values(await ledger(CC_TRY_LIMITS[c].bucket)).flat().length, kept, c);
      assert.equal(Object.values(await ledger("cc_try_running")).flat().length, kept, "the running slot");
    }
  });

  await test("the storage down → 503 on both steps, no agent", async () => {
    await clearButStarted();
    const t = await token("198.51.100.7");
    const before = sent.length;
    await withStorageDown(async () => {
      assert.deepEqual(await token("198.51.100.8"), { status: 503, body: { error: "unavailable" } });
      assert.equal(await start(t.body.start), 503);
    });
    assert.equal(sent.length, before);
  });

  await test("the real route: a token when on, the empty 404 when off", async () => {
    await clearButStarted();
    const call = () => tokenRoute.POST(publicReq("198.51.100.9", { locale: "en", voiceId: "noam" }));
    assert.equal((await call()).status, 200);
    process.env.CC_VOICE_TRY = "off";
    const off = await call();
    process.env.CC_VOICE_TRY = "on";
    assert.deepEqual([off.status, await off.text()], [404, ""]);
    const second = await startRoute.POST(publicReq("198.51.100.9", { start: "mock" }));
    assert.deepEqual([second.status, await second.json()], [410, { error: "expired" }], "the second step's route");
  });

  await test("the voice server's requests: the visitor counted, not the agent nor one who left; one named agent; an overdue room deleted at server start", async () => {
    const seen: [string, Row][] = [];
    let participants: Row[] = [];
    let status = 200;
    voiceServer = (method, body) => (seen.push([method, body]), Response.json(method === "ListParticipants" ? { participants } : {}, { status }));
    const deps = ccTryStartDeps();
    assert.equal(await deps.joined(room), false, "nobody");
    participants = [{ identity: "agent-mock", state: "ACTIVE" }, { identity: "cctry-AbCdEfGh_-12", state: "DISCONNECTED" }];
    assert.equal(await deps.joined(room), false);
    participants.push({ identity: "cctry-AbCdEfGh_-12", state: "ACTIVE" });
    assert.equal(await deps.joined(room), true);
    status = 404;
    assert.equal(await deps.joined(room), false, "no such room");
    status = 500;
    await assert.rejects(deps.joined(room));
    status = 200;
    seen.length = 0;
    await deps.send(room);
    assert.deepEqual(seen, [["CreateDispatch", { room, agentName: "appointment-agent" }]]);
    seen.length = 0;
    // The running room's end, on the real timers: caught here, run by hand.
    const timers: { ms: number; run: () => void }[] = [];
    const realTimeout = globalThis.setTimeout;
    const pause = () => new Promise((r) => realTimeout(r, 300));
    globalThis.setTimeout = ((run: () => void, ms = 0, ...rest: unknown[]) => {
      if (![0, 5000, 8000, 30_000, 75_000].includes(Math.round(ms / 1000) * 1000) || (ms > 0 && ms < 4000)) return realTimeout(run, ms, ...rest);
      timers.push({ ms, run });
      return { unref: () => undefined };
    }) as unknown as typeof setTimeout;
    const fireNext = async (ms: number) => {
      const k = timers.findIndex((t) => t.ms === ms);
      assert.ok(k >= 0, `a timer of ${ms} ms (${timers.map((t) => t.ms)})`);
      timers.splice(k, 1)[0].run();
      await pause();
    };
    const hold = (ageMs: number) => db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('rate_limit:cc_try_running', ${JSON.stringify({ [room]: [Date.now() - ageMs] })}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    try {
      await hold(0);
      deps.closeLater({ room, at: (await ccTryRunning())!.at });
      assert.deepEqual([timers.map((t) => t.ms), seen], [[75_000], []]);
      await fireNext(75_000);
      assert.deepEqual(seen, [["DeleteRoom", { room }]]);
      assert.ok(await ccTryRunning(), "held until the agent has closed");
      await fireNext(8000);
      assert.equal(await ccTryRunning(), null);
      // At server start, the switch off and the storage down at first.
      await hold(600_000);
      seen.length = 0;
      process.env.CC_VOICE_TRY = "off";
      await withStorageDown(() => takeOverRunningRoom());
      await fireNext(30_000);
      process.env.CC_VOICE_TRY = "on";
      await fireNext(0);
      assert.deepEqual(seen, [["DeleteRoom", { room }]]);
      await fireNext(8000);
      assert.equal(await ccTryRunning(), null);
      // An overdue slot whose room could not be deleted: a token request tries again.
      await clearButStarted();
      await hold(600_000);
      seen.length = 0;
      assert.equal((await token("198.51.100.50")).status, 429);
      await pause();
      assert.deepEqual(seen, [["DeleteRoom", { room }]]);
      await fireNext(8000);
      assert.equal((await token("198.51.100.50")).status, 200);
    } finally {
      globalThis.setTimeout = realTimeout;
      process.env.CC_VOICE_TRY = "on";
    }
    // Every request to the voice server is cut at 5 s.
    const cut: number[] = [];
    const realCut = AbortSignal.timeout;
    AbortSignal.timeout = (ms: number) => (cut.push(ms), realCut.call(AbortSignal, ms));
    await deps.joined(room);
    await deps.send(room);
    AbortSignal.timeout = realCut;
    assert.deepEqual(cut, [5000, 5000]);
    voiceServer = null;
  });

  /** The running slot, held by this room since `ageMs`. */
  const holdSlot = (r: string, ageMs: number) =>
    db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('rate_limit:cc_try_running', ${JSON.stringify({ [r]: [Date.now() - ageMs] })}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);

  // ── The call config ────────────────────────────────────────────────────
  const outbound = (agentId: string, callId: string | null = CALL) => outboundConfig.GET(internal(`/api/agent/outbound-test-config?agentId=${encodeURIComponent(agentId)}`, callId));
  await test("the config beside a normal outbound test's: same fields and values, but for the listed ones", async () => {
    const { outboundVoiceFromWire } = await import("../../lib/voice/voice-slugs");
    await db.execute(sql`INSERT INTO outbound_agents (id, user_id, name, agent_name, voice, language, instructions, greeting, knowledge) VALUES (${AGENT}, ${ACCOUNT}, 'Mock', 'Mock', ${outboundVoiceFromWire("liat")}, 'fr', 'mock instructions', 'mock greeting', 'mock knowledge')`);
    await holdSlot(room, 0);
    const [ns, normal] = await answer(await outbound(AGENT));
    const [cs, ours] = await answer(await outbound("cc-try:fr:liat"));
    assert.deepEqual([ns, cs], [200, 200]);
    const differ = [...new Set([...Object.keys(normal), ...Object.keys(ours)])].filter((k) => k !== "updatedAt" && JSON.stringify(normal[k]) !== JSON.stringify(ours[k])).sort();
    assert.deepEqual(differ, ["agentName", "features", "greetingInstructions", "instructions", "timeZone", "voiceConfig", "voiceProfile"]);
    assert.ok(!("voiceProfile" in normal), "a normal test has the default length");
    const v = (c: Row) => c.voiceConfig as Row & { advanced: Row };
    assert.deepEqual(v(ours), { ...v(normal), advanced: { ...v(normal).advanced, maxDurationMin: 1 } });
    assert.deepEqual(ours.features, { calendar: false, crm: false, whatsapp_confirm: false, whatsapp_recap: false });
    // The language rule is the normal one, word for word.
    const rule = String(ours.instructions).split("\n\n").slice(1).join("\n\n");
    assert.ok(rule.length > 50 && String(normal.instructions).endsWith(rule));
  });
  await test("the real config routes: served for the started room only; the single route too; refused when off or the storage is down", async () => {
    await holdSlot(room, 0);
    assert.equal((await answer(await sessionConfig.GET(internal("/api/agent/session-config?origin=outbound_test&agentId=cc-try:fr:liat", CALL))))[0], 200);
    // An agent that joins late, or after its room's end, or while another room runs: as a room never started.
    const at = async (r: string, ageMs: number) => (await holdSlot(r, ageMs), answer(await outbound("cc-try:fr:liat")));
    assert.equal((await at(room, 8000))[0], 200);
    for (const ageMs of [10_500, 74_000, 80_000, 30 * 60_000, 36 * 60_000]) assert.deepEqual(await at(room, ageMs), REFUSED, String(ageMs));
    assert.deepEqual(await at("cctry-another_room", 0), REFUSED);
    await db.execute(sql`DELETE FROM app_settings WHERE key = 'rate_limit:cc_try_running'`);
    assert.deepEqual(await answer(await outbound("cc-try:fr:liat")), REFUSED, "released");
    assert.deepEqual(await answer(await sessionConfig.GET(internal("/api/agent/session-config?origin=outbound_test&agentId=cc-try:fr:liat", CALL))), REFUSED);
    await holdSlot(room, 0);
    assert.equal((await answer(await outbound("cc-try:fr:liat")))[0], 200);
    assert.deepEqual(await answer(await outbound("cc-try:fr:liat", "0123456789abcdef")), REFUSED);
    assert.deepEqual(await answer(await outbound("cc-try:fr:marin")), REFUSED);
    process.env.CC_VOICE_TRY = "";
    assert.deepEqual(await answer(await outbound("cc-try:fr:liat")), REFUSED);
    process.env.CC_VOICE_TRY = "on";
    assert.deepEqual(await withStorageDown(async () => answer(await outbound("cc-try:fr:liat"))), REFUSED);
  });
  await test("the inbound config without an account or a number: the started room → 404 unknown_number, no event; any other id, or none → the usual answer", async () => {
    const inbound = async (callId: string | null) => {
      await clearEvents();
      const a = await answer(await agentConfig.GET(internal("/api/agent/config", callId)));
      return { a, events: (await events()).length };
    };
    const usual = await inbound(null);
    assert.notDeepEqual(usual.a, REFUSED);
    assert.deepEqual(await inbound(CALL), { a: REFUSED, events: 0 });
    assert.deepEqual((await inbound("0123456789abcdef")).a, usual.a);
    assert.deepEqual((await withStorageDown(() => inbound(CALL))).a, usual.a);
  });

  /** Every table holding this text, anywhere in a row. */
  const tablesWith = async (text: string) => {
    const found: string[] = [];
    for (const { t } of await rows(sql`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)) {
      if ((await rows(sql`SELECT 1 FROM ${sql.identifier(String(t))} x WHERE x::text LIKE ${`%${text}%`} LIMIT 1`)).length) found.push(String(t));
    }
    return found;
  };
  // ── Events, usage, finance ─────────────────────────────────────────────
  const origin = { kind: "outbound_test", agentId: "cc-try:fr:liat", userId: "" };
  const WORDS = "zanzibar-mock-words";
  await test("the worker's events of the try: one admin-only name, ids and numbers only, whatever is posted", async () => {
    await clearEvents();
    for (const event of ["call_ended", "book_success", "tool_outcome", "password_changed", "never_seen_name"]) {
      const res = await eventsRoute.POST(post("/api/events", { source: "agent", event, message: WORDS, level: "info", metadata: { callId: CALL, origin, text: WORDS, toNumber: "+15550100" } }));
      assert.equal(res.status, 200, event);
    }
    const stored = await events();
    assert.deepEqual(stored.map((e) => [e.event, e.user_id, e.message]), Array(5).fill(["cc_voice_try_event", null, "Demo voice try: session event"]));
    assert.deepEqual(stored.map((e) => e.metadata), ["call_ended", "book_success", "tool_outcome", "password_changed", "never_seen_name"].map((originalEvent) => ({ originalEvent, callId: CALL })));
    // A session that could not tell its origin: ours by its call id.
    const unknown = (callId: string) => eventsRoute.POST(post("/api/events", { source: "agent", event: "realtime_server_error", message: WORDS, level: "warn", metadata: { callId, origin: { kind: "unknown" }, text: WORDS } }));
    await clearEvents();
    await unknown(CALL);
    assert.deepEqual((await events()).map((e) => [e.event, e.metadata]), [["cc_voice_try_event", { originalEvent: "realtime_server_error", callId: CALL }]]);
    await clearEvents();
    await unknown("0123456789abcdef");
    await withStorageDown(() => unknown(CALL));
    assert.deepEqual((await events()).map((e) => [e.event, e.message]), Array(2).fill(["realtime_server_error", WORDS]), "another call, or an unreadable storage: as before");
    await clearEvents();
    // One that raises an admin alert: it goes out, without the posted message.
    mails = [];
    Object.assign(process.env, { RESEND_API_KEY: "mock", ADMIN_ALERT_EMAIL: "admin@example.com" });
    await eventsRoute.POST(post("/api/events", { source: "agent", event: "realtime_fatal_error", message: WORDS, level: "error", metadata: { code: "mock", callId: CALL, origin } }));
    const caught = mails.join("\n");
    mails = null;
    delete process.env.RESEND_API_KEY;
    delete process.env.ADMIN_ALERT_EMAIL;
    assert.ok(caught.includes("fatal model error (mock)") && !caught.includes(WORDS));
    assert.deepEqual(await tablesWith(WORDS), []);
  });
  await test("the usage: on its own finance line, in no other figure; a customer's usage is unchanged", async () => {
    await clearEvents();
    const window = { rates: DEFAULT_COST_RATES, from: new Date(Date.now() - DAY), to: new Date(Date.now() + DAY), granularity: "day" as const };
    const none = await computeFinanceStats(window);
    assert.ok(!("ccVoiceTry" in none), "no usage → no line");
    const usage = { callId: CALL, provider: "openai", model: "mock", inputTokens: 100_000, outputTokens: 50_000, cachedTokens: 1000, durationSeconds: 90, costUsd: 0.1 };
    assert.equal((await usageRoute.POST(post("/api/agent/usage", usage))).status, 200);
    const [row] = await events();
    assert.deepEqual([row.event, row.user_id], ["cc_voice_try_event", null]);
    assert.deepEqual(row.metadata, { originalEvent: "openai_usage", callId: CALL, provider: "openai", inputTokens: 100_000, outputTokens: 50_000, cachedTokens: 1000, durationSeconds: 90, costUsd: 0.1 });
    const { ccVoiceTry, ...rest } = await computeFinanceStats(window);
    assert.deepEqual(rest, none, "every other figure unchanged");
    const r = DEFAULT_COST_RATES;
    const cost = Math.round((100_000 * r.openaiUsdPerInputToken + 50_000 * r.openaiUsdPerOutputToken + 1000 * r.openaiUsdPerCachedInputToken) * 100) / 100;
    assert.ok(cost > 0);
    assert.deepEqual(ccVoiceTry, { label: "Essai voix (démo centres d'appels)", minutes: 1.5, cost: { openai: cost, twilioVoice: 0, twilioNumbers: 0, whatsapp: 0, infra: 0, total: cost } });
    assert.ok(!("ccVoiceTry" in (await computeFinanceStats({ ...window, userId: ACCOUNT }))), "the global view only");
    // Another call, or an account's: as before.
    await clearEvents();
    await usageRoute.POST(post("/api/agent/usage", { ...usage, callId: "0123456789abcdef" }));
    await usageRoute.POST(post("/api/agent/usage", { ...usage, userId: ACCOUNT }));
    assert.deepEqual((await events()).map((e) => [e.event, e.user_id]), [["openai_usage", null], ["openai_usage", ACCOUNT]]);
    // A number names a customer, whatever the call id.
    await clearEvents();
    await usageRoute.POST(post("/api/agent/usage", { ...usage, toNumber: "+15550100" }));
    assert.deepEqual((await events()).map((e) => e.event), ["openai_usage"]);
    // The rooms cannot be read: in no figure, under a name of its own.
    await clearEvents();
    await withStorageDown(async () => {
      await usageRoute.POST(post("/api/agent/usage", usage));
      await usageRoute.POST(post("/api/agent/usage", { ...usage, userId: ACCOUNT, inputTokens: 1 }));
    });
    const [unsorted, customer] = await events();
    assert.deepEqual([unsorted.event, unsorted.level, unsorted.user_id, unsorted.metadata], ["cc_voice_try_usage_unsorted", "error", null, row.metadata]);
    assert.deepEqual([customer.event, customer.user_id], ["openai_usage", ACCOUNT]);
    await db.execute(sql`DELETE FROM events WHERE user_id IS NOT NULL`);
    assert.deepEqual(await computeFinanceStats(window), none);
    // The try switched off: every usage as before it existed; a started room's is still told apart.
    await clearEvents();
    process.env.CC_VOICE_TRY = "";
    await withStorageDown(() => usageRoute.POST(post("/api/agent/usage", usage)));
    await usageRoute.POST(post("/api/agent/usage", usage));
    process.env.CC_VOICE_TRY = "on";
    assert.deepEqual((await events()).map((e) => e.event), ["openai_usage", "cc_voice_try_event"]);
  });

  await test("the end of a call without an account: refused, and none of its words is stored or logged", async () => {
    const lines: string[] = [];
    const real = { log: console.log, warn: console.warn, error: console.error };
    for (const k of ["log", "warn", "error"] as const) console[k] = (...a: unknown[]) => void lines.push(JSON.stringify(a));
    const body = { fromNumber: "", toNumber: "", userId: "", callId: CALL, durationSeconds: 40, transcript: [{ role: "user", text: WORDS }], summary: WORDS };
    const res = await callsEnd.POST(post("/api/calls/end", body, CALL)).finally(() => Object.assign(console, real));
    assert.equal(res.status, 500);
    assert.deepEqual(await tablesWith(WORDS), []);
    assert.ok(!lines.join("\n").includes(WORDS));
    // The search does find an account's call.
    await db.execute(sql`INSERT INTO calls (user_id, from_number, to_number, transcript) VALUES (${ACCOUNT}, '', '', ${JSON.stringify(body.transcript)}::jsonb)`);
    assert.deepEqual(await tablesWith(WORDS), ["calls"]);
  });

  // ── The cleanup ────────────────────────────────────────────────────────
  await test("the cleanup: each ledger to its window, our events older than 30 days; nothing else", async () => {
    await clearEvents();
    const now = Date.now();
    const plant = (key: string, value: unknown) => db.execute(sql`INSERT INTO app_settings (key, value) VALUES (${key}, ${JSON.stringify(value)}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    await clearCounts();
    for (const { bucket, windowMs } of Object.values(CC_TRY_LIMITS)) await plant(`rate_limit:${bucket}`, { old: [now - windowMs - 1000], recent: [now - windowMs + 60_000] });
    await plant("rate_limit:mock_other", { old: [1] });
    const age = (event: string, days: number, userId: string | null) => db.execute(sql`INSERT INTO events (source, event, message, level, user_id, created_at) VALUES ('agent', ${event}, ${`${event} ${days}`}, 'info', ${userId}, ${new Date(now - days * DAY).toISOString()}::timestamptz)`);
    await age("cc_voice_try_event", 31, null);
    await age("cc_voice_try_event", 29, null);
    await age("cc_voice_try_event", 32, ACCOUNT);
    await age("cc_voice_try_usage_unsorted", 31, null);
    await age("cc_voice_try_usage_unsorted", 29, null);
    await age("cc_voice_try_usage_unsorted", 32, ACCOUNT);
    await age("openai_usage", 31, null);
    await age("call_ended", 31, ACCOUNT);
    assert.deepEqual(await ccTryCleanupSafely(new Date(now)), { events: 2, ledgerEntries: 7, failed: 0 });
    for (const { bucket } of Object.values(CC_TRY_LIMITS)) assert.deepEqual(Object.keys(await ledger(bucket)), ["recent"], bucket);
    assert.deepEqual(await ledger("mock_other"), { old: [1] });
    assert.deepEqual((await events()).map((e) => e.message).sort(), ["call_ended 31", "cc_voice_try_event 29", "cc_voice_try_event 32", "cc_voice_try_usage_unsorted 29", "cc_voice_try_usage_unsorted 32", "openai_usage 31"]);
    assert.deepEqual(await ccTryCleanupSafely(new Date(now)), { events: 0, ledgerEntries: 0, failed: 0 });
  });
  await test("the cleanup: the connection timings of our rooms, no other call's", async () => {
    await clearEvents();
    await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('rate_limit:cc_try_started', ${JSON.stringify({ [room]: [Date.now()] })}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    const timing = (callId: string) => eventsRoute.POST(post("/api/events", { source: "latency", event: "connect_phases", message: `mock ${callId}`, level: "info", metadata: { callId, totalMs: 5 } }));
    await timing(CALL);
    await timing("0123456789abcdef");
    await db.execute(sql`INSERT INTO events (source, event, message, level, user_id, metadata) VALUES ('latency', 'connect_phases', 'an account', 'info', ${ACCOUNT}, ${JSON.stringify({ callId: CALL })}::jsonb)`);
    assert.deepEqual(await ccTryCleanupSafely(new Date()), { events: 1, ledgerEntries: 0, failed: 0 });
    assert.deepEqual((await events()).map((e) => e.message).sort(), ["an account", "mock 0123456789abcdef"]);
  });
  await test("an admin event at most once a day per name and scope", async () => {
    await clearEvents();
    await db.execute(sql`DELETE FROM app_settings WHERE key = 'rate_limit:cc_try_event_day'`);
    const t = Date.now();
    const hit = (scope: "busy" | "global", at: number) => reportCcTryOnce({ event: "cc_voice_try_cap_hit", metadata: { scope } }, at);
    // Later than the in-process throttle: the shared record is what holds.
    for (const at of [t, t + 11 * 60_000, t + 5 * 3600_000]) await hit("global", at);
    await hit("busy", t);
    assert.deepEqual((await events()).map((e) => (e.metadata as Row).scope), ["global", "busy"]);
  });
  await test("the hourly cron runs it", async () => {
    await db.execute(sql`INSERT INTO events (source, event, message, level, created_at) VALUES ('agent', 'cc_voice_try_event', 'mock', 'info', now() - interval '31 days')`);
    const cron = await import("../../app/api/cron/trial-cleanup/route");
    const [status, body] = await answer(await cron.GET(internal("/api/cron/trial-cleanup", null)));
    assert.deepEqual([status, body.ccVoiceTry], [200, { events: 1, ledgerEntries: 0, failed: 0 }]);
    assert.ok(!("ccVoiceTry" in (await answer(await cron.GET(internal("/api/cron/trial-cleanup", null))))[1]), "nothing done → not in the answer");
  });
  await test("a cleanup step that fails: one admin event each, the others still run", async () => {
    await clearEvents();
    await db.execute(sql`INSERT INTO events (source, event, message, level, created_at) VALUES ('agent', 'cc_voice_try_event', 'mock', 'info', now() - interval '31 days')`);
    const r = await withStorageDown(() => ccTryCleanupSafely(new Date()));
    assert.deepEqual(r, { events: 1, ledgerEntries: 0, failed: 2 });
    assert.deepEqual((await events()).map((e) => [e.event, (e.metadata as Row).step]), ["timings", "ledgers"].map((step) => ["cc_voice_try_purge_failed", step]));
  });

  assert.deepEqual(network, [], "no network attempt");
  console.log(`cc-voice-try-db: ${passed} ok`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
