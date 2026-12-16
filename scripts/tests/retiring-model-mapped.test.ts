// A STORED OpenAI realtime id on the retiring list (lib/openai-retiring-models.ts)
// is MAPPED to the latest offered model at read time, on every path a stored
// model reaches a payload (VP 2026-12-16, lib/openai-latest-model.ts rule (d)):
//   1. the rule: a stored 'gpt-realtime' / 'gpt-realtime-2' → the latest; a
//      non-listed explicit id kept exactly; null → the latest (unchanged); a
//      listed TTS / transcription id is never rewritten; the env model too;
//   2. the inbound call payload (the composition of
//      lib/agent/session-config/inbound.ts: today's voice → the engine
//      decision → the language guard → toEngineSettings), the voice picker
//      (inboundCallVoice) and the agent contract (agentFromReceptionist);
//   3. the live / mic test (a tested connector voice in the connector slot,
//      the reception draft row) and a product override {openai, retiring};
//   4. sales (campaign / outbound test): a retiring override / fallback → the latest;
//   5. the greeting render request (resolveOpenerAudio, switch off AND on)
//      carries the SAME model as the call;
//   6. FROZEN CLOCK (test only): every output above is identical before and
//      after the shutdown dates (no date in prod code), the clock control moves;
//   7. the admin count still counts the stored retiring id (presence).
// Mock data only; no DB, no network, no real render.
// Run with:  npx tsx scripts/tests/retiring-model-mapped.test.ts

import assert from "node:assert/strict";
import net from "node:net";
import type { EngineForCall } from "../../lib/engine-override";
import type { InboundCallConfig } from "../../lib/voice/inbound-call-voice";
import type { Voice } from "../../lib/voice/contract";

// NETWORK BLOCKED before any module is imported (standing rule): fetch and raw
// sockets throw AND are recorded; the suite FAILS on any attempt (checked at the end).
const netAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  netAttempts.push(`fetch ${String(input)}`);
  throw new Error("test: no network");
}) as typeof fetch;
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...a: unknown[]) {
  netAttempts.push(`socket ${JSON.stringify(a[0])}`);
  throw new Error("test: no network");
} as typeof realConnect;

// Everything runs inside suite(): the modules are imported only AFTER the network block.
async function suite() {
  // The modules under test, imported only AFTER the network block.
  const { offeredModels } = await import("tamara-voice/catalogue");
  const { agentFromReceptionist } = await import("../../lib/agent/adapters");
  const { countedRetiringModelIds } =
    await import("../../lib/admin/voice-counts");
  const { DEFAULT_ENGINE_LANGUAGES } =
    await import("../../lib/engine-languages");
  const { guardCallLanguageSafely } =
    await import("../../lib/engine-language-guard-load");
  const { openerDeps, resolveOpenerAudio } =
    await import("../../lib/greeting-opener");
  const {
    envOrDefaultOpenaiModel,
    latestOpenaiModel,
    mockLatestResolver,
    openaiRetiringMappedVoice,
    openaiServedVoice,
    servedAsLatestOpenaiModel,
    servedModelOn,
    servedOpenaiModel,
    setOpenaiCatalogueForTests,
  } = await import("../../lib/openai-latest-model");
  const {
    isRetiringOpenaiModel,
    isRetiringRealtimeOpenaiModel,
    RETIRING_OPENAI_MODELS,
    retiredOn,
  } = await import("../../lib/openai-retiring-models");
  const { fromInboundColumns } = await import("../../lib/voice/adapters");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { toEngineSettings } = await import("../../lib/voice/engine");
  const {
    inboundCallLanguage,
    inboundCallVoice,
    inboundDecidedVoice,
    inboundFallbackRemap,
    inboundOpenaiModel,
    inboundTodayModel,
    inboundTodayVoice,
  } = await import("../../lib/voice/inbound-call-voice");
  const { voiceOnEngine } = await import("../../lib/voice/override-voice");
  const { receptionistVoiceOnFallback } =
    await import("../../lib/voice/language-fallback-voice");
  const { receptionistOpenerVoice } =
    await import("../../lib/voice/reception-stored-voice");
  const { outboundModel, servedOutboundVoice } =
    await import("../../lib/voice/serve");

  const UID = "00000000-0000-4000-8000-00000000f501";
  const RETIRING = "gpt-realtime"; // shutdown 2027-01-20 (the table)
  const MARKER = "gpt-realtime-2"; // the column default, also listed (2027-06-01)
  const EXPLICIT = "gpt-realtime-mini"; // a non-listed explicit admin choice
  const TTS = "gpt-4o-mini-tts"; // a listed TTS id: never a realtime model
  const NO_OVERRIDE: EngineForCall = {
    apply: false,
    engine: "openai",
    model: MARKER,
    servedModel: MARKER,
    source: "default",
  };
  const silent = async () => true;

  type Row = InboundCallConfig & {
    id: string;
    userId: string;
    voice: string;
    model: string;
    voiceConfig: unknown;
  };
  const row = (model: string, over: Partial<Row> = {}): Row => ({
    id: "00000000-0000-4000-8000-00000000f5a1",
    userId: UID,
    voice: "marin",
    model,
    speed: 1,
    realtimeProvider: null,
    voiceProfile: null,
    noiseReductionLevel: 8,
    primaryLanguage: "fr",
    voiceConfig: null,
    ...over,
  });

  /** Runs `fn` under `env`; an async `fn` keeps the env until its promise settles. */
  function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
    const prev: Record<string, string | undefined> = {};
    for (const k of Object.keys(env)) {
      prev[k] = process.env[k];
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
    const restore = () => {
      for (const k of Object.keys(prev)) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
    };
    let out: T;
    try {
      out = fn();
    } catch (e) {
      restore();
      throw e;
    }
    if (out instanceof Promise) return out.finally(restore) as T;
    restore();
    return out;
  }

  /** The inbound payload's model, built EXACTLY as lib/agent/session-config/inbound.ts builds it. */
  async function inboundPayloadModel(
    cfg: Row,
    connectorVoice: Voice | null = null,
    decision: EngineForCall = NO_OVERRIDE,
  ) {
    const todayVoice = inboundTodayVoice(cfg, connectorVoice);
    const decidedVoice = inboundDecidedVoice(todayVoice, decision);
    const { voice: voiceConfig } = await guardCallLanguageSafely({
      path: "inbound",
      userId: UID,
      voice: decidedVoice,
      language: inboundCallLanguage(cfg, null),
      openaiModel: inboundOpenaiModel(cfg),
      alert: silent,
      deps: { languages: async () => DEFAULT_ENGINE_LANGUAGES },
      remap: inboundFallbackRemap(cfg, connectorVoice, decidedVoice),
    });
    const engine = toEngineSettings(voiceConfig, {
      defaultModel: inboundTodayModel(cfg),
    });
    return { model: engine.model, voiceModel: voiceConfig.advanced.model };
  }

  /** The campaign / outbound-test payload's model, built as lib/agent/session-config/campaign.ts builds it. */
  async function salesPayloadModel(
    path: "campaign" | "outbound_test",
    decision: EngineForCall | null,
  ) {
    const todayVoice = servedOutboundVoice({
      voice: "sage",
      personality: null,
      noiseReductionLevel: 6,
    });
    const decidedVoice = decision?.apply
      ? voiceOnEngine(todayVoice, decision)
      : todayVoice;
    const { voice: voiceConfig } = await guardCallLanguageSafely({
      path,
      userId: UID,
      voice: decidedVoice,
      language: "fr",
      openaiModel: outboundModel(),
      alert: silent,
      deps: { languages: async () => DEFAULT_ENGINE_LANGUAGES },
      remap: (fb) => receptionistVoiceOnFallback(decidedVoice, fb),
    });
    return toEngineSettings(voiceConfig, { defaultModel: outboundModel() })
      .model;
  }

  /** The agent contract's voice model (lib/agent/adapters.ts). */
  function agentModel(cfg: Row): string | null {
    return agentFromReceptionist({
      ...cfg,
      agentName: "Mia",
      greetingInstructions: "Bonjour !",
      aiDisclosureEnabled: true,
      aiDisclosureText: "",
      personaConfig: null,
      instructions: "Mock.",
      business: null,
      knowledge: null,
      ownerWhatsapp: null,
      transferNumber: null,
      reminderEnabled: false,
      ownerDigestEnabled: true,
      forwardingVerifiedAt: null,
    } as never).voice.advanced.model;
  }

  /** The greeting render request's model (resolveOpenerAudio, fakes: a miss, a recorded render, never a real one). */
  async function greetingRenderModel(cfg: Row): Promise<string> {
    const saved = { ...openerDeps };
    const renders: Array<{ model: string }> = [];
    openerDeps.get = async () => null;
    openerDeps.put = async () => {};
    openerDeps.render = async (o) => {
      renders.push({ model: o.model });
      return { pcm: Buffer.alloc(2), sampleRate: 24000 } as never;
    };
    openerDeps.renderFailed = async () => {};
    try {
      const r = await resolveOpenerAudio({
        config: cfg,
        userId: UID,
        text: "Bonjour, ici Mia.",
        language: "fr",
      });
      await r.pending;
    } finally {
      Object.assign(openerDeps, saved);
    }
    assert.equal(renders.length, 1, "sensor: one render requested on a miss");
    return renders[0].model;
  }

  /** Every output this suite checks, in one object (the frozen-clock comparison). */
  async function snapshot() {
    const out: Record<string, unknown> = {};
    for (const stored of [RETIRING, MARKER, EXPLICIT, ""]) {
      const cfg = row(stored);
      out[`served ${stored}`] = servedOpenaiModel(stored);
      out[`inbound ${stored}`] = await inboundPayloadModel(cfg);
      out[`picker ${stored}`] = inboundCallVoice({
        config: cfg,
        connectorVoice: null,
        decision: NO_OVERRIDE,
        languages: DEFAULT_ENGINE_LANGUAGES,
      }).voice.advanced.model;
      out[`agent ${stored}`] = agentModel(cfg);
      out[`greeting off ${stored}`] = await withEnv(
        { RECEPTION_STORED_VOICE: undefined },
        () => greetingRenderModel(cfg),
      );
      out[`greeting on ${stored}`] = await withEnv(
        { RECEPTION_STORED_VOICE: "on" },
        () => greetingRenderModel(storedRow(stored)),
      );
    }
    out.served_null = servedOpenaiModel(null);
    out.tts = servedOpenaiModel(TTS);
    out.campaign = await salesPayloadModel("campaign", overrideTo(RETIRING));
    out.env = withEnv({ REALTIME_MODEL: RETIRING }, () =>
      envOrDefaultOpenaiModel(),
    );
    return out;
  }

  /** A row whose STORED voice (RECEPTION_STORED_VOICE=on) names `model` (voice cedar ≠ the column: the stored read is used). */
  const storedRow = (model: string) => {
    const base = row(MARKER);
    return row(MARKER, {
      voiceConfig: JSON.parse(
        JSON.stringify({
          ...fromInboundColumns(base),
          voiceId: "cedar",
          advanced: {
            ...fromInboundColumns(base).advanced,
            model: model || null,
          },
        }),
      ),
    });
  };

  const overrideTo = (model: string): EngineForCall => ({
    apply: true,
    engine: "openai",
    model,
    servedModel: model,
    source: "product",
  });

  async function main() {
    // Sensor: the network block records and refuses a planted attempt (then cleared).
    await assert.rejects(fetch("http://blocked.example.test/x"));
    assert.deepEqual(
      netAttempts.splice(0),
      ["fetch http://blocked.example.test/x"],
      "sensor: a fetch attempt is caught",
    );
    // The real catalogue's latest (read, never typed): the brief's 2.1 today.
    const LATEST = latestOpenaiModel();
    assert.equal(LATEST, offeredModels("openai")[0]);
    assert.ok(
      !isRetiringOpenaiModel(LATEST),
      "the latest is not on the retiring list",
    );
    delete process.env.REALTIME_MODEL;
    delete process.env.RECEPTION_STORED_VOICE;

    // ── 1. The rule ───────────────────────────────────────────────────────
    assert.equal(
      servedOpenaiModel(RETIRING),
      LATEST,
      "stored gpt-realtime → the latest",
    );
    assert.equal(
      servedOpenaiModel(MARKER),
      LATEST,
      "stored gpt-realtime-2 → the latest",
    );
    assert.equal(
      servedOpenaiModel(null),
      LATEST,
      "null → the latest (unchanged)",
    );
    assert.equal(
      servedOpenaiModel(EXPLICIT),
      EXPLICIT,
      "a non-listed explicit id kept exactly",
    );
    assert.equal(
      servedOpenaiModel(` ${RETIRING}`),
      ` ${RETIRING}`,
      "exact match only (as isRetiringOpenaiModel): a padded id is not listed",
    );
    for (const m of RETIRING_OPENAI_MODELS) {
      if (m.kind === "realtime")
        assert.equal(
          servedOpenaiModel(m.id),
          LATEST,
          `${m.id} (realtime) → the latest`,
        );
      else
        assert.equal(
          servedOpenaiModel(m.id),
          m.id,
          `${m.id} (${m.kind}) is never a session model: passed through, not rewritten`,
        );
      assert.equal(isRetiringRealtimeOpenaiModel(m.id), m.kind === "realtime");
    }
    assert.deepEqual(
      RETIRING_OPENAI_MODELS.filter((m) => m.kind === "realtime")
        .map((m) => m.id)
        .sort(),
      [RETIRING, MARKER].sort(),
      "the realtime rows",
    );
    assert.equal(isRetiringRealtimeOpenaiModel(TTS), false);
    assert.equal(servedAsLatestOpenaiModel(RETIRING), true);
    assert.equal(servedAsLatestOpenaiModel(EXPLICIT), false);
    assert.equal(servedModelOn("openai", RETIRING), LATEST);
    assert.equal(
      servedModelOn("xai", RETIRING),
      RETIRING,
      "another engine: today's bytes",
    );
    const onOpenai = (
      model: string | null,
      engine: Voice["engine"] = "auto",
    ): Voice => ({
      ...DEFAULT_VOICE,
      engine,
      advanced: { ...DEFAULT_VOICE.advanced, model },
    });
    assert.equal(openaiServedVoice(onOpenai(RETIRING)).advanced.model, LATEST);
    const keep = onOpenai(EXPLICIT);
    assert.equal(openaiServedVoice(keep), keep, "explicit: the same object");
    const gem = onOpenai(RETIRING, "gemini");
    assert.equal(openaiServedVoice(gem), gem, "Gemini: the same object");
    assert.equal(
      openaiRetiringMappedVoice(onOpenai(MARKER)).advanced.model,
      LATEST,
      "sales: a listed marker → the latest",
    );
    const salesNull = onOpenai(null);
    assert.equal(
      openaiRetiringMappedVoice(salesNull),
      salesNull,
      "sales: a non-listed model (null) untouched (sales keep their own default rule)",
    );
    // The env model.
    withEnv({ REALTIME_MODEL: RETIRING }, () =>
      assert.equal(
        envOrDefaultOpenaiModel(),
        LATEST,
        "env gpt-realtime → the latest",
      ),
    );
    withEnv({ REALTIME_MODEL: EXPLICIT }, () =>
      assert.equal(envOrDefaultOpenaiModel(), EXPLICIT, "env explicit kept"),
    );
    withEnv({ REALTIME_MODEL: undefined }, () =>
      assert.equal(
        envOrDefaultOpenaiModel(),
        LATEST,
        "env unset → the latest (unchanged)",
      ),
    );
    // Fail-open: the resolver throws → today's value (the stored id), never a throw.
    {
      const alerts: unknown[] = [];
      const restore = setOpenaiCatalogueForTests({
        resolve: () => {
          throw new Error("mock catalogue failure");
        },
        alert: async (a) => void alerts.push(a),
      });
      try {
        assert.equal(
          servedOpenaiModel(RETIRING),
          RETIRING,
          "fail-open: today's value",
        );
        assert.equal(
          openaiServedVoice(onOpenai(RETIRING)).advanced.model,
          RETIRING,
        );
        assert.equal(
          servedOpenaiModel(null),
          MARKER,
          "fail-open default: the legacy column default (unchanged)",
        );
        assert.equal(alerts.length, 1, "one deduplicated alert");
      } finally {
        restore();
      }
    }
    // A mock latest through the seam (the mapping is ours, not the resolver's).
    {
      const restore = setOpenaiCatalogueForTests({
        resolve: mockLatestResolver("gpt-mock-latest"),
        alert: async () => undefined,
      });
      try {
        assert.equal(servedOpenaiModel(RETIRING), "gpt-mock-latest");
        assert.equal(servedOpenaiModel(EXPLICIT), EXPLICIT);
      } finally {
        restore();
      }
    }
    console.log(
      "ok: 1. the rule: retiring realtime ids → the latest, explicit kept, null → latest, TTS / transcription never rewritten, env too, fail-open",
    );

    // ── 2. Inbound payload, picker, agent contract ────────────────────────
    for (const [stored, want] of [
      [RETIRING, LATEST],
      [MARKER, LATEST],
      [EXPLICIT, EXPLICIT],
      ["", LATEST],
    ] as const) {
      const cfg = row(stored);
      const p = await inboundPayloadModel(cfg);
      assert.deepEqual(
        p,
        { model: want, voiceModel: want },
        `inbound payload, stored ${JSON.stringify(stored)}`,
      );
      assert.equal(
        inboundCallVoice({
          config: cfg,
          connectorVoice: null,
          decision: NO_OVERRIDE,
          languages: DEFAULT_ENGINE_LANGUAGES,
        }).voice.advanced.model,
        want,
        `picker ${stored}`,
      );
      assert.equal(agentModel(cfg), want, `agent contract ${stored}`);
    }
    console.log(
      "ok: 2. inbound payload / picker / agent contract: gpt-realtime and gpt-realtime-2 → the latest, explicit kept, empty → the latest",
    );

    // ── 3. Live / mic test, product override ──────────────────────────────
    {
      // Mic test of a connector: the tested voice takes the connector slot (inbound.ts connectorVoice = testVoice.v1).
      const tested = onOpenai(RETIRING, "openai");
      assert.equal(
        (await inboundPayloadModel(row(EXPLICIT), tested)).model,
        LATEST,
        "mic test: a tested voice naming gpt-realtime → the latest",
      );
      assert.equal(
        (await inboundPayloadModel(row(EXPLICIT), onOpenai(EXPLICIT, "openai")))
          .model,
        EXPLICIT,
        "mic test: an explicit tested model kept",
      );
      // A connector following the account (model null) on a gpt-realtime account.
      assert.equal(
        (await inboundPayloadModel(row(RETIRING), onOpenai(null, "auto")))
          .model,
        LATEST,
        "connector following a gpt-realtime account → the latest",
      );
      // The reception draft test: the draft row (the stored columns) is the voice row.
      assert.equal(
        (await inboundPayloadModel(row(RETIRING, { voice: "cedar" }))).model,
        LATEST,
        "reception draft on a gpt-realtime row → the latest",
      );
      // A product override stored as {openai, 'gpt-realtime'}.
      assert.equal(
        (await inboundPayloadModel(row(MARKER), null, overrideTo(RETIRING)))
          .model,
        LATEST,
        "override {openai, gpt-realtime} → the latest",
      );
      assert.equal(
        (await inboundPayloadModel(row(MARKER), null, overrideTo(EXPLICIT)))
          .model,
        EXPLICIT,
        "override {openai, explicit} kept",
      );
    }
    console.log(
      "ok: 3. live / mic test, reception draft, product override: retiring → the latest, explicit kept",
    );

    // ── 4. Sales ──────────────────────────────────────────────────────────
    for (const path of ["campaign", "outbound_test"] as const) {
      assert.equal(
        await salesPayloadModel(path, null),
        LATEST,
        `${path}: no override → the env default (the latest)`,
      );
      assert.equal(
        await salesPayloadModel(path, overrideTo(RETIRING)),
        LATEST,
        `${path}: override gpt-realtime → the latest`,
      );
      assert.equal(
        await salesPayloadModel(path, overrideTo(MARKER)),
        LATEST,
        `${path}: override gpt-realtime-2 → the latest`,
      );
      assert.equal(
        await salesPayloadModel(path, overrideTo(EXPLICIT)),
        EXPLICIT,
        `${path}: explicit override kept`,
      );
      await withEnv({ REALTIME_MODEL: RETIRING }, async () =>
        assert.equal(
          await salesPayloadModel(path, null),
          LATEST,
          `${path}: env gpt-realtime → the latest`,
        ),
      );
    }
    console.log(
      "ok: 4. sales: a retiring override / env → the latest, explicit kept",
    );

    // ── 5. The greeting render = the call's model ─────────────────────────
    for (const [stored, want] of [
      [RETIRING, LATEST],
      [MARKER, LATEST],
      [EXPLICIT, EXPLICIT],
    ] as const) {
      const cfg = row(stored);
      const off = await withEnv({ RECEPTION_STORED_VOICE: undefined }, () =>
        greetingRenderModel(cfg),
      );
      assert.equal(off, want, `greeting (switch off), stored ${stored}`);
      assert.equal(
        off,
        (await inboundPayloadModel(cfg)).model,
        `greeting = the call's model (${stored})`,
      );
      assert.equal(
        withEnv({ RECEPTION_STORED_VOICE: undefined }, () =>
          receptionistOpenerVoice(cfg),
        ).model,
        want,
      );
      // Switch on: the stored voice's own model (cedar proves the stored read is the one used).
      const sRow = storedRow(stored);
      const on = withEnv({ RECEPTION_STORED_VOICE: "on" }, () =>
        receptionistOpenerVoice(sRow),
      );
      assert.equal(on.voice, "cedar", "sensor: the stored voice is read");
      assert.equal(
        on.model,
        want,
        `opener (switch on), stored voice model ${stored}`,
      );
      assert.equal(
        await withEnv({ RECEPTION_STORED_VOICE: "on" }, () =>
          greetingRenderModel(sRow),
        ),
        want,
        `greeting render (switch on) ${stored}`,
      );
    }
    console.log(
      "ok: 5. the greeting render requests the call's served model (off and on)",
    );

    // ── 6. Frozen clock: no date in prod code ─────────────────────────────
    {
      const before = await snapshot();
      const RealDate = Date;
      const controlBefore = retiredOn(new Date());
      for (const frozenIso of [
        "2027-01-21T12:00:00Z",
        "2027-07-01T00:00:00Z",
      ]) {
        const FROZEN = RealDate.parse(frozenIso);
        class FrozenDate extends RealDate {
          constructor(...a: unknown[]) {
            if (a.length === 0) super(FROZEN);
            else super(...(a as [string]));
          }
          static now() {
            return FROZEN;
          }
        }
        globalThis.Date = FrozenDate as DateConstructor;
        try {
          // Control: the clock IS frozen past gpt-realtime's shutdown (a test helper reads it).
          assert.equal(Date.now(), FROZEN);
          assert.ok(
            retiredOn(new Date()).includes(RETIRING),
            `control ${frozenIso}: gpt-realtime retired on the frozen clock`,
          );
          assert.notDeepEqual(
            retiredOn(new Date()),
            controlBefore,
            "control: the clock moved the dated view",
          );
          assert.deepEqual(
            await snapshot(),
            before,
            `${frozenIso}: every output identical (listed = mapped, no date)`,
          );
        } finally {
          globalThis.Date = RealDate;
        }
      }
      assert.equal(
        before["inbound gpt-realtime"] &&
          (before["inbound gpt-realtime"] as { model: string }).model,
        LATEST,
        "the snapshot holds the mapped value",
      );
    }
    console.log(
      "ok: 6. frozen clock past 2027-01-20 / 2027-06-01: the same outputs, the dated control moves",
    );

    // ── 7. The admin count (presence) ─────────────────────────────────────
    {
      const ids = countedRetiringModelIds();
      assert.ok(
        ids.includes(RETIRING),
        "a stored gpt-realtime account is still counted (stored data not « fixed »)",
      );
      assert.ok(
        !ids.includes(MARKER),
        "the column default marker stays uncounted (unchanged)",
      );
    }
    console.log("ok: 7. the admin count still counts the stored retiring id");

    // ── 8. The guard decides on SERVED models (rule (d) BEFORE the guard): its choice is final ──
    {
      // Only the RETIRING gpt-realtime-2 speaks French; the latest does not.
      const onlyRetiringFr = (gem: string[]) => ({
        ...DEFAULT_ENGINE_LANGUAGES,
        openai: { "*": ["en", "he"], [MARKER]: ["fr", "en", "he"] },
        gemini: { "*": gem },
        xai: { "*": ["en"] },
      });
      const guarded = async (
        path: "inbound" | "campaign" | "outbound_test",
        languages: ReturnType<typeof onlyRetiringFr>,
      ) => {
        const cfg = row(MARKER);
        const voice =
          path === "inbound"
            ? inboundTodayVoice(cfg, null)
            : servedOutboundVoice({
                voice: "sage",
                personality: null,
                noiseReductionLevel: 6,
              });
        const r = await guardCallLanguageSafely({
          path,
          userId: UID,
          voice,
          language: "fr",
          openaiModel:
            path === "inbound" ? inboundOpenaiModel(cfg) : outboundModel(),
          alert: silent,
          deps: { languages: async () => languages },
          remap:
            path === "inbound"
              ? inboundFallbackRemap(cfg, null, voice)
              : (fb) => receptionistVoiceOnFallback(voice, fb),
        });
        return {
          kind: r.guard.kind,
          pick:
            r.guard.kind === "fallback"
              ? [r.guard.engine, r.guard.model]
              : null,
          engine: r.voice.engine,
          model: r.voice.advanced.model,
        };
      };
      // Inbound: the next option after OpenAI = Gemini (it speaks French), never the retiring id.
      const inb = await guarded("inbound", onlyRetiringFr(["fr", "en"]));
      assert.equal(inb.kind, "fallback");
      assert.deepEqual(
        inb.pick?.[0],
        "gemini",
        "inbound: the guard's next option = Gemini",
      );
      assert.equal(
        inb.engine,
        "gemini",
        "inbound: served on Gemini (the guard's choice, final)",
      );
      // (A Gemini-served voice keeps its legacy `model` leaf: today's bytes, never sent to OpenAI.)
      // Inbound, no other engine speaks it: none → today's engine on the latest (never the retiring id).
      const inbNone = await guarded("inbound", onlyRetiringFr(["en"]));
      assert.deepEqual(
        [inbNone.kind, inbNone.model],
        ["none", LATEST],
        "inbound: none → the latest, not the retiring id",
      );
      // Sales (OpenAI only): none → today's voice on the latest + the alert path (never the retiring id).
      for (const path of ["campaign", "outbound_test"] as const) {
        const g = await guarded(path, onlyRetiringFr(["fr", "en"]));
        assert.deepEqual(
          [g.kind, g.model],
          ["none", LATEST],
          `${path}: only a retiring model speaks French → none, the latest`,
        );
      }
      // Control: a NON-retiring French-capable OpenAI model is still picked (the guard's fallback unchanged).
      await withEnv({ REALTIME_MODEL: EXPLICIT }, async () => {
        const table = {
          ...DEFAULT_ENGINE_LANGUAGES,
          openai: { "*": ["en"], [LATEST]: ["fr", "en"] },
          gemini: { "*": ["en"] },
          xai: { "*": ["en"] },
        };
        for (const path of ["campaign", "outbound_test"] as const) {
          const g = await guarded(
            path,
            table as ReturnType<typeof onlyRetiringFr>,
          );
          assert.deepEqual(
            [g.kind, g.pick, g.model],
            ["fallback", ["openai", LATEST], LATEST],
            `${path}: env lacks French, the latest has it → picked, served as chosen`,
          );
        }
      });
    }
    console.log(
      "ok: 8. the guard decides on served models: a retiring id is never its pick (inbound → Gemini / none, sales → none), its choice is final",
    );
    assert.deepEqual(netAttempts, [], "no network attempt");
    console.log("ALL RETIRING-MODEL-MAPPED TESTS PASSED");
  }

  await main();
}

suite().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
