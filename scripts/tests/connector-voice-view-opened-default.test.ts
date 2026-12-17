// The « Voix et style » view's DEFAULT `opened` IS the save's switch read
// (lib/voice/style-opened.ts getStyleOpened), so the vox agent page's FIRST
// render (app/vox-site/[locale]/compte/account-source.ts, default deps) shows
// what the rollout switch opened, as the save does. Behavioural: the module
// lib/voice/style-opened is replaced by a double (a module hook; no database),
// the view runs with connectorVoiceViewDeps.opened UNCHANGED:
//   1. switch opened (openai warmth + emotion) → a tenant's display.controls
//      carry them, and the double was called (the view reads THROUGH it);
//   2. switch closed ({}) → speed only;
//   3. a flip between two renders is seen by the next one (read per render,
//      never cached);
//   4. connectorVoiceViewDeps.opened() returns the read's value as is.
// A mutant `opened: () => ({})` fails 1 and 4.
// Network: fetch and every socket connect are blocked BEFORE any import; an
// attempt throws and fails the test. Mock data only.
// Run with:  npx tsx scripts/tests/connector-voice-view-opened-default.test.ts

import assert from "node:assert/strict";
import net from "node:net";

const networkAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  networkAttempts.push(`fetch ${String(input)}`);
  throw new Error(`network disabled in connector-voice-view-opened-default: ${String(input)}`);
}) as typeof fetch;
net.Socket.prototype.connect = function (...args: unknown[]) {
  networkAttempts.push(`socket ${JSON.stringify(args[0])}`);
  throw new Error("network disabled in connector-voice-view-opened-default (socket connect)");
} as typeof net.Socket.prototype.connect;

type Opened = Partial<Record<"openai" | "gemini" | "xai", Array<"warmth" | "emotion">>>;
const stub = { value: {} as Opened, calls: 0 };
(globalThis as { __viewOpenedStub?: typeof stub }).__viewOpenedStub = stub;

const USER = "00000000-0000-4000-8000-00000000b001";
const C_OWN = "00000000-0000-4000-8000-00000000d001";

async function main() {
  // lib/voice/style-opened → the double (fixtures/connector-voice-view-opened/hooks.mjs), before the view loads.
  await import("./fixtures/connector-voice-view-opened/hooks.mjs");
  const hooked = () => (globalThis as { __viewOpenedHooked?: number }).__viewOpenedHooked ?? 0;
  const { defaultEngineLanguages } = await import("../../lib/engine-languages");
  const { choiceEngineDeps } = await import("../../lib/voice/choice-load");
  const { setVoiceContractFallbackSink } = await import("../../lib/voice/read");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { connectorVoiceViewDeps, loadConnectorVoiceView } = await import("../../lib/voice/connector-voice-view");
  type Deps = import("../../lib/voice/connector-voice-view").ConnectorVoiceViewDeps;

  setVoiceContractFallbackSink(() => {});
  choiceEngineDeps.decide = async () => ({
    decision: { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" },
  });
  choiceEngineDeps.languages = async () => defaultEngineLanguages();
  choiceEngineDeps.alert = async () => true;
  // The choice's failure state in memory (its default store is app_settings).
  choiceEngineDeps.state = { read: async () => null, write: async () => {}, clear: async () => {} };

  // The database reads injected; `opened` is the DEFAULT (the code under test).
  const deps: Deps = {
    ...connectorVoiceViewDeps,
    account: async (userId) =>
      userId === USER
        ? {
            userId: USER,
            voice: "marin",
            model: "gpt-realtime-2",
            speed: 1,
            realtimeProvider: null,
            voiceProfile: null,
            noiseReductionLevel: null,
            primaryLanguage: "fr",
            voiceConfig: null,
          }
        : null,
    connector: async (userId, id) => (userId === USER && id === C_OWN ? { voiceConfig: { ...DEFAULT_VOICE } } : null),
    engineLanguages: async () => defaultEngineLanguages(),
    measuredPerMinute: async () => null,
    storedPerMinute: async () => null,
  };
  assert.equal(deps.opened, connectorVoiceViewDeps.opened, "the default opened is the one under test");
  const keys = async () => (await loadConnectorVoiceView(USER, C_OWN, "tenant", deps))?.display.controls.map((c) => c.key);

  // ── 1. Switch opened ───────────────────────────────────────────────────
  stub.value = { openai: ["warmth", "emotion"] };
  stub.calls = 0;
  const view = await loadConnectorVoiceView(USER, C_OWN, "tenant", deps);
  assert.ok(view, "a view");
  assert.equal(view.engine, "openai");
  assert.deepEqual(view.display.controls.map((c) => [c.key, c.inTest]), [["speed", false], ["warmth", false], ["emotion", false]], "opened warmth / emotion shown to the tenant");
  assert.equal(stub.calls, 1, "the view read the switch through getStyleOpened, once per render");
  assert.ok(hooked() >= 1, "the view imported lib/voice/style-opened (the double)");
  console.log("ok: 1. switch opened (openai warmth + emotion) → the tenant's first render shows them");

  // ── 2. Switch closed ───────────────────────────────────────────────────
  stub.value = {};
  assert.deepEqual(await keys(), ["speed"], "closed → speed only");
  // Opened on another engine only: nothing more here.
  stub.value = { gemini: ["warmth", "emotion"] };
  assert.deepEqual(await keys(), ["speed"], "opened on gemini only → nothing more on openai");
  console.log("ok: 2. switch closed / opened elsewhere → speed only");

  // ── 3. Read per render ─────────────────────────────────────────────────
  stub.value = { openai: ["emotion"] };
  assert.deepEqual(await keys(), ["speed", "emotion"]);
  stub.value = {};
  assert.deepEqual(await keys(), ["speed"], "a flip reaches the next render");
  console.log("ok: 3. a flip is seen by the next render (no cache)");

  // ── 4. The default returns the read's value as is ──────────────────────
  stub.value = { xai: ["warmth"] };
  assert.deepEqual(await connectorVoiceViewDeps.opened(), { xai: ["warmth"] });
  console.log("ok: 4. connectorVoiceViewDeps.opened() = getStyleOpened()");

  assert.deepEqual(networkAttempts, [], "no network attempt");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
