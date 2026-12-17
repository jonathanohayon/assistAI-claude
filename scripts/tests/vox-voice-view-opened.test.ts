// The vox agent page's « Voix et style » FIRST render reads the style switch:
// the REAL page wiring, defaultVoxAccountDeps().loadVoiceView
// (app/vox-site/[locale]/compte/account-source.ts), passes getStyleOpened()
// (lib/voice/style-opened.ts) — the same read the save passes — so the first
// render shows what the rollout switch opened. Behavioural: the module
// lib/voice/style-opened is replaced by a double (a module hook; no database),
// @/auth by the session double; the view's database readers
// (connectorVoiceViewDeps.account / connector / engineLanguages) are swapped
// for in-memory rows on the module's own deps object, which the page wiring
// spreads at call time:
//   1. switch opened (openai warmth + emotion) → a tenant's display.controls
//      carry them, and the double was called (the page reads THROUGH it);
//   2. switch closed ({}), or opened on another engine only → speed only;
//   3. a flip between two renders is seen by the next one (no cache);
//   4. the view module's own default stays fail-closed ({}).
// A mutant (account-source's loadVoiceView without `opened`, the view
// default) fails 1.
// Network: fetch and every socket connect are blocked BEFORE any import; an
// attempt throws and fails the test. Mock data only.
// Run with:  npx tsx scripts/tests/vox-voice-view-opened.test.ts

import assert from "node:assert/strict";
import net from "node:net";

const networkAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  networkAttempts.push(`fetch ${String(input)}`);
  throw new Error(`network disabled in vox-voice-view-opened: ${String(input)}`);
}) as typeof fetch;
net.Socket.prototype.connect = function (...args: unknown[]) {
  networkAttempts.push(`socket ${JSON.stringify(args[0])}`);
  throw new Error("network disabled in vox-voice-view-opened (socket connect)");
} as typeof net.Socket.prototype.connect;

type Opened = Partial<Record<"openai" | "gemini" | "xai", Array<"warmth" | "emotion">>>;
const stub = { value: {} as Opened, calls: 0 };
(globalThis as { __viewOpenedStub?: typeof stub }).__viewOpenedStub = stub;

const USER = "00000000-0000-4000-8000-00000000b001";
const C_OWN = "00000000-0000-4000-8000-00000000d001";

async function main() {
  // lib/voice/style-opened → the double, @/auth → the session double (fixtures/vox-voice-view-opened/hooks.mjs), before anything loads.
  await import("./fixtures/vox-voice-view-opened/hooks.mjs");
  const hooked = () => (globalThis as { __viewOpenedHooked?: number }).__viewOpenedHooked ?? 0;
  const { defaultEngineLanguages } = await import("../../lib/engine-languages");
  const { choiceEngineDeps } = await import("../../lib/voice/choice-load");
  const { setVoiceContractFallbackSink } = await import("../../lib/voice/read");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { connectorVoiceViewDeps } = await import("../../lib/voice/connector-voice-view");
  const { defaultVoxAccountDeps } = await import("../../app/vox-site/[locale]/compte/account-source");

  setVoiceContractFallbackSink(() => {});
  choiceEngineDeps.decide = async () => ({
    decision: { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" },
  });
  choiceEngineDeps.languages = async () => defaultEngineLanguages();
  choiceEngineDeps.alert = async () => true;
  // The choice's failure state in memory (its default store is app_settings).
  choiceEngineDeps.state = { read: async () => null, write: async () => {}, clear: async () => {} };

  // The view's database readers → in-memory rows (`opened` is NOT touched).
  connectorVoiceViewDeps.account = async (userId) =>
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
      : null;
  connectorVoiceViewDeps.connector = async (userId, id) => (userId === USER && id === C_OWN ? { voiceConfig: { ...DEFAULT_VOICE } } : null);
  connectorVoiceViewDeps.engineLanguages = async () => defaultEngineLanguages();

  const page = await defaultVoxAccountDeps();
  assert.ok(page.loadVoiceView, "the page wires loadVoiceView");
  const render = () => page.loadVoiceView!(USER, C_OWN, "tenant");
  const keys = async () => (await render())?.display.controls.map((c) => c.key);

  // ── 1. Switch opened ───────────────────────────────────────────────────
  stub.value = { openai: ["warmth", "emotion"] };
  stub.calls = 0;
  const view = await render();
  assert.ok(view, "a view");
  assert.equal(view.engine, "openai");
  assert.deepEqual(view.display.controls.map((c) => [c.key, c.inTest]), [["speed", false], ["warmth", false], ["emotion", false]], "opened warmth / emotion shown to the tenant on the first render");
  assert.equal(stub.calls, 1, "the page read the switch through getStyleOpened, once per render");
  assert.ok(hooked() >= 1, "the page imported lib/voice/style-opened (the double)");
  console.log("ok: 1. switch opened (openai warmth + emotion) → the tenant's first render shows them");

  // ── 2. Switch closed ───────────────────────────────────────────────────
  stub.value = {};
  assert.deepEqual(await keys(), ["speed"], "closed → speed only");
  stub.value = { gemini: ["warmth", "emotion"] };
  assert.deepEqual(await keys(), ["speed"], "opened on gemini only → nothing more on openai");
  console.log("ok: 2. switch closed / opened elsewhere → speed only");

  // ── 3. Read per render ─────────────────────────────────────────────────
  stub.value = { openai: ["emotion"] };
  assert.deepEqual(await keys(), ["speed", "emotion"]);
  stub.value = {};
  assert.deepEqual(await keys(), ["speed"], "a flip reaches the next render");
  console.log("ok: 3. a flip is seen by the next render (no cache)");

  // ── 4. The view module's own default stays fail-closed ─────────────────
  stub.value = { openai: ["warmth", "emotion"] };
  const callsBefore = stub.calls;
  assert.deepEqual(await connectorVoiceViewDeps.opened(), {}, "the view default: nothing opened");
  assert.equal(stub.calls, callsBefore, "the view module never reads the switch itself");
  console.log("ok: 4. the view module's default is fail-closed and never reads the switch");

  assert.deepEqual(networkAttempts, [], "no network attempt");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
