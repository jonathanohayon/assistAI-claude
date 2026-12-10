// The vox « Voix et style » « Écouter » plays the WARM sample at the vox
// CALL's tempo: playbackRate = the call's OpenAI speed ÷ the warm sample's
// rendered speed, on an OpenAI-served call only (Grok / Gemini: the speed is
// spoken instructions, no numeric speed → exactly 1). The same rule and
// helper as the receptionist's (listen-preview-rate.test.ts). Injected deps:
// no database, no network. Mock data only.
//   1. the server (loadConnectorVoiceView → each language entry's listenRate):
//      every speed stop × engine: OpenAI → the call's speed (the worker's own
//      mapOpenAI over the payload toEngineSettings builds, cross-checked
//      against the pinned stop factors 0.8 / 0.9 / 1 / 1.15 / 1.3) ÷ the warm
//      sample's speed; Grok / Gemini → no rate (1, the entry as before);
//   2. the stored rate: an own voice saved « rapide » → 1.3; a connector
//      WITHOUT its own voice → the call's v1 speed (the inbound route passes
//      no stored v2 then);
//   3. M3 (switch on): an OpenAI option's entries carry the rate, a Grok
//      option's none;
//   4. the browser: toBrowserView keeps the numbers on vox only (reception /
//      leads: stripped); they pass the bundle PATTERN (numbers, no word);
//   5. the client pick (voxListenRate) through the draft's real editScale:
//      untouched → stored; « posé » / « par défaut » / « rapide » moved
//      (unsaved) → speed[stop]; back to the saved stop → stored; no rate → 1;
//   6. sensors: a rate ignoring the speed scale, and a client ignoring the
//      unsaved stop, both go red.
// Run with:  npx tsx scripts/tests/vox-listen-rate.test.ts

import assert from "node:assert/strict";

import { applyTenantVoiceEdit, toVoiceV1, voiceV1ToV2 } from "tamara-voice";

import { draftFromView, editDraftScale, voxListenRate, type StyleStop } from "../../components/vox/voice-style-draft";
import { defaultEngineLanguages } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "../../lib/realtime-provider";
import { choiceEngineDeps, type ChoiceAccountRow } from "../../lib/voice/choice-load";
import { LISTEN_STYLE } from "../../lib/voice/connector-voice-samples";
import { connectorVoiceViewDeps, loadConnectorVoiceView, toBrowserView, type ConnectorVoiceView, type ConnectorVoiceViewDeps } from "../../lib/voice/connector-voice-view";
import { DEFAULT_VOICE, parseVoice, type Voice } from "../../lib/voice/contract";
import { servedCallSpeedOpenai, toEngineSettings } from "../../lib/voice/engine";
import { setVoiceContractFallbackSink } from "../../lib/voice/read";
import { sampleRendering } from "../../lib/voice/samples-store";
import { PATTERN } from "../tenant-bundle-match.mjs";

const USER = "00000000-0000-4000-8000-00000000a001";
const C_OWN = "00000000-0000-4000-8000-00000000c001";
const C_NULL = "00000000-0000-4000-8000-00000000c002";
const ENGINES: RealtimeProvider[] = ["openai", "xai", "gemini"];
const STOPS: StyleStop[] = [0, 1, 2, 3, 4];
/** tamara-voice SPEED_STOP_FACTOR, pinned here: the call's OpenAI speed at each stop of a neutral voice (base 1, pace normal). */
const PINNED_CALL_SPEED: Record<StyleStop, number> = { 0: 0.8, 1: 0.9, 2: 1, 3: 1.15, 4: 1.3 };

const cfg: ChoiceAccountRow = {
  userId: USER,
  voice: "marin",
  model: "gpt-realtime-2",
  speed: 1,
  realtimeProvider: null,
  voiceProfile: null,
  noiseReductionLevel: null,
  primaryLanguage: "fr",
  voiceConfig: null,
};

function decisionOn(engine: RealtimeProvider): EngineForCall {
  return engine === "openai"
    ? { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" }
    : { apply: true, engine, model: REALTIME_PROVIDER_MODEL[engine], servedModel: "gpt-realtime-2", source: "product" };
}

let decideEngine: RealtimeProvider = "openai";
let rows: Record<string, unknown> = {};
const deps: ConnectorVoiceViewDeps = {
  ...connectorVoiceViewDeps,
  account: async (userId) => (userId === USER ? cfg : null),
  connector: async (userId, id) => (userId === USER && id in rows ? { voiceConfig: rows[id] } : null),
  engineLanguages: async () => defaultEngineLanguages(),
  opened: () => ({}),
  engineChoiceOn: () => false,
};

const voice = (patch: Partial<Voice> = {}): Voice => ({ ...DEFAULT_VOICE, ...patch, advanced: { ...DEFAULT_VOICE.advanced, ...(patch.advanced ?? {}) } });
const v2Of = (v: Voice) => voiceV1ToV2(v as Parameters<typeof voiceV1ToV2>[0]);
/** A stored own voice with the speed scale saved on `stop` (the save's own edit). */
function savedAt(stop: StyleStop): unknown {
  const r = applyTenantVoiceEdit(v2Of(voice()), { style: { speed: stop } }, { visibleControls: ["speed"] });
  assert.ok(r.ok, "the mock voice takes the speed edit");
  return r.value;
}

const WARM = sampleRendering({ voiceId: "marin", style: LISTEN_STYLE, language: "fr" }).speed ?? 1;
const close = (a: number | undefined, b: number, msg: string) => assert.ok(a !== undefined && Math.abs(a - b) < 1e-9, `${msg}: got ${a}, expected ${b}`);

let checks = 0;
const ok = (msg: string) => console.log(`ok: ${msg}`);

async function view(id: string, engine: RealtimeProvider, choiceOn = false): Promise<ConnectorVoiceView> {
  decideEngine = engine;
  const v = await loadConnectorVoiceView(USER, id, "tenant", { ...deps, engineChoiceOn: () => choiceOn });
  assert.ok(v, `${engine}: a view`);
  return v;
}

async function main() {
  setVoiceContractFallbackSink(() => {});
  choiceEngineDeps.decide = async () => ({ decision: decisionOn(decideEngine) });
  choiceEngineDeps.languages = async () => defaultEngineLanguages();
  choiceEngineDeps.alert = async () => true;
  // In-memory alert state (no database read from a unit test).
  const state = new Map<string, unknown>();
  choiceEngineDeps.state = { read: async (u) => (state.get(u) ?? null) as never, write: async (u, s) => void state.set(u, s), clear: async (u) => void state.delete(u) };
  assert.equal(WARM, 1, "the warm sample renders at 1 (sample-speed-factors-pinned)");

  // ── 1. Every speed stop × engine (the stored voice at the middle stop) ──
  rows = { [C_OWN]: v2Of(voice()), [C_NULL]: null };
  for (const engine of ENGINES) {
    const v = await view(C_OWN, engine);
    const entries = Object.entries(v.byLanguage ?? {});
    assert.ok(entries.length > 0, `${engine}: languages offered`);
    for (const [lang, e] of entries) {
      const served = v.served?.[lang as "fr"]?.engine;
      if (served !== "openai") {
        assert.equal(e!.listenRate, undefined, `${engine} / ${lang} (served ${served}): no rate (1, the entry as before)`);
        checks++;
        continue;
      }
      const r = e!.listenRate;
      assert.ok(r, `${engine} / ${lang}: an OpenAI-served language gets a rate`);
      close(r.stored, 1 / WARM, `${engine} / ${lang}: stored (middle stop)`);
      for (const k of STOPS) {
        close(r.speed[k], PINNED_CALL_SPEED[k] / WARM, `${engine} / ${lang}: stop ${k}`);
        // The same number the call's own pipeline gives (toEngineSettings with the stored v2 → mapOpenAI).
        const edited = savedAt(k) as Parameters<typeof servedCallSpeedOpenai>[1] & object;
        // The served voice is the stored one's v1 view (the inbound route's own pairing).
        const served = parseVoice(toVoiceV1(edited));
        assert.ok(served.ok, "the edited voice reads as v1");
        close(r.speed[k], servedCallSpeedOpenai({ ...served.value, engine: "openai" }, edited) / WARM, `${engine} / ${lang}: stop ${k} = servedCallSpeedOpenai`);
        checks += 2;
      }
    }
    // The account's default here is the engine itself: OpenAI → every language served there has a rate; Grok / Gemini → fr at least has none.
    if (engine === "openai") assert.ok(entries.every(([, e]) => e!.listenRate), "openai: every language rated");
    else assert.equal(v.byLanguage?.fr?.listenRate, undefined, `${engine}: fr has no rate`);
  }
  ok(`1. every stop × engine: OpenAI-served → ${STOPS.map((k) => PINNED_CALL_SPEED[k]).join(" / ")} ÷ the warm sample (${WARM}); Grok / Gemini-served → no rate (${checks} checks)`);

  // ── 2. The stored rate ─────────────────────────────────────────────────
  rows = { [C_OWN]: savedAt(4), [C_NULL]: null };
  {
    const v = await view(C_OWN, "openai");
    close(v.byLanguage?.fr?.listenRate?.stored, 1.3 / WARM, "own voice saved « rapide » (stop 4): stored");
    close(v.byLanguage?.fr?.listenRate?.speed[2], 1 / WARM, "own voice saved « rapide »: back to « par défaut » → 1");
    const g = await view(C_OWN, "xai");
    assert.equal(g.byLanguage?.fr?.listenRate, undefined, "the same voice on Grok: no rate");
    checks += 3;
  }
  {
    // No own voice: the calls get no stored v2 (inbound.ts), so the account's v1 speed; the account at pace fast → 1.15.
    const fast = { ...cfg, voiceProfile: { pace: "fast" } } as ChoiceAccountRow;
    decideEngine = "openai";
    const v = await loadConnectorVoiceView(USER, C_NULL, "tenant", { ...deps, account: async () => fast });
    const r = v?.byLanguage?.fr?.listenRate;
    close(r?.stored, 1.15 / WARM, "no own voice, account pace fast: stored = the v1 call speed");
    checks++;
  }
  ok("2. stored: own « rapide » → 1.3, Grok → none; no own voice → the v1 call speed (1.15 at pace fast)");

  // ── 3. M3: per engine option ──────────────────────────────────────────
  rows = { [C_OWN]: v2Of(voice()), [C_NULL]: null };
  {
    const v = await view(C_OWN, "xai", true);
    assert.ok(v.byOption && v.optionPairs, "M3: options");
    let rated = 0;
    for (const [key, pair] of Object.entries(v.optionPairs)) {
      for (const [lang, e] of Object.entries(v.byOption[key]?.byLanguage ?? {})) {
        const servedEngine = v.servedByOption?.[key]?.[lang as "fr"]?.engine;
        if (pair.engine === "openai" && servedEngine === "openai") {
          close(e!.listenRate?.speed[4], 1.3 / WARM, `option ${pair.engine}/${pair.model} ${lang}: « rapide »`);
          rated++;
        } else if (servedEngine && servedEngine !== "openai") assert.equal(e!.listenRate, undefined, `option ${pair.engine} ${lang}: no rate`);
        checks++;
      }
    }
    assert.ok(rated > 0, "an OpenAI option carries rates");
    assert.equal(v.byLanguage?.fr?.listenRate, undefined, "the Grok-served top level: no rate");
  }
  ok("3. M3: OpenAI options rated, Grok options / top level not");

  // ── 4. The browser: vox only, numbers only ────────────────────────────
  {
    const full = await view(C_OWN, "openai");
    const vox = toBrowserView(full, "vox");
    assert.ok(vox.byLanguage.fr?.listenRate, "vox: the rate reaches the browser");
    for (const site of ["reception", "leads", null]) {
      const b = toBrowserView(full, site);
      assert.ok(Object.values(b.byLanguage).every((e) => e && !("listenRate" in e)), `${site}: no rate`);
      checks++;
    }
    const words = [...JSON.stringify(vox.byLanguage.fr!.listenRate).matchAll(new RegExp(PATTERN, "gi"))].map((m) => m[0]);
    assert.deepEqual(words, [], "the rate carries no supplier / engine word");
    checks += 2;
  }
  ok("4. toBrowserView: the rate on vox only, numbers only");

  // ── 5. The client pick, through the draft's real editScale ────────────
  let mutantClient = 0;
  {
    const full = await view(C_OWN, "openai");
    const b = toBrowserView(full, "vox");
    const d0 = draftFromView(b, "voice-101");
    const r = b.byLanguage.fr!.listenRate!;
    assert.equal(voxListenRate(b, d0), r.stored, "untouched → stored");
    for (const k of STOPS) {
      const d = editDraftScale(b, d0, "speed", k);
      assert.equal(d.scales.find((s) => s.key === "speed")?.stop, k, `the draft moved to ${k}`);
      const expected = k === 2 ? r.stored : r.speed[k];
      assert.equal(voxListenRate(b, d), expected, `stop ${k} (unsaved) → ${expected}`);
      if (voxListenRate(b, d0) !== expected) mutantClient++; // a client that ignores the unsaved stop
      checks += 2;
    }
    assert.equal(voxListenRate(b, editDraftScale(b, editDraftScale(b, d0, "speed", 4), "speed", 2)), r.stored, "back to the saved stop → stored");
    const grok = toBrowserView(await view(C_OWN, "xai"), "vox");
    for (const k of STOPS) {
      const d = editDraftScale(grok, draftFromView(grok, "voice-309"), "speed", k);
      assert.equal(voxListenRate(grok, d), 1, `Grok, stop ${k} → 1`);
      checks++;
    }
    const bad = { ...b, byLanguage: { ...b.byLanguage, fr: { ...b.byLanguage.fr!, listenRate: { stored: Number.NaN, speed: { 4: -1 } } } } };
    assert.equal(voxListenRate(bad, d0), 1, "a bad stored number → 1");
    assert.equal(voxListenRate(bad, editDraftScale(bad, d0, "speed", 4)), 1, "a bad stop number → 1");
    checks += 3;
  }
  ok("5. voxListenRate: untouched → stored; posé / défaut / rapide (unsaved) → speed[stop]; Grok → 1; bad → 1");

  // ── 6. Sensors ─────────────────────────────────────────────────────────
  {
    const v = await view(C_OWN, "openai");
    const r = v.byLanguage!.fr!.listenRate!;
    // A server rate that ignores the speed scale (the stored rate for every stop) disagrees on 4 of 5 stops.
    const mutantServer = STOPS.filter((k) => r.stored !== PINNED_CALL_SPEED[k] / WARM).length;
    assert.equal(mutantServer, 4, `mutant (speed ignored, server) red on ${mutantServer} stops`);
    assert.equal(mutantClient, 4, `mutant (unsaved stop ignored, client) red on ${mutantClient} stops`);
    checks += 2;
    ok(`6. sensors: speed-ignoring server rate red on ${mutantServer} stops; client ignoring the unsaved stop red on ${mutantClient}`);
  }

  // ── 7. The preview never writes a voice_contract_fallback event ────────
  {
    const events: { where: string }[] = [];
    const restore = setVoiceContractFallbackSink((e) => void events.push(e));
    // A stored v2 that is NOT the served voice's (calm vs the warm served voice): toEngineSettings throws inside.
    const served = voice({ engine: "openai" });
    const badStored = v2Of(voice({ style: "calm" }));
    const preview = servedCallSpeedOpenai(served, badStored);
    assert.equal(events.length, 0, "the preview path (servedCallSpeedOpenai with a failing stored voice): 0 fallback events");
    assert.equal(preview, servedCallSpeedOpenai(served), "the preview then gives the v1 speed (what the call itself falls back to)");
    toEngineSettings(served, { defaultModel: "gpt-realtime-2", stored: badStored });
    assert.equal(events.length, 1, "the call path (toEngineSettings, default) still records its 1 fallback event");
    // A whole vox page view (OpenAI-served, 5 stops × every language): no engine_settings event either.
    events.length = 0;
    let decides = 0;
    const decide = choiceEngineDeps.decide;
    choiceEngineDeps.decide = async (...a) => {
      decides++;
      return decide(...a);
    };
    rows = { [C_OWN]: v2Of(voice()), [C_NULL]: null };
    await view(C_OWN, "openai");
    const openaiDecides = decides;
    decides = 0;
    await view(C_OWN, "xai");
    const xaiDecides = decides;
    choiceEngineDeps.decide = decide;
    assert.deepEqual(events.filter((e) => e.where === "engine_settings"), [], "a vox page view: 0 engine_settings fallback events");
    restore();
    checks += 4;
    ok(`7. preview: 0 fallback events (v1 speed ${preview}); call path: 1; page-render cost (mock): ${openaiDecides} engine decisions on an all-OpenAI view vs ${xaiDecides} on a Grok one`);
  }

  console.log(`ALL VOX-LISTEN-RATE TESTS PASSED (${checks} checks)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
