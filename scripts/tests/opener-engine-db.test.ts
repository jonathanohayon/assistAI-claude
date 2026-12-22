// The pre-rendered opener (OpenAI audio) against a THROWAWAY Postgres,
// through the real code: GET /api/agent/greeting-audio, warmGreetingAudioForUser,
// and the real inbound session payload (buildInboundConfig) as the oracle of
// the served engine. The render is a counting fake (openerDeps.render), never
// OpenAI; nothing leaves the process.
//   1. PROBE: an OpenAI account with a cached opener → 200 + the cached PCM;
//      the payload serves openai;
//   2. a Grok account (fr) and a Gemini account (en) with a cached opener
//      → 204, no render; their payloads serve xai / gemini;
//   3. a Grok account in Hebrew (the call falls back to OpenAI) → 200;
//   4. a product override to Grok (reception_multi) on the OpenAI account
//      → 204, no render; the override removed → 200 again;
//   5. a cache MISS: the OpenAI account → 204 + exactly ONE background render
//      (the row is then stored); the Grok account → 204, no render, no row;
//   6. the warm (what every config save calls): the OpenAI account → ONE
//      render (the probe), the Grok account → NO render;
//   7. the served VOICE (VP rule: never an opener rendered in another voice):
//      a connector with its OWN OpenAI voice (sage) on the account's number
//      (column marin) → 204; an account whose stored voice_config names
//      another voice than its column → the route follows the payload;
//   8. equivalence: for every account above (and the override state), the
//      route answers 200 EXACTLY when the session payload for the same number
//      is served on openai AND speaks the opener's voice (the column).
// PROVOKED DB STATES: the cached opener rows of the Grok / Gemini accounts are
// written directly (putGreetingAudio), standing for renders a save left
// before this fix; the product override is written as the admin route stores
// it (serializeCatalogueRow into app_settings); the connector row (own voice
// sage, on the account's number, no secret) and the voice_config of the
// "vcfg" account are written by SQL (the save paths' gates are not under test).
// The session is a test double (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs).
// Plain `npm test` skips it. Run it with:  bash scripts/opener-engine-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.test, +1555).

import assert from "node:assert/strict";

const url = process.env.OPENER_ENGINE_DB_TEST_URL;
if (!url) {
  console.log("skip: opener engine DB part (no OPENER_ENGINE_DB_TEST_URL — see scripts/opener-engine-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|GEMINI|EMAIL_FROM|CLIENT_AGENT|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/opener-engine-db.sh");
process.env.DATABASE_URL = url;
// The connector route is read only with the switch on (as in prod since 24/11).
process.env.CLIENT_AGENT = "all";
process.env.INTERNAL_SECRET = "mock-internal-secret";

globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
type Acc = { key: string; id: string; phone: string; engine: "openai" | "gemini" | "xai"; lang: string };
const ACC: Record<string, Acc> = {
  openai: { key: "openai", id: id(0xe1), phone: "+15550007001", engine: "openai", lang: "fr" },
  xai: { key: "xai", id: id(0xe2), phone: "+15550007002", engine: "xai", lang: "fr" },
  gemini: { key: "gemini", id: id(0xe3), phone: "+15550007003", engine: "gemini", lang: "en" },
  xaiHe: { key: "xaiHe", id: id(0xe4), phone: "+15550007004", engine: "xai", lang: "he" },
  conn: { key: "conn", id: id(0xe5), phone: "+15550007005", engine: "openai", lang: "fr" },
  vcfg: { key: "vcfg", id: id(0xe6), phone: "+15550007006", engine: "openai", lang: "fr" },
};
const PCM = Buffer.from(Array.from({ length: 480 }, (_, i) => (i * 7) % 256));

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { users, agentConfigs, phoneNumbers, greetingAudio } = await import("../../lib/db/schema");
  const route = await import("../../app/api/agent/greeting-audio/route");
  const { warmGreetingAudioForUser } = await import("../../lib/greeting-warm");
  const { openerDeps } = await import("../../lib/opener-engine");
  const { putGreetingAudio } = await import("../../lib/greeting-audio-storage");
  const { buildOpenerText, openerHash } = await import("../../lib/opener");
  const { effectiveGreeting } = await import("../../lib/ai-disclosure");
  const { companyName } = await import("../../lib/business");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { effectiveRealtimeProvider } = await import("../../lib/realtime-provider");
  const { SETTING_KEYS, setSetting } = await import("../../lib/settings");
  const { serializeCatalogueRow } = await import("../../lib/product-catalogue-row");
  const { DEFAULT_PRODUCT_CATALOGUE } = await import("../../lib/product-catalogue");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");

  // ── The render fake: counts every call, returns mock PCM ───────────────
  const renders: Array<{ voice: string; text: string }> = [];
  const realRender = openerDeps.render;
  openerDeps.render = async (opts) => {
    renders.push({ voice: opts.voice, text: opts.text });
    return { pcm: PCM, sampleRate: 24000 };
  };

  const all = Object.values(ACC);
  const cleanup = async () => {
    await db.execute(sql`DELETE FROM users WHERE email LIKE '%@opener.example.test'`);
    await db.execute(sql`DELETE FROM app_settings WHERE key = ${SETTING_KEYS.PRODUCT_CATALOGUE}`);
  };
  await cleanup();
  for (const a of all) {
    await db.insert(users).values({
      id: a.id,
      email: `${a.key.toLowerCase()}@opener.example.test`,
      passwordHash: "x",
      displayName: "Mock Studio",
      subscriptionStatus: "trialing",
      trialEndsAt: new Date("2099-01-01T00:00:00Z"),
    });
    await db.insert(agentConfigs).values({
      userId: a.id,
      instructions: "Mock instructions.",
      greetingInstructions: a.lang === "he" ? "שלום, כאן הסטודיו" : a.lang === "en" ? "Hello, this is the studio." : "Bonjour, ici le studio.",
      voice: "marin",
      primaryLanguage: a.lang,
      realtimeProvider: a.engine === "openai" ? null : a.engine,
    });
    await db.insert(phoneNumbers).values({ userId: a.id, phoneNumber: a.phone });
  }
  // PROVOKED: a connector with its OWN OpenAI voice on conn's number.
  await db.execute(sql`INSERT INTO connectors (user_id, name, url, mode, secret, voice_config, enabled, phone_number_id)
    SELECT ${ACC.conn.id}, 'Mock bot', 'https://bot.example.com/hook', 'lead', NULL, ${JSON.stringify({ ...DEFAULT_VOICE, voiceId: "sage" })}::jsonb, true, id
    FROM phone_numbers WHERE phone_number = ${ACC.conn.phone}`);
  // PROVOKED: vcfg's stored voice_config names sage, its column marin.
  await db.execute(sql`UPDATE agent_configs SET voice_config = ${JSON.stringify({ ...DEFAULT_VOICE, voiceId: "sage" })}::jsonb WHERE user_id = ${ACC.vcfg.id}`);

  const keyOf = async (a: Acc) => {
    const [r] = await db
      .select({ user: users, config: agentConfigs })
      .from(agentConfigs)
      .innerJoin(users, sql`${users.id} = ${agentConfigs.userId}`)
      .where(sql`${agentConfigs.userId} = ${a.id}`);
    const text = buildOpenerText(effectiveGreeting(r.config, companyName(r.config.business)), a.lang);
    assert.ok(text, `${a.key}: a non-empty opener`);
    return { userId: a.id, textHash: openerHash(text), voice: r.config.voice, language: a.lang };
  };
  const rows = async (a: Acc) => (await db.select({ id: greetingAudio.id }).from(greetingAudio).where(sql`${greetingAudio.userId} = ${a.id}`)).length;
  const clearCache = () => db.delete(greetingAudio).where(sql`${greetingAudio.userId} IN (${sql.join(all.map((a) => sql`${a.id}`), sql`, `)})`);
  const get = async (a: Acc) => {
    const req = new NextRequest(`http://localhost/api/agent/greeting-audio?phone=${encodeURIComponent(a.phone)}`, {
      headers: { "x-internal-secret": "mock-internal-secret" },
    });
    const res = await route.GET(req);
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
  };
  // Lets a background render (void … .then(put)) settle before counting.
  const settle = async () => {
    for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 10));
  };
  const servedCall = async (a: Acc) => {
    const res = await buildInboundConfig(new URLSearchParams({ phone: a.phone }), DRY_INBOUND_EFFECTS);
    assert.equal(res.status, 200, `${a.key}: the payload is served`);
    const body = (await res.json()) as { realtimeProvider?: string | null; voice?: string };
    return { engine: effectiveRealtimeProvider(body.realtimeProvider ?? null), voice: body.voice };
  };
  const servedEngine = async (a: Acc) => (await servedCall(a)).engine;
  // The opener is keyed / rendered on the column (all seeded with marin).
  const OPENER_VOICE = "marin";
  const setOverride = (o: ReturnType<typeof noEngineOverrides>) => setSetting(SETTING_KEYS.PRODUCT_CATALOGUE, serializeCatalogueRow(DEFAULT_PRODUCT_CATALOGUE, o));

  try {
    // Cached openers for every account (the Grok / Gemini ones are the provoked state).
    for (const a of all) await putGreetingAudio(await keyOf(a), PCM, 24000);
    for (const a of all) assert.equal(await rows(a), 1, `${a.key}: cached`);

    // ── 1. Probe ──────────────────────────────────────────────────────────
    {
      const r = await get(ACC.openai);
      assert.equal(r.status, 200, "probe: the OpenAI account gets its opener");
      assert.ok(r.body.equals(PCM), "probe: the cached PCM");
      assert.equal(await servedEngine(ACC.openai), "openai");
    }
    console.log("ok: 1. probe: OpenAI account, cached → 200 + the cached PCM; payload served on openai");

    // ── 2. Grok / Gemini ──────────────────────────────────────────────────
    for (const a of [ACC.xai, ACC.gemini]) {
      const r = await get(a);
      assert.equal(r.status, 204, `${a.key}: no opener`);
      assert.equal(r.body.length, 0);
      assert.equal(await servedEngine(a), a.engine);
    }
    await settle();
    assert.equal(renders.length, 0, "no render for a Grok / Gemini call");
    console.log("ok: 2. Grok (fr) / Gemini (en), cached → 204, no render; payloads served on xai / gemini");

    // ── 3. Grok in Hebrew → OpenAI-served ─────────────────────────────────
    {
      const r = await get(ACC.xaiHe);
      assert.equal(r.status, 200, "Grok + Hebrew falls back to OpenAI: the opener plays");
      assert.equal(await servedEngine(ACC.xaiHe), "openai");
    }
    console.log("ok: 3. Grok + Hebrew → OpenAI-served → 200");

    // ── 4. Product override to Grok on the OpenAI account ─────────────────
    {
      await setOverride({ ...noEngineOverrides(), reception_multi: { engine: "xai", model: null } });
      const r = await get(ACC.openai);
      assert.equal(r.status, 204, "the override serves Grok: no opener");
      assert.equal(await servedEngine(ACC.openai), "xai");
      await settle();
      assert.equal(renders.length, 0);
      await setOverride(noEngineOverrides());
      assert.equal((await get(ACC.openai)).status, 200, "the override removed: the opener plays again");
      assert.equal(await servedEngine(ACC.openai), "openai");
    }
    console.log("ok: 4. product override reception_multi → Grok on the OpenAI account → 204, no render; removed → 200");

    // ── 5. Cache miss ─────────────────────────────────────────────────────
    await clearCache();
    {
      assert.equal((await get(ACC.openai)).status, 204, "miss → 204");
      await settle();
      assert.equal(renders.length, 1, "the OpenAI miss renders once (the probe)");
      assert.equal(await rows(ACC.openai), 1, "the render is stored");
      assert.equal((await get(ACC.openai)).status, 200, "the next call plays it");
      assert.equal((await get(ACC.xai)).status, 204);
      await settle();
      assert.equal(renders.length, 1, "the Grok miss renders nothing");
      assert.equal(await rows(ACC.xai), 0);
    }
    console.log("ok: 5. miss: OpenAI → 204 + ONE render stored, then 200; Grok → 204, no render, no row");

    // ── 6. The warm after a save ──────────────────────────────────────────
    await clearCache();
    renders.length = 0;
    await warmGreetingAudioForUser(ACC.openai.id);
    assert.equal(renders.length, 1, "probe: the OpenAI account's save renders once");
    assert.equal(await rows(ACC.openai), 1);
    await warmGreetingAudioForUser(ACC.xai.id);
    await warmGreetingAudioForUser(ACC.gemini.id);
    assert.equal(renders.length, 1, "a Grok / Gemini account's save renders nothing");
    assert.equal(await rows(ACC.xai), 0);
    await warmGreetingAudioForUser(ACC.xaiHe.id);
    assert.equal(renders.length, 2, "a Grok + Hebrew account (OpenAI-served) renders");
    console.log("ok: 6. warm: OpenAI save → ONE render; Grok / Gemini save → none; Grok + Hebrew → one");

    // ── 7. The served voice ───────────────────────────────────────────────
    {
      await clearCache();
      for (const a of all) await putGreetingAudio(await keyOf(a), PCM, 24000);
      renders.length = 0;
      const c = await servedCall(ACC.conn);
      assert.deepEqual(c, { engine: "openai", voice: "sage" }, "the connector's own voice is served");
      assert.equal((await get(ACC.conn)).status, 204, "a connector's own OpenAI voice ≠ the opener's: no opener");
      const v = await servedCall(ACC.vcfg);
      const vStatus = (await get(ACC.vcfg)).status;
      assert.equal(vStatus, v.engine === "openai" && v.voice === OPENER_VOICE ? 200 : 204, "vcfg follows the payload");
      await settle();
      assert.equal(renders.length, 0, "no render on a cached / refused opener");
      console.log(`ok: 7. served voice: connector's own sage → 204; voice_config sage vs column marin → payload serves ${v.voice} → ${vStatus}`);
    }

    // ── 7b. A lead agent's number: ITS greeting, never the account's ──────
    // PROVOKED: conn's connector without a voice of its own (the account's
    // voice: the opener is playable), then restored.
    {
      const voiceOf = JSON.stringify({ ...DEFAULT_VOICE, voiceId: "sage" });
      const setConn = (patch: ReturnType<typeof sql>) => db.execute(sql`UPDATE connectors SET ${patch} WHERE user_id = ${ACC.conn.id}`);
      await setConn(sql`voice_config = NULL`);
      renders.length = 0;
      // A RECEPTION account: its own greeting's opener, as before.
      const account = await get(ACC.conn);
      assert.equal(account.status, 200, "reception account in lead mode: the account's cached opener");
      assert.ok(account.body.equals(PCM));
      const servedGreeting = async () => (await (await buildInboundConfig(new URLSearchParams({ phone: ACC.conn.phone }), DRY_INBOUND_EFFECTS)).json()).greetingInstructions as string;
      const accountGreeting = await servedGreeting();
      await db.execute(sql`UPDATE users SET site = 'vox' WHERE id = ${ACC.conn.id}`);
      assert.equal((await get(ACC.conn)).status, 204, "the account's cached opener is NOT played on the agent's number");
      await settle();
      const greeting = await servedGreeting();
      assert.notEqual(accountGreeting, greeting, "presence: the reception account was served its own greeting");
      assert.deepEqual(renders.map((r) => r.text), [greeting], "rendered: exactly the greeting the session is served");
      assert.equal((await get(ACC.conn)).status, 200, "the next call plays it");
      // Presence control: the same connector in "voice" mode keeps the account's opener (unchanged).
      await setConn(sql`mode = 'voice'`);
      const [{ config: row }] = await db.select({ config: agentConfigs }).from(agentConfigs).where(sql`${agentConfigs.userId} = ${ACC.conn.id}`);
      assert.notEqual(effectiveGreeting(row, "Mock Studio"), greeting, "presence: the two greetings differ");
      assert.equal((await get(ACC.conn)).status, 200, "voice mode: the account's cached opener, as before");
      await settle();
      assert.equal(renders.length, 1, "voice mode: no new render");
      await db.execute(sql`UPDATE users SET site = 'reception' WHERE id = ${ACC.conn.id}`);
      await setConn(sql`mode = 'lead', voice_config = ${voiceOf}::jsonb`);
      console.log("ok: 7b. a lead agent's number plays its own greeting; voice mode keeps the account's");
    }

    // ── 8. Equivalence: route verdict = the payload's engine AND voice ────
    {
      for (const a of all) await putGreetingAudio(await keyOf(a), PCM, 24000);
      const lines: string[] = [];
      for (const override of [null, "xai", "gemini"] as const) {
        await setOverride({ ...noEngineOverrides(), ...(override ? { reception_multi: { engine: override, model: null } } : {}) });
        for (const a of all) {
          const served = await servedCall(a);
          const status = (await get(a)).status;
          const want = served.engine === "openai" && served.voice === OPENER_VOICE ? 200 : 204;
          assert.equal(status, want, `${a.key} override=${override}: served ${served.engine}/${served.voice}, route ${status}`);
          lines.push(`${a.key}/${override ?? "none"}:${served.engine}/${served.voice}→${status}`);
        }
      }
      await setOverride(noEngineOverrides());
      assert.ok(lines.some((l) => l.endsWith("200")) && lines.some((l) => l.endsWith("204")), "both verdicts seen");
      console.log(`ok: 8. equivalence (${lines.length} states): ${lines.join(" ")}`);
    }

    // ── 9. One admin event per account whose stored greeting is an old default ──
    {
      const { LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
      const { OLD_DEFAULT_GREETING_EVENT, oldDefaultGreetingNoter } = await import("../../lib/old-default-greeting-event");
      const { OLD_DEFAULT_GREETINGS } = await import("../../lib/old-default-greetings");
      const { EVENT_CLASSES } = await import("../../lib/event-classes");
      const { logEvent } = await import("../../lib/logger");
      const { events } = await import("../../lib/db/schema");
      assert.equal(EVENT_CLASSES[OLD_DEFAULT_GREETING_EVENT], "admin");
      const old = ACC.openai;
      const own = ACC.vcfg;
      await db.update(agentConfigs).set({ greetingInstructions: OLD_DEFAULT_GREETINGS[0] }).where(sql`${agentConfigs.userId} = ${old.id}`);
      const written = async () => db.select().from(events).where(sql`${events.event} = ${OLD_DEFAULT_GREETING_EVENT}`);
      type Note = (userId: string) => Promise<void>;
      const call = async (a: Acc, note: Note | undefined) => {
        const pending: Promise<void>[] = [];
        const spy = note && ((id: string) => { const p = note(id); pending.push(p); return p; });
        const res = await buildInboundConfig(new URLSearchParams({ phone: a.phone }), { ...DRY_INBOUND_EFFECTS, noteOldDefaultGreeting: spy });
        assert.equal(res.status, 200, `${a.key}: the call is answered`);
        const body = await res.text();
        return { body, done: () => Promise.all(pending) };
      };

      // The settings' dry run and the recording count nothing.
      assert.equal(DRY_INBOUND_EFFECTS.noteOldDefaultGreeting, undefined);
      const plain = await call(old, undefined);
      await get(old);
      await settle();
      assert.equal((await written()).length, 0, "dry run + recording: no event");

      // A failing event (the check, then the write) or one that never ends: the same answer.
      const boom = async () => { throw new Error("mock failure"); };
      const realError = console.error;
      const errors: string[] = [];
      console.error = (...a: unknown[]) => void errors.push(a.join(" "));
      try {
        for (const note of [
          oldDefaultGreetingNoter({ alreadyWritten: boom, logEvent }),
          oldDefaultGreetingNoter({ alreadyWritten: async () => false, logEvent: boom }),
          boom,
          () => { throw new Error("mock failure (sync)"); },
        ] as Note[]) {
          const r = await call(old, note);
          assert.equal(r.body, plain.body, "a failing event: the call answered as without it");
          await r.done().catch(() => {});
        }
      } finally {
        console.error = realError;
      }
      assert.equal(errors.length, 2, "the noter says its failure, without text or account");
      assert.ok(errors.every((e) => !e.includes("mock failure") && !e.includes(old.id)));
      assert.equal((await call(old, () => new Promise(() => {}))).body, plain.body, "an event that never ends: the call does not wait");
      assert.equal((await written()).length, 0);

      // The real one: an own greeting → none; two first calls at once → one; later calls, or another web process → none.
      const live = LIVE_INBOUND_EFFECTS.noteOldDefaultGreeting!;
      await (await call(own, live)).done();
      assert.equal((await written()).length, 0, "own greeting: no event");
      const both = await Promise.all([call(old, live), call(old, live)]);
      for (const c of both) await c.done();
      const [row, ...more] = await written();
      assert.ok(row && more.length === 0, "first calls: one event");
      assert.equal(row.userId, old.id);
      assert.deepEqual(row.metadata, {}, "no detail");
      assert.ok(!row.message.includes(OLD_DEFAULT_GREETINGS[0]) && !row.message.includes("Mock Studio"));
      await (await call(old, live)).done();
      await (await call(old, live)).done();
      await (await call(old, oldDefaultGreetingNoter())).done();
      assert.equal((await written()).length, 1, "once per account");
      await db.delete(events).where(sql`${events.event} = ${OLD_DEFAULT_GREETING_EVENT}`);
      console.log("ok: 9. old default greeting: one admin event per account, only from a call; a failure or a stall changes nothing on the call");
    }

    // ── 10. The name said: the live greeting, the recorded one and the settings agree ──
    {
      const { LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
      const { loadInboundInstructionsInput } = await import("../../lib/agent/session-instructions-load");
      const { resolveCall } = await import("../../lib/agent/resolve");
      const { resolveTenantByUserId } = await import("../../lib/tenant");
      const { spokenCompanyName } = await import("../../lib/spoken-company-name");
      const { GOOGLE_NAME_EVENT } = await import("../../lib/google-name-event");
      const { EVENT_CLASSES } = await import("../../lib/event-classes");
      const { logEvent } = await import("../../lib/logger");
      const { events } = await import("../../lib/db/schema");
      assert.equal(EVENT_CLASSES[GOOGLE_NAME_EVENT], "admin");
      const a = ACC.openai;
      const OWN = "Mock Studio"; // users.display_name of every account here
      const written = async () => db.select().from(events).where(sql`${events.event} = ${GOOGLE_NAME_EVENT}`);
      const set = (v: Record<string, unknown>) => db.update(agentConfigs).set(v as never).where(sql`${agentConfigs.userId} = ${a.id}`);
      const sheet = (name: string) => ({ identity: { name, tagline: "", email: "" }, centres: [], services: [] });

      /** The sentence of each surface; `counted`: with the live call's own event. */
      const said = async (counted = false) => {
        const pending: Promise<void>[] = [];
        const note = LIVE_INBOUND_EFFECTS.noteGoogleNameNotSaid!;
        const fx = counted ? { ...DRY_INBOUND_EFFECTS, noteGoogleNameNotSaid: (id: string) => { const p = note(id); pending.push(p); return p; } } : DRY_INBOUND_EFFECTS;
        const live = ((await (await buildInboundConfig(new URLSearchParams({ phone: a.phone }), fx)).json()) as { greetingInstructions: string }).greetingInstructions;
        await Promise.all(pending);
        const recorded: string[] = [];
        for (const record of [() => get(a), () => warmGreetingAudioForUser(a.id)]) {
          await db.delete(greetingAudio).where(sql`${greetingAudio.userId} = ${a.id}`);
          renders.length = 0;
          await record();
          await settle();
          assert.equal(renders.length, 1, "one recording");
          recorded.push(renders[0].text);
        }
        const preview = (await loadInboundInstructionsInput((await resolveTenantByUserId(a.id))!))!.greeting;
        for (const r of recorded) assert.equal(r, buildOpenerText(live, a.lang), "recorded = live");
        assert.equal(preview, live, "instructions preview = live");
        const [u] = await db.select().from(users).where(sql`${users.id} = ${a.id}`);
        const [c] = await db.select().from(agentConfigs).where(sql`${agentConfigs.userId} = ${a.id}`);
        // The settings page: the sheet's name, else the account name it is given.
        const shown = companyName(c.business) || (await spokenCompanyName(u, null)).name;
        assert.equal(effectiveGreeting(c, shown), live, "settings = live");
        const r = await resolveCall({ kind: "phone", calledNumber: a.phone } as never, { reportFallback: false });
        assert.ok(r.ok && r.resolved.account.businessName === shown, "account contract = live");
        return live;
      };

      assert.equal(DRY_INBOUND_EFFECTS.noteGoogleNameNotSaid, undefined, "the dry run counts nothing");
      await set({ greetingInstructions: "", business: sheet("") });
      assert.ok((await said(true)).includes(OWN), "1. never signed up with Google: the account's name, as before");
      for (const event of ["google_link_cleared_password", "login_success", "signup_verified"]) await logEvent({ source: "auth", event, message: event, userId: a.id });
      assert.ok((await said(true)).includes(OWN), "1. a password account that linked Google later: the same");
      assert.equal((await written()).length, 0, "1. no event");

      await logEvent({ source: "auth", event: "signup_google", message: "signup_google", userId: a.id, metadata: { plan: "essential" } });
      const none = await said();
      assert.ok(none && !none.includes(OWN) && !none.includes("Mock"), "2. Google sign-up: no name");
      assert.equal((await written()).length, 0, "2. nothing counted outside a call");
      await set({ greetingInstructions: "Bonjour, ici le studio." });
      await said(true);
      await set({ greetingInstructions: "", business: sheet("Demo Salon") });
      assert.ok((await said(true)).includes("Demo Salon"), "a name in the sheet is said, Google or not");
      assert.equal((await written()).length, 0, "the callers hear the same: no event");
      await set({ business: sheet("") });
      assert.equal(await said(true), none);
      await said(true);
      const [row, ...more] = await written();
      assert.ok(row && more.length === 0, "2. one event per account");
      assert.equal(row.userId, a.id);
      assert.deepEqual(row.metadata, {}, "no detail");
      assert.ok(!row.message.includes("Mock") && !row.message.includes("@"));
      const boom = { ...DRY_INBOUND_EFFECTS, noteGoogleNameNotSaid: async () => { throw new Error("mock failure"); } };
      assert.equal((await buildInboundConfig(new URLSearchParams({ phone: a.phone }), boom)).status, 200, "a failing event changes nothing on the call");
      await db.delete(events).where(sql`${events.userId} = ${a.id}`);
      console.log("ok: 10. the name said: live = recorded = settings, for a password, a linked and a Google account; one admin event");
    }

    console.log("opener-engine-db: all passed");
  } finally {
    openerDeps.render = realRender;
    await cleanup();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
