// A GPT-Live model id is NEVER sent to OpenAI, nor shown as the model of a
// call that is not served GPT-Live (lib/gpt-live.ts):
//   A. the call path (the connector route's steps from the stored row, as
//      lib/agent/session-config/inbound.ts runs them): a vox connector stored
//      {engine "openai_live", advanced.model "gpt-live-1.1"} (v1 and v2);
//      every case GPT-Live is NOT served (switch off, Hebrew, the
//      engine moved by an override; a microphone test alike) → the OpenAI model, byte for
//      byte what an "openai" connector with no model gets; served (switch on,
//      fr / en) → "openai_live" with that same OpenAI model as the worker's
//      failover (the worker runs its own GPT-Live model: GPT_LIVE_MODEL /
//      DEFAULT_GPT_LIVE_MODEL, never the payload's);
//   B. the account route: a GPT-Live id in the model column (an admin's free
//      text), the account on GPT-Live or OpenAI → never sent;
//   C. the guard: over every case of A and B, no payload pairs a provider
//      with a GPT-Live model id;
//   D. the « Voix et style » view of that connector: the top-level model and
//      the per-language served model name the OpenAI model unless the call
//      is served GPT-Live (switch on, fr / en), then GPT-Live's.
// The network is blocked BEFORE any import (a fetch / socket attempt fails
// the test). Mock data only, no DB, no provider.
// Run with:  npx tsx scripts/tests/gpt-live-model-fallback.test.ts

import assert from "node:assert/strict";
import net from "node:net";

const netAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  netAttempts.push(`fetch ${String(input)}`);
  throw new Error("network blocked in this test");
}) as typeof fetch;
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args: unknown[]) {
  netAttempts.push(`socket ${JSON.stringify(args[0])}`);
  throw new Error("network blocked in this test");
} as typeof realConnect;

async function main() {
  const { inboundCallLanguages, inboundServedEngine, inboundServedVoice } = await import("../../lib/agent/inbound-served-engine");
  const { connectorServing } = await import("../../lib/connectors/route");
  const { DEFAULT_ENGINE_LANGUAGES, defaultEngineLanguages } = await import("../../lib/engine-languages");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  const { GPT_LIVE, GPT_LIVE_MODEL, isGptLiveModel } = await import("../../lib/gpt-live");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { voiceModule, setVoiceContractFallbackSink } = await import("../../lib/voice/read");
  const { choiceEngineDeps } = await import("../../lib/voice/choice-load");
  const { connectorVoiceViewDeps, loadConnectorVoiceView } = await import("../../lib/voice/connector-voice-view");
  type DecideDeps = import("../../lib/engine-override-load").DecideDeps;
  type EngineOverrides = import("../../lib/engine-override").EngineOverrides;
  type AccountConfig = import("../../lib/tenant").ResolvedTenant["config"];
  type Voice = import("../../lib/voice/contract").Voice;

  setVoiceContractFallbackSink(() => {});
  let groups = 0;
  const ok = (m: string) => {
    groups++;
    console.log(`  ok - ${m}`);
  };
  assert.equal(GPT_LIVE_MODEL, "gpt-live-1.1", "the catalogue's GPT-Live id");
  assert.ok(isGptLiveModel(GPT_LIVE_MODEL) && !isGptLiveModel("gpt-realtime-2.1") && !isGptLiveModel(null), "isGptLiveModel");

  const USER = "00000000-0000-4000-8000-0000000000c9";
  const CONNECTOR = "00000000-0000-4000-8000-0000000000e2";
  const account = (realtimeProvider: string | null, primaryLanguage: string, model: string | null = "gpt-realtime-2"): AccountConfig =>
    ({
      userId: USER,
      voice: "marin",
      model,
      speed: 1,
      realtimeProvider,
      voiceProfile: null,
      noiseReductionLevel: null,
      primaryLanguage,
      personaConfig: null,
      voiceConfig: null,
    }) as unknown as AccountConfig;
  const depsWith = (o: Partial<EngineOverrides> = {}): DecideDeps => ({
    overrides: async () => ({ ...noEngineOverrides(), ...o }),
    entitled: async () => ["reception"],
    languages: async () => DEFAULT_ENGINE_LANGUAGES,
    clientSalesOverride: async () => null,
  });

  const v1Of = (engine: Voice["engine"], model: string | null) => ({ ...DEFAULT_VOICE, voiceId: "cedar", engine, advanced: { ...DEFAULT_VOICE.advanced, model } });
  const forms: Array<[string, (e: Voice["engine"], m: string | null) => unknown]> = [
    ["v1", v1Of],
    ["v2", (e, m) => voiceModule.voiceV1ToV2(v1Of(e, m) as never)],
  ];

  const connectorCall = async (config: AccountConfig, voiceConfig: unknown, o: { mic?: boolean; deps?: DecideDeps } = {}) => {
    const row = { id: CONNECTOR, userId: USER, mode: "voice", url: "https://agent.example.test/hook", secret: null, voiceConfig };
    const serving = connectorServing(row as never);
    const testVoice = o.mic ? { v1: serving.voice!, v2: serving.voiceV2! } : null;
    const agentVoiceV2 = testVoice ? testVoice.v2 : serving.voice ? (serving.voiceV2 ?? null) : null;
    const { callLanguage, callSpoken } = inboundCallLanguages(config, agentVoiceV2);
    const connectorVoice = testVoice ? testVoice.v1 : serving.voice;
    const { voice, languages } = await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice, agentVoiceV2, alert: async () => true, deps: o.deps ?? depsWith() });
    const { servedEngine, rule } = inboundServedEngine(voice, {
      config,
      callLanguage,
      callSpoken,
      route: "connector",
      stored: { stored: connectorVoice ? (testVoice?.v2 ?? serving.voiceV2 ?? null) : null, storedRow: { kind: "connector", id: CONNECTOR, userId: USER } },
      table: languages,
    });
    return { servedEngine, rule };
  };
  const accountCall = async (config: AccountConfig) => {
    const { callLanguage, callSpoken } = inboundCallLanguages(config, null);
    const { voice, languages } = await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice: null, agentVoiceV2: null, alert: async () => true, deps: depsWith() });
    const { servedEngine, rule } = inboundServedEngine(voice, { config, callLanguage, callSpoken, route: "account", stored: { stored: null }, table: languages });
    return { servedEngine, rule };
  };
  const bytes = (o: unknown) => JSON.stringify(o);
  const withSwitch = async <T>(v: string | undefined, f: () => Promise<T>): Promise<T> => {
    if (v === undefined) delete process.env.GPT_LIVE_SERVED;
    else process.env.GPT_LIVE_SERVED = v;
    return f();
  };
  const saved = process.env.GPT_LIVE_SERVED;
  /** Every payload checked, for the guard (C). */
  const payloads: Array<{ name: string; provider: string; model: string }> = [];
  const seen = (name: string, r: { servedEngine: { realtimeProvider: string; model: string } }) => {
    payloads.push({ name, provider: r.servedEngine.realtimeProvider, model: r.servedEngine.model });
    return r;
  };

  // ── A. The connector stored {openai_live, gpt-live-1.1} ──────────────
  const NOT_SERVED: Array<[string, string | undefined, string, { mic?: boolean; deps?: DecideDeps }]> = [
    ["switch unset, fr", undefined, "fr", {}],
    ["switch unset, en", undefined, "en", {}],
    ["switch unset, he", undefined, "he", {}],
    ["switch off, fr", "off", "fr", {}],
    ["switch on, he", "on", "he", {}],
    ["switch unset, mic test, fr", undefined, "fr", { mic: true }],
    ["switch on, mic test, he", "on", "he", { mic: true }],
    ["switch on, engine moved to Grok by the override, fr", "on", "fr", { deps: depsWith({ reception: { engine: "xai", model: null } }) }],
    ["switch unset, engine moved to Grok by the override, en", undefined, "en", { deps: depsWith({ reception: { engine: "xai", model: null } }) }],
  ];
  for (const [form, stored] of forms) {
    for (const [name, sw, lang, o] of NOT_SERVED) {
      const live = seen(`${form} ${name}`, await withSwitch(sw, () => connectorCall(account(null, lang), stored("openai_live", GPT_LIVE_MODEL), o)));
      const plain = await withSwitch(sw, () => connectorCall(account(null, lang), stored("openai", null), o));
      assert.notEqual(live.servedEngine.realtimeProvider, GPT_LIVE, `${form} ${name}: not served GPT-Live`);
      assert.ok(!isGptLiveModel(live.servedEngine.model), `${form} ${name}: never a GPT-Live id (${live.servedEngine.model})`);
      assert.equal(bytes(live), bytes(plain), `${form} ${name}: byte-identical to an "openai" connector with no model`);
    }
  }
  ok(`A. not served (${NOT_SERVED.length} cases × v1 / v2: switch off, he, mic test, engine moved): the OpenAI model, = an "openai" connector with no model, byte for byte`);

  for (const [form, stored] of forms) {
    for (const lang of ["fr", "en"]) {
      const off: Awaited<ReturnType<typeof connectorCall>> = await withSwitch(undefined, () => connectorCall(account(null, lang), stored("openai_live", GPT_LIVE_MODEL)));
      const on = seen(`${form} served ${lang}`, await withSwitch("on", () => connectorCall(account(null, lang), stored("openai_live", GPT_LIVE_MODEL))));
      assert.equal(on.servedEngine.realtimeProvider, GPT_LIVE, `${form} ${lang} ON: openai_live`);
      assert.equal(on.servedEngine.model, off.servedEngine.model, `${form} ${lang} ON: the OpenAI failover model (the worker runs its own GPT-Live model)`);
      assert.ok(!isGptLiveModel(on.servedEngine.model));
      assert.equal(bytes(on.servedEngine), bytes({ ...off.servedEngine, realtimeProvider: GPT_LIVE }), `${form} ${lang} ON: OFF's engine settings + realtimeProvider`);
      // The same as the connector stored WITHOUT a model (the #870 proof's voice).
      const noModel = await withSwitch("on", () => connectorCall(account(null, lang), stored("openai_live", null)));
      assert.equal(bytes(on), bytes(noModel), `${form} ${lang} ON: = an openai_live connector with no model`);
      const mic = seen(`${form} mic test ${lang}`, await withSwitch("on", () => connectorCall(account(null, lang), stored("openai_live", GPT_LIVE_MODEL), { mic: true })));
      assert.equal(bytes(mic), bytes(on), `${form} ${lang} ON: a microphone test = the call`);
    }
  }
  ok("A. served (switch on, fr / en, v1 / v2): openai_live + the OpenAI failover model; = the openai_live connector with no model");

  // ── B. The account route: a GPT-Live id in the model column ──────────
  for (const rp of [null, GPT_LIVE]) {
    for (const lang of ["fr", "en", "he"]) {
      for (const sw of [undefined, "on"]) {
        const bad = seen(`account ${rp ?? "openai"} ${lang} switch ${sw}`, await withSwitch(sw, () => accountCall(account(rp, lang, GPT_LIVE_MODEL))));
        const blank = await withSwitch(sw, () => accountCall(account(rp, lang, null)));
        assert.ok(!isGptLiveModel(bad.servedEngine.model), `account ${rp} ${lang} ${sw}: never a GPT-Live id`);
        assert.equal(bytes(bad), bytes(blank), `account ${rp} ${lang} ${sw}: = the same account with no model`);
      }
    }
  }
  // The account's own GPT-Live (a normal model column): unchanged, the column's model in both states.
  for (const lang of ["fr", "en"]) {
    const on = seen(`account GPT-Live ${lang} on`, await withSwitch("on", () => accountCall(account(GPT_LIVE, lang))));
    const off: Awaited<ReturnType<typeof accountCall>> = await withSwitch(undefined, () => accountCall(account(GPT_LIVE, lang)));
    assert.equal(on.servedEngine.realtimeProvider, GPT_LIVE);
    assert.equal(bytes(on.servedEngine), bytes({ ...off.servedEngine, realtimeProvider: GPT_LIVE }));
  }
  ok("B. account route: a GPT-Live id in the model column is never sent (= no model), GPT-Live account or not; the account's GPT-Live unchanged");

  // ── C. The guard over every payload ──────────────────────────────────
  assert.equal(payloads.length, 40, "every case of A and B recorded (18 not served + 4 served + 4 mic tests served + 12 account + 2 account GPT-Live)");
  for (const p of payloads) assert.ok(!isGptLiveModel(p.model), `${p.name}: ${p.provider} + ${p.model}`);
  ok(`C. guard: ${payloads.length} payloads, none pairs a provider with a GPT-Live model id`);

  // ── D. The « Voix et style » view ────────────────────────────────────
  let cfg = { userId: USER, voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: null, primaryLanguage: "fr", voiceConfig: null } as {
    userId: string; voice: string; model: string; speed: number; realtimeProvider: string | null; voiceProfile: null; noiseReductionLevel: null; primaryLanguage: string; voiceConfig: null;
  };
  let voiceConfig: unknown = null;
  choiceEngineDeps.decide = async () => ({ decision: { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" } }) as never;
  choiceEngineDeps.languages = async () => defaultEngineLanguages();
  choiceEngineDeps.alert = async () => true;
  // The announced-failure state in memory (never the DB).
  choiceEngineDeps.state = { read: async () => null, write: async () => {}, clear: async () => {} };
  const deps = {
    ...connectorVoiceViewDeps,
    account: async (u: string) => (u === USER ? (cfg as never) : null),
    connector: async (u: string, id: string) => (u === USER && id === CONNECTOR ? { voiceConfig } : null),
    engineLanguages: async () => defaultEngineLanguages(),
    opened: () => ({}),
    measuredPerMinute: async () => null,
  };
  const view = async (sw: string | undefined, choiceOn: boolean) =>
    (await withSwitch(sw, () => loadConnectorVoiceView(USER, CONNECTOR, "admin", { ...deps, engineChoiceOn: () => choiceOn } as never)))!;
  for (const [form, stored] of forms) {
    for (const lang of ["fr", "en", "he"]) {
      cfg = { ...cfg, primaryLanguage: lang };
      voiceConfig = stored("openai", null);
      const plainOff = await view(undefined, false);
      voiceConfig = stored("openai_live", GPT_LIVE_MODEL);
      for (const [sw, choiceOn] of [[undefined, false], [undefined, true], ["on", false], ["on", true]] as const) {
        const v = await view(sw, choiceOn);
        const servedHere = sw === "on" && lang !== "he";
        assert.equal(v.model, servedHere ? GPT_LIVE_MODEL : plainOff.model, `${form} ${lang} switch ${sw} choice ${choiceOn}: top-level model`);
        for (const [l, s] of Object.entries(v.served ?? {})) {
          const live = sw === "on" && (l === "fr" || l === "en" || (l === "auto" && lang !== "he"));
          if (live) assert.equal(s!.model, GPT_LIVE_MODEL, `${form} ${lang} ${sw}: served[${l}] = GPT-Live`);
          else assert.ok(!isGptLiveModel(s!.model), `${form} ${lang} ${sw}: served[${l}] = ${s!.model}, never GPT-Live`);
        }
        if (!sw) assert.equal(bytes(v.served), bytes(plainOff.served), `${form} ${lang} OFF: served = the "openai" connector's`);
        for (const [k, byL] of Object.entries(v.servedByOption ?? {})) {
          for (const [l, s] of Object.entries(byL)) {
            const live = sw === "on" && k === "auto" && (l === "fr" || l === "en" || (l === "auto" && lang !== "he"));
            if (!live) assert.ok(!isGptLiveModel(s!.model), `${form} ${lang} ${sw}: servedByOption[${k}][${l}] never GPT-Live`);
          }
        }
        if (v.engineChoice?.storedMismatch) assert.ok(!isGptLiveModel(v.engineChoice.storedMismatch.served.raw), "storedMismatch never GPT-Live");
      }
    }
  }
  ok("D. the view: top-level model, served[], servedByOption, storedMismatch name the OpenAI model unless served GPT-Live (switch on, fr / en)");

  if (saved === undefined) delete process.env.GPT_LIVE_SERVED;
  else process.env.GPT_LIVE_SERVED = saved;
  assert.deepEqual(netAttempts, [], "no network attempt");
  ok("no network attempt");
  console.log(`\ngpt-live-model-fallback: ${groups} groups passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
