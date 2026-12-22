// The voice PICKER is built on the engine the calls REALLY run on, end to
// end against a THROWAWAY Postgres: the REAL payload (buildInboundConfig,
// what /api/agent/session-config serves) vs the REAL choice routes
// (GET /api/dashboard/config, GET /api/dashboard/connectors/[id],
// GET /api/dashboard/connectors/voice-choice) and voiceChoiceFor.
// PROVOKED DB STATE: a connector pinned to an engine that can't speak the
// account's language is written by SQL (connectors.voice_config.engine),
// since the save refuses it (#491); it stands for a pin stored before that rule.
//   1. THE EQUIVALENCE TABLE: OpenAI / Gemini / Grok accounts × fr / en / he
//      × receptionist / connector "auto" / connector pinned (+ an OpenAI
//      account under an admin reception override to Grok × fr / en / he),
//      default language table: the engine of every option of the choice =
//      the engine the payload serves = the rule; `current` = the voice the
//      worker speaks; on the account's own engine the choice is today's,
//      byte for byte;
//   2. samples: every engine's voices recorded in every language (but one
//      OpenAI voice without Hebrew), so a wrong-engine sample would show;
//      every sampleUrl is the served engine's own voice; the OpenAI voice
//      without Hebrew has no sampleUrl on a fallback (never Grok's);
//   3. pick-then-call: on a Grok + Hebrew account (receptionist through
//      PUT /api/dashboard/config, connector through patchConnector), each
//      OpenAI option k → the stored voice keeps the account's engine; the
//      call (on OpenAI) speaks option k; the choice's `current` reads k;
//   4. fail-open: the decision throwing → today's choice (the account's
//      engine), ONE admin alert per account over several reads (state-based);
//  1b. the AGENT's language (a connector's stored v2 language.preferred) is
//      the call's: on an OpenAI / Gemini / Grok fr account, an agent
//      preferring he / en / fr gets exactly what an ACCOUNT on that language
//      gets with the same voice (payload engine + spoken voice, the choice
//      byte for byte, samples in that language); es → the account's (fr).
//      PROVOKED DB STATE: the v2 voices are written by SQL (voice_config).
// The session is a test double (fixtures/connectors-write/hooks.mjs).
// Plain `npm test` skips it. Run it with:  bash scripts/voice-picker-fallback-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.com, +1555).

import assert from "node:assert/strict";

import { workerSpeaks, type WorkerPayload } from "./fixtures/connector-voice-engine/worker-oracle";

const url = process.env.VOICE_PICKER_FALLBACK_DB_TEST_URL;
if (!url) {
  console.log("skip: voice picker fallback DB part (no VOICE_PICKER_FALLBACK_DB_TEST_URL — see scripts/voice-picker-fallback-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|GEMINI|EMAIL_FROM|TAMARAVOX|SECRETS_KEY|CLIENT_AGENT|PRODUCT_ORDERS|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/voice-picker-fallback-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CLIENT_AGENT = "all";
// A MOCK sealing key (32 bytes of 0x06), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 6).toString("base64");
process.env.SECRETS_KEY_ID = "mockpf";

// Nothing leaves the process.
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;

type Engine = "openai" | "gemini" | "xai";
const ENGINES: Engine[] = ["openai", "gemini", "xai"];
const LANGS = ["fr", "en", "he"] as const;
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xf0ad);
const e164 = (n: number) => `+1555${(8000000 + n).toString()}`;
const HOOK = "https://bot.example.com/hook";
const NO_HE_SAMPLE = "ash"; // the one OpenAI voice recorded without Hebrew
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };

async function main() {
  const { sql, eq } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { agentConfigs } = await import("../../lib/db/schema");
  const { createConnector, patchConnector } = await import("../../lib/connectors/write");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { catalogueIdFor, catalogueVoice, engineVoices, equivalentVoice } = await import("../../lib/voice/catalogue");
  const { catalogueIdOfSlug } = await import("../../lib/voice/voice-label");
  const { VOICE_SAMPLE_VERSION } = await import("../../lib/voice/samples");
  const { DEFAULT_ENGINE_LANGUAGES, engineSpeaks } = await import("../../lib/engine-languages");
  const { REALTIME_PROVIDER_MODEL, effectiveRealtimeProvider } = await import("../../lib/realtime-provider");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  const { decideInboundEngine, NO_ENGINE_ALERT } = await import("../../lib/engine-override-load");
  const { choiceEngineDeps, receptionistListenRate, receptionistSpeedKind, voiceChoiceFor, voiceChoiceOn, voiceChoiceEngineFailedAlertKey } = await import("../../lib/voice/choice-load");
  const { currentInboundVoice } = await import("../../lib/voice/store");
  const { getSetting } = await import("../../lib/settings");
  const { parseVoiceV2, voiceV1ToV2 } = await import("tamara-voice");
  const { LEDGER_SETTING } = await import("../../lib/alert-ledger");
  const { shouldDeliver } = await import("../../lib/monitoring-rules");
  const dashConfig = await import("../../app/api/dashboard/config/route");
  const detailRoute = await import("../../app/api/dashboard/connectors/[id]/route");
  const wizardRoute = await import("../../app/api/dashboard/connectors/voice-choice/route");

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const check = { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] };
  type Deps = NonNullable<Parameters<typeof buildInboundConfig>[1]["engineDeps"]>;
  const payload = async (phone: string, engineDeps?: Deps) => {
    const res = await buildInboundConfig(new URLSearchParams({ phone }), { ...DRY_INBOUND_EFFECTS, urlCheck: check, engineDeps });
    assert.equal(res.status, 200);
    return (await res.json()) as WorkerPayload;
  };
  const asOwner = (uid: string) => (g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@picker-fallback.example.test` } });
  type Choice = { current: string | null; options: Array<{ id: string; recommended: boolean; sampleUrl?: string }> };
  const cfgOf = async (uid: string) => (await db.select().from(agentConfigs).where(eq(agentConfigs.userId, uid)).limit(1))[0];
  const dashChoice = async (uid: string) => {
    asOwner(uid);
    const res = await dashConfig.GET(new Request("http://test.local/api/dashboard/config"));
    assert.equal(res.status, 200);
    return ((await res.json()) as { voiceChoice: Choice }).voiceChoice;
  };
  const detailChoice = async (uid: string, cid: string) => {
    asOwner(uid);
    const res = await detailRoute.GET(new NextRequest(`http://localhost/api/dashboard/connectors/${cid}`), { params: Promise.resolve({ id: cid }) });
    assert.equal(res.status, 200);
    return ((await res.json()) as { voiceChoice: Choice }).voiceChoice;
  };
  const wizardChoice = async (uid: string) => {
    asOwner(uid);
    const res = await wizardRoute.GET(new NextRequest("http://localhost/api/dashboard/connectors/voice-choice"));
    assert.equal(res.status, 200);
    return ((await res.json()) as { voiceChoice: Choice }).voiceChoice;
  };
  /** The single engine of a choice's options (asserts they are all one engine's). */
  const engineOfChoice = (c: Choice, label: string): Engine => {
    const es = new Set(c.options.map((o) => catalogueVoice(o.id)?.engine));
    assert.equal(es.size, 1, `${label}: options of one engine`);
    const e = [...es][0] as Engine;
    assert.deepEqual(c.options.map((o) => o.id), engineVoices(e).filter((v) => v.available).map((v) => v.id), `${label}: every usable voice of that engine`);
    return e;
  };
  let sampleChecks = 0;
  /** Every sampleUrl is a recording of the option's own voice on the served engine, in the account's language. */
  const samplesOk = (c: Choice, engine: Engine, lang: string, label: string) => {
    for (const o of c.options) {
      const v = catalogueVoice(o.id)!;
      if (engine === "openai" && lang === "he" && v.name === NO_HE_SAMPLE) {
        assert.equal(o.sampleUrl, undefined, `${label}: ${o.id} has no Hebrew recording on OpenAI → no sampleUrl (never another engine's)`);
        sampleChecks++;
        continue;
      }
      const m = /^\/api\/voice\/samples\/([^/]+)\/warm\/([a-z]+)\?v=/.exec(o.sampleUrl ?? "");
      assert.ok(m, `${label}: ${o.id} has a sample`);
      // The URL names the voice's SLUG (#666), never the store key.
      assert.ok(!/^voice-/.test(m![1]) && !catalogueIdFor("openai", m![1]), `${label}: ${o.id}'s sample URL names the slug (${m![1]})`);
      const sampled = catalogueIdOfSlug(m![1]);
      assert.equal(sampled, o.id, `${label}: ${o.id}'s sample is its own voice`);
      assert.equal(catalogueVoice(sampled!)!.engine, engine, `${label}: the sample's engine = the served engine`);
      assert.equal(m![2], lang, `${label}: the account's language`);
      sampleChecks++;
    }
  };

  // ── Seed (mock only) ───────────────────────────────────────────────────
  await db.execute(sql`DELETE FROM app_settings WHERE key IN ('engine_languages_v1', ${LEDGER_SETTING})`);
  const paidUntil = new Date(Date.now() + 10 * 86400_000).toISOString();
  const tools = JSON.stringify({
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent: { enabled: false, url: "", mode: "lead", secret: null },
  });
  let n = 0;
  const seed = async (uid: string, role: string, engine: Engine | null, lang: string) => {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
      VALUES (${uid}, ${`${uid.slice(-4)}@picker-fallback.example.test`}, 'x', ${role}, 'premium', 'active', 'monthly', ${paidUntil}, true, 'en')`);
    // Creating a connector needs the connect product (409 connect_not_owned): every seeded tenant holds it ({ products } keeps its former grandfathered entries, adds connect).
    if (role !== "admin") await db.execute(sql`UPDATE users SET products = '{"base":"reception_multi","addons":["sales","connect"]}'::jsonb WHERE id = ${uid}`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config, realtime_provider)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'cedar', ${lang}, ${tools}::jsonb, ${engine === "openai" ? null : engine})`);
    const phone = e164(n++);
    const [{ id: pid }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${phone}) RETURNING id`);
    return { pid, phone };
  };
  await seed(ADMIN, "admin", null, "fr");
  const create = async (uid: string, pid: string, voiceConfig: Record<string, unknown>, admin = false) => {
    const r = await createConnector({ userId: uid, sessionIsAdmin: admin, viaAsUserId: admin }, {
      name: "Mock bot", url: HOOK, mode: "lead", phoneNumberId: pid, enabled: true, acknowledgeLegacyConversion: false, voiceConfig,
    }, check);
    assert.equal(r.status, 201, `create: ${JSON.stringify(r.body)}`);
    return (r.body.connector as { id: string }).id;
  };
  // Samples of EVERY engine, every usable voice, every language (one OpenAI voice without Hebrew).
  for (const engine of ENGINES) {
    for (const v of engineVoices(engine).filter((x) => x.available)) {
      for (const lang of LANGS) {
        if (engine === "openai" && lang === "he" && v.name === NO_HE_SAMPLE) continue;
        const key = engine === "openai" ? v.name : v.id;
        await db.execute(sql`INSERT INTO voice_samples (voice_id, style, language, version, audio_pcm) VALUES (${key}, 'warm', ${lang}, ${VOICE_SAMPLE_VERSION}, '\\x00'::bytea)`);
      }
    }
  }

  // ── 1+2. The equivalence table ─────────────────────────────────────────
  const speaks = (e: Engine, lang: string) => engineSpeaks(e, REALTIME_PROVIDER_MODEL[e], lang, DEFAULT_ENGINE_LANGUAGES);
  const pinnedFor = (e: Engine): Engine => (e === "xai" ? "gemini" : "xai");
  // What the picker sends for a pick: its option id on the engine the calls run
  // on (`e` if it speaks `lang`, else the fallback, OpenAI); the connector
  // writes refuse a raw engine name or another engine's id.
  const pickOn = (pick: string, e: Engine, lang: string) => equivalentVoice(catalogueIdFor("openai", pick)!, speaks(e, lang) ? e : "openai")!.id;
  const overrideDeps: Deps = {
    overrides: async () => ({ ...noEngineOverrides(), reception: { engine: "xai", model: null } }),
    entitled: async () => ["reception"],
  };
  type Row = { account: string; lang: string; state: string; rule: Engine; choice: Engine; payload: Engine; wizard: Engine | "-"; current: boolean; ok: boolean };
  const table: Row[] = [];
  const savedDecide = choiceEngineDeps.decide;
  let k = 0;
  for (const engine of [...ENGINES, "openai+override" as const]) {
    for (const lang of LANGS) {
      const states = engine === "openai+override" ? (["receptionist"] as const) : (["receptionist", "connector auto", "connector pinned"] as const);
      for (const state of states) {
        const uid = id(0xf100 + k++);
        const accEngine: Engine = engine === "openai+override" ? "openai" : engine;
        const { pid, phone } = await seed(uid, "user", engine === "openai+override" ? null : accEngine, lang);
        const deps = engine === "openai+override" ? overrideDeps : undefined;
        // The picker decides with the same deps the call gets.
        choiceEngineDeps.decide = (u, c) => decideInboundEngine(u, c, NO_ENGINE_ALERT, deps ?? {});
        let cid: string | null = null;
        if (state === "connector auto") cid = await create(uid, pid, { voiceId: pickOn("sage", accEngine, lang) });
        if (state === "connector pinned") {
          const pin = pinnedFor(accEngine);
          if (speaks(pin, lang)) {
            cid = await create(uid, pid, { engine: pin, voiceId: pickOn("ash", pin, lang) }, true);
          } else {
            // A pin the account's language can't use is now refused at save
            // (#491). The fallback case is a pin stored BEFORE that rule:
            // PROVOKED DB STATE, created as an admin pick on "auto", then the
            // engine pinned directly in SQL.
            cid = await create(uid, pid, { voiceId: pickOn("ash", accEngine, lang) }, true);
            await db.execute(sql`UPDATE connectors SET voice_config = jsonb_set(voice_config, '{engine}', to_jsonb(${pin}::text)) WHERE id = ${cid}`);
          }
        }
        const runsOn: Engine = engine === "openai+override" ? "xai" : state === "connector pinned" ? pinnedFor(accEngine) : accEngine;
        const rule: Engine = speaks(runsOn, lang) ? runsOn : "openai";
        // What the worker speaks (a raw-seeded Gemini / Grok account without a pick
        // takes the worker's own mapping; `current` mirrors it).
        const spoken = workerSpeaks(await payload(phone, deps));
        const label = `${engine} ${lang} ${state}`;
        const choice = cid ? await detailChoice(uid, cid) : await dashChoice(uid);
        const choiceEngine = engineOfChoice(choice, label);
        samplesOk(choice, choiceEngine, lang, label);
        const current = choice.current === catalogueIdFor(spoken.engine, spoken.voice);
        let wizard: Engine | "-" = "-";
        if (!cid) {
          // The wizard (a new connector starts from the account's voice): same engine.
          const wc = await wizardChoice(uid);
          wizard = engineOfChoice(wc, `${label} wizard`);
          samplesOk(wc, wizard, lang, `${label} wizard`);
          // voiceChoiceFor itself (the server-rendered pages, the admin view) = the route's.
          assert.deepEqual(await voiceChoiceFor((await cfgOf(uid))!, false), choice, `${label}: voiceChoiceFor = the route`);
          // On the account's own engine the choice is today's, byte for byte.
          if (rule === accEngine && engine !== "openai+override") {
            const cfg = (await cfgOf(uid))!;
            const voice = currentInboundVoice(cfg.voiceConfig, cfg);
            const accountEngine = effectiveRealtimeProvider(cfg.realtimeProvider);
            const today = await voiceChoiceOn(voice, accountEngine, cfg.primaryLanguage, false);
            // Two additions only: the receptionist's « Écouter » rate (OpenAI-served only; absent elsewhere) and how its calls take the speed.
            const { listenRate, speedKind, ...rest } = choice as typeof choice & { listenRate?: unknown; speedKind?: unknown };
            assert.equal(JSON.stringify(rest), JSON.stringify(today), `${label}: today's choice, byte-identical (but its « Écouter » rate and the speed's word)`);
            assert.equal(speedKind, receptionistSpeedKind(cfg, accountEngine), `${label}: how the calls take the speed`);
            assert.deepEqual(listenRate ?? null, receptionistListenRate(cfg, voice, accountEngine, false), `${label}: the « Écouter » rate = receptionistListenRate`);
          }
        }
        const ok = choiceEngine === spoken.engine && choiceEngine === rule && current && (wizard === "-" || wizard === choiceEngine);
        table.push({ account: engine, lang, state, rule, choice: choiceEngine, payload: spoken.engine, wizard, current, ok });
      }
    }
  }
  choiceEngineDeps.decide = savedDecide;
  g.__campgateSession = null;
  const lines = table.map((r) => `${r.ok ? "PASS" : "FAIL"} | ${r.account.padEnd(15)} | ${r.lang} | ${r.state.padEnd(16)} | rule ${r.rule.padEnd(6)} | choice ${r.choice.padEnd(6)} | payload ${r.payload.padEnd(6)} | wizard ${r.wizard.padEnd(6)} | current ${r.current ? "= spoken" : "WRONG"}`);
  console.log(`equivalence table (${table.length} states):\n  ${lines.join("\n  ")}`);
  assert.equal(table.filter((r) => !r.ok).length, 0, "the choice's engine = the payload's engine = the rule, current = the spoken voice");
  assert.equal(table.length, 30);
  console.log(`ok: 1. equivalence: ${table.length} states, 0 mismatches; 2. samples: ${sampleChecks} option checks, each the served engine's own voice (OpenAI '${NO_HE_SAMPLE}' without Hebrew → no sampleUrl)`);

  // ── 1b. The agent's language is the call's (guard + picker) ───────────
  {
    // One connector "auto" with a v2 voice (PROVOKED DB STATE: written by SQL).
    const agentAccount = async (engine: Engine, lang: string, preferred: string | null) => {
      const uid = id(0xf200 + k++);
      const { pid, phone } = await seed(uid, "user", engine, lang);
      const cid = await create(uid, pid, { voiceId: pickOn("sage", engine, lang) });
      const [{ voice_config: v1 }] = await rows<{ voice_config: unknown }>(sql`SELECT voice_config FROM connectors WHERE id = ${cid}`);
      const base = voiceV1ToV2(v1 as never);
      const r = parseVoiceV2(preferred ? { ...base, language: { preferred } } : base);
      assert.ok(r.ok, r.ok ? "" : r.error);
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(r.value)}::jsonb WHERE id = ${cid}`);
      return { uid, cid, phone };
    };
    const view = async (a: { uid: string; cid: string; phone: string }) => {
      const p = await payload(a.phone);
      return { spoken: workerSpeaks(p), engine: p.realtimeProvider, voiceConfig: JSON.stringify((p as { voiceConfig?: unknown }).voiceConfig), choice: await detailChoice(a.uid, a.cid) };
    };
    let twins = 0;
    for (const engine of ENGINES) {
      for (const preferred of ["he", "en", "fr", "es"]) {
        const effective = ["he", "en", "fr"].includes(preferred) ? preferred : "fr";
        const agent = await view(await agentAccount(engine, "fr", preferred));
        // The twin: an ACCOUNT on that language, the same voice without a preferred one.
        const twin = await view(await agentAccount(engine, effective, null));
        const label = `${engine} fr account × agent ${preferred}`;
        assert.deepEqual(agent.spoken, twin.spoken, `${label}: the engine + voice spoken = an account on ${effective}`);
        assert.equal(agent.engine, twin.engine, `${label}: the served engine`);
        assert.equal(agent.voiceConfig, twin.voiceConfig, `${label}: the served voice`);
        assert.equal(agent.engine, speaks(engine, effective) ? engine : "openai", `${label}: the guard's rule for ${effective}`);
        assert.equal(JSON.stringify(agent.choice), JSON.stringify(twin.choice), `${label}: the picker = an account on ${effective}, byte for byte`);
        const ce = engineOfChoice(agent.choice, label);
        assert.equal(ce, agent.spoken.engine, `${label}: the choice's engine = the payload's`);
        samplesOk(agent.choice, ce, effective, label);
        twins++;
      }
    }
    g.__campgateSession = null;
    console.log(`ok: 1b. ${twins} agent-language states: the guard and the picker follow the agent's language exactly as an account on it (es → the account's)`);
  }

  // ── 3. Pick-then-call on Grok + Hebrew ─────────────────────────────────
  {
    const R = id(0xf300);
    const { phone } = await seed(R, "user", "xai", "he");
    const C = id(0xf301);
    const c = await seed(C, "user", "xai", "he");
    const cid = await create(C, c.pid, { voiceId: pickOn("sage", "xai", "he") });
    let picks = 0;
    for (const v of engineVoices("openai").filter((x) => x.available)) {
      // Receptionist, through the real PUT.
      const before = (await dashChoice(R)).options.map((o) => o.id);
      assert.ok(before.includes(v.id), `the picker offers ${v.id}`);
      asOwner(R);
      const put = await dashConfig.PUT(new NextRequest("http://localhost/api/dashboard/config", { method: "PUT", body: JSON.stringify({ voiceConfig: { voiceId: v.id } }), headers: { "content-type": "application/json" } }));
      assert.equal(put.status, 200, `PUT pick ${v.id}: ${await put.clone().text()}`);
      const cfg = (await cfgOf(R))!;
      assert.equal(cfg.realtimeProvider, "xai", "the account's engine is unchanged");
      assert.equal((cfg.voiceConfig as { engine: string }).engine, "xai", "the stored voice keeps the account's engine (never the fallback's)");
      const s = workerSpeaks(await payload(phone));
      assert.deepEqual([s.engine, s.voice], ["openai", v.name], `receptionist pick ${v.id} → the call on OpenAI speaks ${v.name}`);
      assert.equal(((await put.json()) as { voiceChoice: Choice }).voiceChoice.current, v.id, `PUT answer: current reads ${v.id}`);
      assert.equal((await dashChoice(R)).current, v.id, `GET: current reads ${v.id}`);
      // Connector, through the real PATCH.
      const r = await patchConnector({ userId: C, sessionIsAdmin: false, viaAsUserId: false }, cid, { rotateSecret: false, acknowledgeLegacyConversion: false, voiceConfig: { voiceId: v.id } }, check);
      assert.equal(r.status, 200);
      const stored = (await rows<{ v: { engine: string } }>(sql`SELECT voice_config AS v FROM connectors WHERE id = ${cid}`))[0].v;
      assert.equal(stored.engine, "auto", "the connector's stored voice still follows the account");
      const cs = workerSpeaks(await payload(c.phone));
      assert.deepEqual([cs.engine, cs.voice], ["openai", v.name], `connector pick ${v.id} → the call on OpenAI speaks ${v.name}`);
      assert.equal((await detailChoice(C, cid)).current, v.id, `connector: current reads ${v.id}`);
      picks++;
    }
    g.__campgateSession = null;
    console.log(`ok: 3. pick-then-call on Grok + Hebrew: ${picks} OpenAI options × (receptionist PUT + connector PATCH): stored on the account's engine, spoken on OpenAI, read back as current`);
  }

  // ── 4. Fail-open ───────────────────────────────────────────────────────
  {
    const F = id(0xf400);
    await seed(F, "user", "xai", "he");
    choiceEngineDeps.decide = async () => {
      throw new TypeError("mock decision failure");
    };
    try {
      const cfg = (await cfgOf(F))!;
      const today = await voiceChoiceOn(currentInboundVoice(cfg.voiceConfig, cfg), "xai", "he", false);
      for (let i = 0; i < 3; i++) assert.deepEqual(await dashChoice(F), { ...today, speedKind: "steps" }, "the decision throws → today's choice (the account's engine, xai: its speed's word)");
      assert.equal(engineOfChoice(today, "fail-open"), "xai");
    } finally {
      choiceEngineDeps.decide = savedDecide;
      g.__campgateSession = null;
    }
    await new Promise((r) => setTimeout(r, 200));
    const raw = await getSetting(LEDGER_SETTING);
    const keys = raw ? Object.keys(JSON.parse(raw)).filter((x) => x.startsWith("voice_choice_engine_failed:")) : [];
    const delivered = shouldDeliver("warning", new Date());
    assert.deepEqual(keys, delivered ? [voiceChoiceEngineFailedAlertKey(F)] : [], "one ledger entry, for this account only");
    const [{ n: sent }] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = 'admin_alert_sent' AND metadata->>'key' = ${voiceChoiceEngineFailedAlertKey(F)}`);
    assert.equal(sent, delivered ? 1 : 0, "ONE alert for 3 reads (state-based)");
    console.log(`ok: 4. fail-open: 3 reads → today's choice (xai); ${delivered ? "1 alert" : "0 alerts (outside delivery hours), 0 ledger entries"}`);
  }
  console.log("ALL VOICE-PICKER-FALLBACK DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
