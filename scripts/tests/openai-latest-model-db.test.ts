// OpenAI's default model = the supplier's LATEST offered model, on REAL rows
// (a THROWAWAY Postgres, scripts/fixtures/openai-latest-model-seed.sql), the
// real admin route and the REAL buildInboundConfig:
//   1. the admin picker: EVERY option of ADMIN_ENGINE_OPTIONS, saved through
//      PUT /api/admin/configs/[userId] from two starting states (the column
//      default, a pinned gpt-realtime-2.1), makes the call send exactly that
//      model (OpenAI's default = the latest; 2.1 = 2.1; Gemini / Grok = the
//      engine, the OpenAI column untouched);
//   2. fail-open: an unusable catalogue → the call's payload is byte-equal to
//      today's (a catalogue offering the column default), status 200, ONE
//      alert for several calls (injected sink), and the live sink claims ONE
//      ledger slot;
//   3. the view (lib/voice/connector-voice-view.ts loadConnectorVoiceView)
//      names the same model as the call (default account; Grok + he fallback);
//   4. a product override stored as {openai, 'gpt-realtime-2'} (or null)
//      serves the latest; 2.1 / mini kept;
//   5. (2026-12-16, rule (d)) an account STORED on the retiring 'gpt-realtime'
//      (declared test data, inserted here): its call payload AND its greeting
//      render request carry the latest; the admin count still counts it.
// The payload snapshots main vs branch run in scripts/openai-latest-model-db.sh.
// Plain `npm test` skips it. Run it with:  bash scripts/openai-latest-model-db.sh
// Only a 127.0.0.1/localhost URL; mock data only.

import assert from "node:assert/strict";

const url = process.env.OPENAI_LATEST_MODEL_DB_TEST_URL;
if (!url) {
  console.log("skip: OpenAI latest model DB part (no OPENAI_LATEST_MODEL_DB_TEST_URL — see scripts/openai-latest-model-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;

// Nothing leaves the process.
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (s: string) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const ADMIN = id("1ad");
const DEFAULT = id("1a1"); // OpenAI, column default, fr
const GROK_HE = id("1a3"); // Grok, column default, he
const C_DEFAULT = id("1f1"); // a connector of DEFAULT, following the account's voice
const C_GROK_HE = id("1f3"); // a connector of GROK_HE, following the account's voice
const MOCK = "gpt-mock-latest";

type Payload = Record<string, unknown> & { model?: string; realtimeProvider?: string; voiceConfig?: { engine?: string; advanced?: { model?: string | null } } };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { getSetting } = await import("../../lib/settings");
  const { LEDGER_SETTING } = await import("../../lib/alert-ledger");
  const { shouldDeliver } = await import("../../lib/monitoring-rules");
  const { buildInboundConfig, LIVE_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
    const { LEGACY_DEFAULT_OPENAI_MODEL: CLIENT_DEFAULT_MODEL, mockLatestResolver, OPENAI_LATEST_MODEL_ALERT_KEY, setOpenaiCatalogueForTests } = await import("../../lib/openai-latest-model");
  const { ADMIN_ENGINE_OPTIONS } = await import("../../lib/realtime-provider");
  const { engineOptionPatch } = await import("../../components/bricks/voice/voice-admin");
  const { choiceEngineDeps } = await import("../../lib/voice/choice-load");
  const { loadConnectorVoiceView } = await import("../../lib/voice/connector-voice-view");
  const adminRoute = await import("../../app/api/admin/configs/[userId]/route");
  // The view's fail-open alert is never sent from a test.
  choiceEngineDeps.alert = async () => true;

  const mask = (t: string) => t.replace(/"updatedAt":"[^"]+"/g, '"updatedAt":"*"');
  const silent = async () => false;
  const inbound = async (userId: string): Promise<{ status: number; text: string }> => {
    const res = await buildInboundConfig(new URLSearchParams(`userId=${userId}`), { ...LIVE_INBOUND_EFFECTS, alertAdmins: silent, logEvent: async () => {} });
    return { status: res.status, text: mask(await res.text()) };
  };
  const payload = async (userId: string): Promise<Payload> => {
    const r = await inbound(userId);
    assert.equal(r.status, 200, `${userId}: the config builds`);
    return JSON.parse(r.text) as Payload;
  };
  const adm = async (userId: string, body: unknown) => {
    g.__campgateSession = { user: { id: ADMIN } };
    const res = await adminRoute.PUT(
      new NextRequest(`http://localhost/api/admin/configs/${userId}`, { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ userId }) },
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const columnModel = async (userId: string) => {
    const [r] = (await db.execute(sql`SELECT model FROM agent_configs WHERE user_id = ${userId}`)) as unknown as Array<{ model: string }>;
    return r.model;
  };

  // Declared test data: an admin (the admin route's caller) and two connectors
  // following their account's voice (voice_config NULL).
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified) VALUES (${ADMIN}, 'admin@openai21.example.com', 'x', 'admin', true)`);
  await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, primary_language) VALUES (${ADMIN}, 'Mock.', '', 'fr')`);
  await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, voice_config) VALUES
    (${C_DEFAULT}, ${DEFAULT}, 'Mock bot', 'https://agent.example.com/hook', 'voice', NULL),
    (${C_GROK_HE}, ${GROK_HE}, 'Mock bot he', 'https://agent.example.com/hook', 'voice', NULL)`);

  // ── 1. The admin picker: every option sends exactly its model ─────────
  {
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: async () => undefined });
    try {
      const want: Record<string, { engine: string; model: string | null }> = {
        "openai-default": { engine: "openai", model: MOCK },
        "openai-2.1": { engine: "openai", model: "gpt-realtime-2.1" },
        gemini: { engine: "gemini", model: null },
        xai: { engine: "xai", model: null },
      };
      assert.deepEqual(Object.keys(want).sort(), ADMIN_ENGINE_OPTIONS.map((o) => o.id).sort(), "every option is checked");
      let checked = 0;
      for (const start of [CLIENT_DEFAULT_MODEL, "gpt-realtime-2.1"]) {
        for (const o of ADMIN_ENGINE_OPTIONS) {
          // Declared provoked state: the account reset to OpenAI + `start` before each save.
          await db.execute(sql`UPDATE agent_configs SET realtime_provider = NULL, model = ${start}, voice_config = NULL, voice = 'marin' WHERE user_id = ${DEFAULT}`);
          const r = await adm(DEFAULT, { voiceConfig: engineOptionPatch(o.id) });
          assert.equal(r.status, 200, `${o.id} from ${start}: saved (${JSON.stringify(r.body)})`);
          const p = await payload(DEFAULT);
          assert.equal(p.realtimeProvider, want[o.id].engine, `${o.id} from ${start}: the call's engine`);
          if (want[o.id].model) {
            assert.equal(p.model, want[o.id].model, `${o.id} from ${start}: the call's model`);
            assert.equal(p.voiceConfig?.advanced?.model, want[o.id].model, `${o.id} from ${start}: the served voice's model`);
          } else {
            assert.equal(await columnModel(DEFAULT), start, `${o.id} from ${start}: the OpenAI column untouched`);
          }
          if (o.id === "openai-default") assert.equal(await columnModel(DEFAULT), CLIENT_DEFAULT_MODEL, "the default option un-pins (the column marker)");
          checked++;
        }
      }
      assert.equal(checked, ADMIN_ENGINE_OPTIONS.length * 2);
    } finally {
      restore();
      await db.execute(sql`UPDATE agent_configs SET realtime_provider = NULL, model = ${CLIENT_DEFAULT_MODEL}, voice_config = NULL, voice = 'marin' WHERE user_id = ${DEFAULT}`);
    }
  }
  console.log("ok: 1. admin picker: every option, saved through the real route, sends exactly its model");

  // ── 2. Fail-open through the REAL buildInboundConfig ─────────────────
  {
    // Today's model = a catalogue offering the column default.
    let restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(CLIENT_DEFAULT_MODEL), alert: async () => undefined });
    const today = await inbound(DEFAULT);
    const todayHe = await inbound(GROK_HE);
    restore();
    assert.equal(today.status, 200);
    const calls: unknown[] = [];
    restore = setOpenaiCatalogueForTests({
      // tamara-voice's resolveOpenaiModel throwing (no OpenAI model offered), through the seam.
      resolve: () => {
        throw new Error("mock catalogue failure");
      },
      alert: async (a) => void calls.push(a),
    });
    try {
      for (let i = 0; i < 3; i++) {
        assert.deepEqual(await inbound(DEFAULT), today, `call ${i}: today's payload, byte for byte`);
        assert.deepEqual(await inbound(GROK_HE), todayHe, `call ${i}: the fallback on today's model`);
      }
      assert.equal(calls.length, 1, "ONE alert for six calls");
    } finally {
      restore();
    }
    // The live sink (alertAdmins): one ledger slot for several calls.
    restore = setOpenaiCatalogueForTests({
      resolve: () => {
        throw new Error("resolveOpenaiModel: no OpenAI model is offered");
      },
    });
    try {
      for (let i = 0; i < 3; i++) assert.deepEqual(await inbound(DEFAULT), today);
      await new Promise((r) => setTimeout(r, 200)); // the alert is fire-and-forget
      const raw = await getSetting(LEDGER_SETTING);
      const keys = raw ? Object.keys(JSON.parse(raw)).filter((k) => k === OPENAI_LATEST_MODEL_ALERT_KEY) : [];
      // A "warning" waits outside quiet hours (lib/monitoring-rules.ts): no slot claimed then.
      assert.equal(keys.length, shouldDeliver("warning", new Date()) ? 1 : 0, "the live alert claims ONE ledger slot");
    } finally {
      restore();
    }
  }
  console.log("ok: 2. fail-open: today's payload, one alert");

  // ── 3. The view names the call's model ────────────────────────────────
  {
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: async () => undefined });
    try {
      for (const [userId, connectorId, engine] of [
        [DEFAULT, C_DEFAULT, "openai"],
        [GROK_HE, C_GROK_HE, "openai"],
      ] as const) {
        const p = await payload(userId);
        const view = await loadConnectorVoiceView(userId, connectorId, "admin");
        assert.ok(view, `${connectorId}: a view`);
        assert.equal(view.engine, engine, `${userId}: the view's engine`);
        assert.equal(p.realtimeProvider, engine, `${userId}: the call's engine`);
        assert.equal(view.model, MOCK, `${userId}: the view names the latest`);
        assert.equal(p.model, view.model, `${userId}: the call and the view name the same model`);
      }
      // An explicit pin is named as is by both.
      await db.execute(sql`UPDATE agent_configs SET model = 'gpt-realtime-mini' WHERE user_id = ${DEFAULT}`);
      const p = await payload(DEFAULT);
      const view = await loadConnectorVoiceView(DEFAULT, C_DEFAULT, "admin");
      assert.equal(p.model, "gpt-realtime-mini");
      assert.equal(view?.model, "gpt-realtime-mini");
    } finally {
      restore();
      await db.execute(sql`UPDATE agent_configs SET model = ${CLIENT_DEFAULT_MODEL} WHERE user_id = ${DEFAULT}`);
    }
  }
  console.log("ok: 3. the view names the same model as the call");

  // ── 4. Product overrides: {openai, 'gpt-realtime-2'} = the default ──────
  {
    const { noEngineOverrides } = await import("../../lib/engine-override");
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: async () => undefined });
    try {
      for (const [model, want] of [[CLIENT_DEFAULT_MODEL, MOCK], [null, MOCK], ["gpt-realtime-2.1", "gpt-realtime-2.1"], ["gpt-realtime-mini", "gpt-realtime-mini"]] as const) {
        const engineDeps = {
          overrides: async () => ({ ...noEngineOverrides(), reception: { engine: "openai" as const, model } }),
          entitled: async () => ["reception" as const],
        };
        const res = await buildInboundConfig(new URLSearchParams(`userId=${DEFAULT}`), { ...LIVE_INBOUND_EFFECTS, alertAdmins: silent, logEvent: async () => {}, engineDeps });
        assert.equal(res.status, 200);
        const p = JSON.parse(await res.text()) as Payload;
        assert.equal(p.realtimeProvider, "openai");
        assert.equal(p.model, want, `override {openai, ${model}} → ${want}`);
        assert.equal(p.voiceConfig?.advanced?.model, want);
      }
    } finally {
      restore();
    }
  }
  console.log("ok: 4. a product override {openai, gpt-realtime-2} serves the latest; any other id kept");

  // ── 5. A stored retiring id (rule (d)): call + greeting on the latest, still counted ──
  {
    const { agentConfigs } = await import("../../lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const { countRetiringModelAccounts } = await import("../../lib/admin/voice-counts");
    const { openerDeps, resolveOpenerAudio } = await import("../../lib/greeting-opener");
    const { latestOpenaiModel } = await import("../../lib/openai-latest-model");
    const RET = id("1a7");
    const RETIRING = "gpt-realtime"; // listed, shutdown 2027-01-20
    const countBefore = await countRetiringModelAccounts();
    // Declared test data: one account stored on the retiring id.
    await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, subscription_plan, email_verified) VALUES (${RET}, 'retiring@openai21.example.com', 'x', 'Mock Retiring', 'premium', true)`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, model) VALUES (${RET}, 'Tu es Mia, réceptionniste mock.', 'Bonjour !', 'Mia', 'marin', 'fr', ${RETIRING})`);
    assert.equal(await columnModel(RET), RETIRING, "sensor: the row is stored on the retiring id");
    assert.equal(await countRetiringModelAccounts(), countBefore + 1, "the admin count still counts the STORED retiring account");
    const greetingModel = async (): Promise<string> => {
      const [cfg] = await db.select().from(agentConfigs).where(eq(agentConfigs.userId, RET)).limit(1);
      const saved = { ...openerDeps };
      const renders: string[] = [];
      openerDeps.get = async () => null;
      openerDeps.put = async () => {};
      openerDeps.render = async (o) => {
        renders.push(o.model);
        return { pcm: Buffer.alloc(2), sampleRate: 24000 } as never;
      };
      openerDeps.renderFailed = async () => {};
      try {
        const r = await resolveOpenerAudio({ config: cfg, userId: RET, text: "Bonjour !", language: "fr" });
        await r.pending;
      } finally {
        Object.assign(openerDeps, saved);
      }
      assert.equal(renders.length, 1, "sensor: one render requested on a miss");
      return renders[0];
    };
    // The real catalogue, then a mock latest.
    // Each catalogue is installed lazily, inside its own iteration.
    for (const [label, want, install] of [
      ["real catalogue", latestOpenaiModel(), () => () => {}],
      ["mock latest", MOCK, () => setOpenaiCatalogueForTests({ resolve: mockLatestResolver(MOCK), alert: async () => undefined })],
    ] as const) {
      const restore = install();
      try {
        const p = await payload(RET);
        assert.equal(p.realtimeProvider, "openai", `${label}: OpenAI`);
        assert.equal(p.model, want, `${label}: the call's model = the latest, never gpt-realtime`);
        assert.equal(p.voiceConfig?.advanced?.model, want, `${label}: the served voice's model`);
        assert.equal(await greetingModel(), want, `${label}: the greeting render = the call's model`);
      } finally {
        restore();
      }
    }
    assert.equal(await columnModel(RET), RETIRING, "the stored row is never rewritten (no data step)");
  }
  console.log("ok: 5. a stored gpt-realtime account: call + greeting on the latest, still counted, row untouched");
  console.log("ALL OPENAI-LATEST-MODEL DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
