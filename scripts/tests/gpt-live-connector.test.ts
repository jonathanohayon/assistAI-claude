// GPT-Live for a vox CONNECTOR (#671 + tamara-voice v0.7.0 « openai_live » in
// VOICE_ENGINES): a connector whose OWN stored voice engine is "openai_live"
// is served realtimeProvider "openai_live" when ALL hold: the site switch
// GPT_LIVE_SERVED is on, OpenAI is served, the call's language is fr / en.
// ONE decision (lib/gpt-live.ts gptLiveServeDecision,
// the connector's engine as an input). Through the call path's own steps, as
// lib/agent/session-config/inbound.ts runs them for a connector's route: the
// row read (lib/connectors/route.ts connectorServing, v1 and v2 stored
// voices), the call's languages, inboundServedVoice, inboundServedEngine.
//   (a) OFF (unset / off / true / 1): the openai_live connector is served
//       OpenAI, byte for byte what an "openai" connector is served (main's
//       payload: this section also passes on main's code, see the PR);
//   (b) ON fr / en: "openai_live"; vs OFF only realtimeProvider + the rule's
//       language list; the same GPT-Live fields as the account's GPT-Live
//       payload (realtimeProvider, model, the rule);
//   (c) ON he → OpenAI (bytes of OFF);  (d) ON + a microphone test → the DRAFT's engine,
//       the bytes of a call of an agent saved as that draft;
//   (e) ON, a connector on gemini / openai / auto (on a GPT-Live account)
//       → unchanged;  (f) the account's own GPT-Live: unchanged ON and OFF.
// The network is blocked BEFORE any import (a fetch / socket attempt fails
// the test). Mock data only, no DB, no provider.
// Run with:  npx tsx scripts/tests/gpt-live-connector.test.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
  const { DEFAULT_ENGINE_LANGUAGES } = await import("../../lib/engine-languages");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  const { GPT_LIVE } = await import("../../lib/gpt-live");
  const { inboundLanguageDirective } = await import("../../lib/persona/languages");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { voiceModule, setVoiceContractFallbackSink } = await import("../../lib/voice/read");
  type DecideDeps = import("../../lib/engine-override-load").DecideDeps;
  type AccountConfig = import("../../lib/tenant").ResolvedTenant["config"];
  type PersonaLanguage = import("../../lib/persona/contract").PersonaLanguage;
  type Voice = import("../../lib/voice/contract").Voice;

  const fallbacks: unknown[] = [];
  setVoiceContractFallbackSink((e) => fallbacks.push(e));

  let groups = 0;
  const ok = (m: string) => {
    groups++;
    console.log(`  ok - ${m}`);
  };

  const USER = "00000000-0000-4000-8000-0000000000c8";
  const CONNECTOR = "00000000-0000-4000-8000-0000000000e1";
  const account = (realtimeProvider: string | null, primaryLanguage: string): AccountConfig =>
    ({
      userId: USER,
      voice: "marin",
      model: "gpt-realtime-2",
      speed: 1,
      realtimeProvider,
      voiceProfile: null,
      noiseReductionLevel: null,
      primaryLanguage,
      personaConfig: null,
      voiceConfig: null,
    }) as unknown as AccountConfig;
  const deps: DecideDeps = {
    overrides: async () => noEngineOverrides(),
    entitled: async () => ["reception"],
    languages: async () => DEFAULT_ENGINE_LANGUAGES,
    clientSalesOverride: async () => null,
  };

  // A connector's stored voice_config, v1 or v2 (as the DB holds it).
  const storedV1 = (engine: Voice["engine"]) => ({ ...DEFAULT_VOICE, voiceId: "cedar", engine });
  const storedV2 = (engine: Voice["engine"]) => voiceModule.voiceV1ToV2(storedV1(engine) as never);
  type Stored = ReturnType<typeof storedV1> | ReturnType<typeof storedV2>;

  /** The connector route's steps, with inbound.ts's arguments. `mic` = a microphone test's voice (v1 + v2) in place of the saved one. */
  const connectorCall = async (config: AccountConfig, voiceConfig: Stored, mic?: Stored) => {
    const serving = connectorServing({ id: CONNECTOR, userId: USER, mode: "voice", url: "https://agent.example.test/hook", secret: null, voiceConfig } as never);
    const testVoice = mic ? (() => {
      const s = connectorServing({ id: CONNECTOR, userId: USER, mode: "voice", url: "https://agent.example.test/hook", secret: null, voiceConfig: mic } as never);
      return { v1: s.voice!, v2: s.voiceV2! };
    })() : null;
    const agentVoiceV2 = testVoice ? testVoice.v2 : serving.voice ? (serving.voiceV2 ?? null) : null;
    const { callLanguage, callSpoken } = inboundCallLanguages(config, agentVoiceV2);
    const connectorVoice = testVoice ? testVoice.v1 : serving.voice;
    const { voice, languages } = await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice, agentVoiceV2, alert: async () => true, deps });
    const { servedEngine, rule } = inboundServedEngine(voice, {
      config,
      callLanguage,
      callSpoken,
      route: "connector",
      stored: { stored: connectorVoice ? (testVoice?.v2 ?? serving.voiceV2 ?? null) : null, storedRow: { kind: "connector", id: CONNECTOR, userId: USER } },
      table: languages,
    });
    return { servedEngine, rule, block: inboundLanguageDirective(callLanguage.language, callSpoken as PersonaLanguage[], rule) };
  };
  /** The account's own reception call. */
  const accountCall = async (config: AccountConfig) => {
    const { callLanguage, callSpoken } = inboundCallLanguages(config, null);
    const { voice, languages } = await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice: null, agentVoiceV2: null, alert: async () => true, deps });
    const { servedEngine, rule } = inboundServedEngine(voice, { config, callLanguage, callSpoken, route: "account", stored: { stored: null }, table: languages });
    return { servedEngine, rule, block: inboundLanguageDirective(callLanguage.language, callSpoken as PersonaLanguage[], rule) };
  };
  const bytes = (o: unknown) => JSON.stringify(o);
  const withSwitch = async <T>(v: string | undefined, f: () => Promise<T>): Promise<T> => {
    if (v === undefined) delete process.env.GPT_LIVE_SERVED;
    else process.env.GPT_LIVE_SERVED = v;
    return f();
  };
  const saved = process.env.GPT_LIVE_SERVED;
  const forms: Array<[string, (e: Voice["engine"]) => Stored]> = [["v1", storedV1], ["v2", storedV2]];

  // ── (a) OFF: an openai_live connector = an openai connector, byte for byte ──
  // The OFF payloads' digest is printed: the PR compares it with the same run on main's code.
  const offDigest = createHash("sha256");
  for (const [form, stored] of forms) {
    for (const lang of ["fr", "en", "he"]) {
      const openaiConnector = await withSwitch(undefined, () => connectorCall(account(null, lang), stored("openai")));
      for (const off of [undefined, "off", "true", "1"]) {
        const live = await withSwitch(off, () => connectorCall(account(null, lang), stored("openai_live")));
        assert.equal(live.servedEngine.realtimeProvider, "openai", `${form} ${lang} switch ${off}: OpenAI`);
        assert.equal(bytes(live), bytes(openaiConnector), `${form} ${lang} switch ${off}: byte-identical to the openai connector`);
        offDigest.update(bytes(live));
      }
    }
  }
  console.log(`  off-digest ${offDigest.digest("hex")}`);
  ok("(a) switch OFF (unset / off / true / 1), v1 + v2, fr / en / he: the openai_live connector = the openai connector, byte for byte");

  // ── (b) ON fr / en: openai_live; the diff from OFF = realtimeProvider + the rule's list ──
  const accountLive: Record<string, Awaited<ReturnType<typeof accountCall>>> = {};
  for (const lang of ["fr", "en"]) accountLive[lang] = await withSwitch("on", () => accountCall(account(GPT_LIVE, lang)));
  for (const [form, stored] of forms) {
    for (const lang of ["fr", "en"]) {
      const off = await withSwitch(undefined, () => connectorCall(account(null, lang), stored("openai_live")));
      const on = await withSwitch("on", () => connectorCall(account(null, lang), stored("openai_live")));
      assert.equal(on.servedEngine.realtimeProvider, GPT_LIVE, `${form} ${lang} ON: openai_live`);
      assert.equal(bytes(on.servedEngine), bytes({ ...off.servedEngine, realtimeProvider: GPT_LIVE }), `${form} ${lang} ON: engine settings = OFF's + realtimeProvider`);
      assert.ok(off.rule.supported.includes("he") && !on.rule.supported.includes("he"), `${form} ${lang} ON: « hébreu » leaves the list`);
      assert.equal(bytes({ ...on.rule, supported: off.rule.supported }), bytes(off.rule), `${form} ${lang} ON: the rule differs by its list only`);
      // The account's GPT-Live payload, field by field where comparable (the voice is the connector's own).
      const acc = accountLive[lang]!;
      assert.equal(on.servedEngine.realtimeProvider, acc.servedEngine.realtimeProvider, `${form} ${lang}: realtimeProvider = the account case's`);
      assert.equal(on.servedEngine.model, acc.servedEngine.model, `${form} ${lang}: model (the OpenAI failover) = the account case's`);
      assert.equal(bytes(on.rule), bytes(acc.rule), `${form} ${lang}: the language rule = the account case's`);
      assert.equal(on.block, acc.block, `${form} ${lang}: the language block = the account case's`);
      assert.deepEqual(Object.keys(on.servedEngine).sort(), Object.keys(acc.servedEngine).sort(), `${form} ${lang}: the same payload fields as the account case`);
    }
  }
  ok("(b) switch ON, v1 + v2, fr / en: openai_live; vs OFF only realtimeProvider + the rule's list; = the account's GPT-Live (provider, model, rule, block, fields)");

  // ── (c) ON he → OpenAI; (d) a microphone test runs as the calls of its draft ──
  for (const [form, stored] of forms) {
    const offHe = await withSwitch(undefined, () => connectorCall(account(null, "he"), stored("openai_live")));
    const onHe = await withSwitch("on", () => connectorCall(account(null, "he"), stored("openai_live")));
    assert.equal(onHe.servedEngine.realtimeProvider, "openai", `${form} he ON: OpenAI`);
    assert.equal(bytes(onHe), bytes(offHe), `${form} he ON: the OFF bytes`);
    for (const lang of ["fr", "en"]) {
      const mic = (sw: string | undefined, saved: Voice["engine"], draft: Voice["engine"]) => withSwitch(sw, () => connectorCall(account(null, lang), stored(saved), stored(draft)));
      const call = (sw: string | undefined, engine: Voice["engine"]) => withSwitch(sw, () => connectorCall(account(null, lang), stored(engine)));
      const live = await mic("on", "openai", "openai_live");
      assert.equal(live.servedEngine.realtimeProvider, GPT_LIVE, `${form} ${lang}: a GPT-Live draft over an openai agent → tested on GPT-Live`);
      assert.equal(bytes(live), bytes(await call("on", "openai_live")), `${form} ${lang}: the bytes of the calls once saved`);
      assert.equal(bytes(await mic("on", "openai_live", "openai")), bytes(await call("on", "openai")), `${form} ${lang}: an openai draft over a GPT-Live agent → OpenAI`);
      const off = await mic(undefined, "openai_live", "openai_live");
      assert.equal(off.servedEngine.realtimeProvider, "openai", `${form} ${lang}: switch off → OpenAI`);
      assert.equal(bytes(off), bytes(await call(undefined, "openai_live")), `${form} ${lang}: switch off = the calls`);
    }
    const heMic = await withSwitch("on", () => connectorCall(account(null, "he"), stored("openai"), stored("openai_live")));
    assert.equal(heMic.servedEngine.realtimeProvider, "openai", `${form} he: a GPT-Live draft is tested on OpenAI`);
  }
  ok("(c) ON + Hebrew → OpenAI (OFF bytes); (d) a microphone test = the calls of its draft: GPT-Live fr / en, OpenAI in Hebrew or with the switch off");

  // ── (e) ON, a connector on another engine → unchanged ──
  for (const [form, stored] of forms) {
    for (const lang of ["fr", "en"]) {
      for (const [label, cfg, engine] of [
        ["gemini connector", account(null, lang), "gemini"],
        ["openai connector", account(null, lang), "openai"],
        ["auto connector on a GPT-Live account", account(GPT_LIVE, lang), "auto"],
        ["openai connector on a GPT-Live account", account(GPT_LIVE, lang), "openai"],
      ] as const) {
        const off = await withSwitch(undefined, () => connectorCall(cfg, stored(engine)));
        const on = await withSwitch("on", () => connectorCall(cfg, stored(engine)));
        assert.notEqual(on.servedEngine.realtimeProvider, GPT_LIVE, `${form} ${lang} ${label}: never GPT-Live`);
        assert.equal(bytes(on), bytes(off), `${form} ${lang} ${label}: ON == OFF`);
      }
    }
  }
  ok("(e) ON: gemini / openai connectors, an auto / openai connector on a GPT-Live account → unchanged (ON == OFF)");

  // ── (f) The account's own GPT-Live: as #864 (OFF = the OpenAI account; ON = openai_live fr / en) ──
  for (const lang of ["fr", "en"]) {
    const openaiAccount = await withSwitch(undefined, () => accountCall(account(null, lang)));
    const off = await withSwitch(undefined, () => accountCall(account(GPT_LIVE, lang)));
    assert.equal(bytes(off), bytes(openaiAccount), `account ${lang} OFF: the OpenAI account's bytes`);
    const on = accountLive[lang]!;
    assert.equal(on.servedEngine.realtimeProvider, GPT_LIVE, `account ${lang} ON: openai_live`);
    assert.equal(bytes(on.servedEngine), bytes({ ...openaiAccount.servedEngine, realtimeProvider: GPT_LIVE }), `account ${lang} ON: only realtimeProvider in the engine settings`);
  }
  const heOn = await withSwitch("on", () => accountCall(account(GPT_LIVE, "he")));
  assert.equal(heOn.servedEngine.realtimeProvider, "openai", "account he ON: OpenAI");
  ok("(f) the account's own GPT-Live: OFF = the OpenAI account; ON = openai_live (fr / en), he → OpenAI");

  if (saved === undefined) delete process.env.GPT_LIVE_SERVED;
  else process.env.GPT_LIVE_SERVED = saved;
  assert.deepEqual(fallbacks, [], "no voice contract fallback (every stored voice read as itself)");
  assert.deepEqual(netAttempts, [], "no network attempt");
  ok("no voice contract fallback, no network attempt");
  console.log(`\ngpt-live-connector: ${groups} groups passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
