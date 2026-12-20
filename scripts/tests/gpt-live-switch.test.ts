// GPT_LIVE_SERVED, the site switch for serving OpenAI GPT-Live (#671),
// lib/gpt-live-switch.ts, and its one gate in the call path
// (lib/agent/inbound-served-engine.ts, the only place a worker payload can
// say "openai_live"):
//   1. the parse (PM rule 20/12): trim + lowercase, exactly "on" → on;
//      unset / "" / "off" / "true" / "1" → off;
//   2. switch OFF (unset): an account that STORES GPT-Live (fr / en) is
//      served byte for byte what the same account on OpenAI is served (the
//      engine settings, the language rule, the rendered language block);
//   3. switch ON: that account is served "openai_live" as main serves it; the
//      difference from OFF is exactly realtimeProvider + the rule's language
//      list (GPT-Live speaks fr / en: « hébreu » leaves the list);
//      Hebrew → OpenAI (the existing fallback);
//   4. every other call (an OpenAI / Grok account, a connector's route, a
//      microphone test): identical with the switch ON and OFF.
// The network is blocked BEFORE any import: a fetch or socket attempt fails
// the test. Mock data only, no DB, no provider.
// Run with:  npx tsx scripts/tests/gpt-live-switch.test.ts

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
  const { gptLiveServed } = await import("../../lib/gpt-live-switch");
  const { inboundCallLanguages, inboundServedEngine, inboundServedVoice } = await import("../../lib/agent/inbound-served-engine");
  const { DEFAULT_ENGINE_LANGUAGES } = await import("../../lib/engine-languages");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  const { GPT_LIVE } = await import("../../lib/gpt-live");
  const { inboundLanguageDirective } = await import("../../lib/persona/languages");
  type DecideDeps = import("../../lib/engine-override-load").DecideDeps;
  type AccountConfig = import("../../lib/tenant").ResolvedTenant["config"];
  type PersonaLanguage = import("../../lib/persona/contract").PersonaLanguage;

  let groups = 0;
  const ok = (m: string) => {
    groups++;
    console.log(`  ok - ${m}`);
  };

  // ── 1. The parse ─────────────────────────────────────────────────────
  const table: Array<[string | undefined, boolean]> = [
    [undefined, false],
    ["", false],
    ["off", false],
    ["true", false],
    ["1", false],
    ["on", true],
    ["ON", true],
    [" on ", true],
  ];
  for (const [v, want] of table) assert.equal(gptLiveServed(v === undefined ? {} : { GPT_LIVE_SERVED: v }), want, `GPT_LIVE_SERVED=${JSON.stringify(v)}`);
  // The default reads process.env.
  const saved = process.env.GPT_LIVE_SERVED;
  delete process.env.GPT_LIVE_SERVED;
  assert.equal(gptLiveServed(), false, "process.env unset → off");
  process.env.GPT_LIVE_SERVED = " On ";
  assert.equal(gptLiveServed(), true, "process.env on → on");
  ok("parse: unset / '' / off / true / 1 → off; on / ON / ' on ' → on");

  // ── The call path's steps (lib/agent/session-config/inbound.ts's arguments) ──
  const USER = "00000000-0000-4000-8000-0000000000c7";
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
  const served = async (config: AccountConfig, route: "account" | "connector" = "account", micTest = false) => {
    const { callLanguage, callSpoken } = inboundCallLanguages(config, null);
    const { voice, languages } = await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice: null, agentVoiceV2: null, alert: async () => true, deps });
    const { servedEngine, rule } = inboundServedEngine(voice, { config, callLanguage, callSpoken, route, micTest, stored: { stored: null }, table: languages });
    const block = inboundLanguageDirective(callLanguage.language, callSpoken as PersonaLanguage[], rule);
    return { servedEngine, rule, block };
  };
  const bytes = (o: unknown) => JSON.stringify(o);
  const withSwitch = async <T>(v: string | undefined, f: () => Promise<T>): Promise<T> => {
    if (v === undefined) delete process.env.GPT_LIVE_SERVED;
    else process.env.GPT_LIVE_SERVED = v;
    return f();
  };

  for (const lang of ["fr", "en"]) {
    const openaiAccount = await withSwitch(undefined, () => served(account(null, lang)));
    // ── 2. OFF: the GPT-Live account = the OpenAI account, byte for byte ──
    for (const off of [undefined, "off", "true", "1"]) {
      const live = await withSwitch(off, () => served(account(GPT_LIVE, lang)));
      assert.equal(live.servedEngine.realtimeProvider, "openai", `${lang} switch ${off}: OpenAI`);
      assert.equal(bytes(live), bytes(openaiAccount), `${lang} switch ${off}: byte-identical to the OpenAI account`);
    }
    ok(`${lang}: switch OFF (unset / off / true / 1) → the stored GPT-Live account gets the OpenAI account's bytes`);

    // ── 3. ON: GPT-Live as main serves it; the diff is realtimeProvider + the rule's list ──
    const on = await withSwitch("on", () => served(account(GPT_LIVE, lang)));
    assert.equal(on.servedEngine.realtimeProvider, GPT_LIVE, `${lang} ON: openai_live`);
    // main's onGptLive: only realtimeProvider changes in the engine settings.
    assert.equal(bytes(on.servedEngine), bytes({ ...openaiAccount.servedEngine, realtimeProvider: GPT_LIVE }), `${lang} ON: engine settings = OpenAI's + realtimeProvider`);
    assert.deepEqual(on.rule.supported, ["fr", "en"].sort((a, b) => (a === lang ? -1 : b === lang ? 1 : 0)), `${lang} ON: GPT-Live's list`);
    assert.ok(openaiAccount.rule.supported.includes("he") && !on.rule.supported.includes("he"), `${lang} ON: « hébreu » leaves the list`);
    assert.equal(bytes({ ...on.rule, supported: openaiAccount.rule.supported }), bytes(openaiAccount.rule), `${lang} ON: the rule differs by its list only`);
    assert.notEqual(on.block, openaiAccount.block, `${lang} ON: the language block names GPT-Live's list`);
    ok(`${lang}: switch ON → openai_live; vs OFF: realtimeProvider + the rule's language list (block text), nothing else`);
  }

  // Hebrew: the existing fallback (OpenAI), switch ON or OFF.
  for (const v of [undefined, "on"]) {
    const he = await withSwitch(v, () => served(account(GPT_LIVE, "he")));
    const heOpenai = await withSwitch(v, () => served(account(null, "he")));
    assert.equal(he.servedEngine.realtimeProvider, "openai");
    assert.equal(bytes(he), bytes(heOpenai), `he, switch ${v}: the OpenAI account's bytes`);
  }
  ok("he: OpenAI (the existing fallback), switch ON and OFF");

  // ── 4. Every other call: identical ON / OFF ──────────────────────────
  const others: Array<[string, () => Promise<unknown>]> = [
    ["OpenAI account (fr)", () => served(account(null, "fr"))],
    ["Grok account (fr)", () => served(account("xai", "fr"))],
    ["GPT-Live account, a connector's route (fr)", () => served(account(GPT_LIVE, "fr"), "connector")],
    ["GPT-Live account, a microphone test (fr)", () => served(account(GPT_LIVE, "fr"), "account", true)],
  ];
  for (const [name, f] of others) {
    const off = await withSwitch(undefined, f);
    const on = await withSwitch("on", f);
    assert.equal(bytes(on), bytes(off), `${name}: ON == OFF`);
    assert.notEqual((off as { servedEngine: { realtimeProvider: string } }).servedEngine.realtimeProvider, GPT_LIVE, `${name}: never GPT-Live`);
  }
  ok("OpenAI / Grok accounts, a connector's route, a microphone test: identical ON and OFF, never GPT-Live");

  if (saved === undefined) delete process.env.GPT_LIVE_SERVED;
  else process.env.GPT_LIVE_SERVED = saved;
  assert.deepEqual(netAttempts, [], "no network attempt");
  ok("no network attempt");
  console.log(`\ngpt-live-switch: ${groups} groups passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
