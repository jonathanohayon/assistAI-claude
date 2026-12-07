// The « Voix et style » read (lib/voice/connector-voice-view.ts), with
// injected deps (no database, no network). Mock data only.
//   1. the engine: an account on "auto" under each call default (openai /
//      xai / gemini) → that engine, and that engine's controls (OpenAI: speed
//      only for a tenant; Grok / Gemini: none); a connector's own engine;
//      unresolvable → null, no controls, no languages;
//   2. not this account's / deleted / unknown / malformed connector → null;
//   3. ifMatch: stable, changes with the voice, not with name / number,
//      NULL → the constant;
//   4. profile: tenant keys only, even from an admin-keyed voice;
//   5. presets and kept preset markers: the preset's stops, fromPreset;
//   6. admin viewer: warmth / emotion « en test » on every engine; opened;
//   7. languages: fr / en / he only, never es / ar / ru.
// Run with:  npx tsx scripts/tests/connector-voice-view.test.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { STYLE_PRESET_STOPS, voiceV1ToV2 } from "tamara-voice";

import { defaultEngineLanguages } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "../../lib/realtime-provider";
import { choiceEngineDeps, type ChoiceAccountRow } from "../../lib/voice/choice-load";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import {
  connectorVoiceViewDeps,
  loadConnectorVoiceView,
  NULL_VOICE_CONFIG_IF_MATCH,
  voiceConfigIfMatch,
  type ConnectorVoiceViewDeps,
} from "../../lib/voice/connector-voice-view";

const USER = "00000000-0000-4000-8000-00000000a001";
const OTHER = "00000000-0000-4000-8000-00000000a002";
const C_OWN = "00000000-0000-4000-8000-00000000c001";
const C_NULL = "00000000-0000-4000-8000-00000000c002";
const C_DELETED = "00000000-0000-4000-8000-00000000c003";
const C_OTHER = "00000000-0000-4000-8000-00000000c004";
const C_UNKNOWN = "00000000-0000-4000-8000-00000000c0ff";

type Row = { userId: string; voiceConfig: unknown; name: string; number: string | null; deleted: boolean };

function account(realtimeProvider: RealtimeProvider | null, primaryLanguage = "fr"): ChoiceAccountRow {
  return {
    userId: USER,
    voice: "marin",
    model: "gpt-realtime-2",
    speed: 1,
    realtimeProvider,
    voiceProfile: null,
    noiseReductionLevel: null,
    primaryLanguage,
    voiceConfig: null,
  };
}

/** The decision the calls take: `engine` = where the account's "auto" resolves (the call's default). */
function decisionOn(engine: RealtimeProvider): EngineForCall {
  return engine === "openai"
    ? { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" }
    : { apply: true, engine, model: REALTIME_PROVIDER_MODEL[engine], servedModel: "gpt-realtime-2", source: "product" };
}

let cfg: ChoiceAccountRow | null = account(null);
let rows: Record<string, Row> = {};
let opened: Awaited<ReturnType<ConnectorVoiceViewDeps["opened"]>> = {};
let decideEngine: RealtimeProvider | "throw" = "openai";
const alerts: string[] = [];

const deps: ConnectorVoiceViewDeps = {
  ...connectorVoiceViewDeps,
  account: async (userId) => (cfg && cfg.userId === userId ? cfg : null),
  connector: async (userId, id) => {
    const r = rows[id];
    return r && r.userId === userId && !r.deleted ? { voiceConfig: r.voiceConfig } : null;
  },
  engineLanguages: async () => defaultEngineLanguages(),
  opened: () => opened,
};

const voice = (patch: Partial<Voice> = {}): Voice => ({ ...DEFAULT_VOICE, ...patch, advanced: { ...DEFAULT_VOICE.advanced, ...(patch.advanced ?? {}) } });

function reset(own: unknown = voice()) {
  cfg = account(null);
  opened = {};
  decideEngine = "openai";
  rows = {
    [C_OWN]: { userId: USER, voiceConfig: own, name: "Mock bot", number: "+15550000001", deleted: false },
    [C_NULL]: { userId: USER, voiceConfig: null, name: "Mock bot 2", number: null, deleted: false },
    [C_DELETED]: { userId: USER, voiceConfig: voice(), name: "Gone", number: null, deleted: true },
    [C_OTHER]: { userId: OTHER, voiceConfig: voice(), name: "Theirs", number: null, deleted: false },
  };
}

const view = (id: string, viewer: "tenant" | "admin" = "tenant") => loadConnectorVoiceView(USER, id, viewer, deps);
const keys = (v: { display: { controls: { key: string }[] } } | null) => v?.display.controls.map((c) => c.key);

async function main() {
  choiceEngineDeps.decide = async () => {
    if (decideEngine === "throw") throw new TypeError("mock decision failure");
    return { decision: decisionOn(decideEngine) };
  };
  choiceEngineDeps.languages = async () => defaultEngineLanguages();
  choiceEngineDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };

  // ── 1. The engine ─────────────────────────────────────────────────────
  // VP condition: an account on "auto" under each call default.
  const expectTenant: Record<RealtimeProvider, string[]> = { openai: ["speed"], gemini: [], xai: [] };
  for (const e of ["openai", "xai", "gemini"] as const) {
    for (const id of [C_OWN, C_NULL]) {
      reset();
      decideEngine = e;
      const v = await view(id);
      assert.ok(v, `${e}/${id}: a view`);
      assert.equal(v.engine, e, `${e}/${id}: an "auto" account under the ${e} default runs on ${e}`);
      assert.deepEqual(keys(v), expectTenant[e], `${e}/${id}: the tenant controls of ${e}`);
    }
  }
  // A Grok account (its own setting) shows NO speed row to a tenant.
  reset();
  cfg = account("xai");
  decideEngine = "xai";
  let v = await view(C_OWN);
  assert.equal(v?.engine, "xai");
  assert.deepEqual(v?.display.controls, [], "tenant on Grok: no control at all on day one");
  assert.ok(!keys(v)!.includes("speed"), "Grok: no speed row");
  // The engine is never "auto".
  assert.notEqual(v?.engine, "auto");

  // A connector whose own voice names an engine → that engine (on an OpenAI account).
  for (const e of ["gemini", "xai", "openai"] as const) {
    reset(voice({ engine: e }));
    v = await view(C_OWN);
    assert.equal(v?.engine, e, `connector pinned to ${e}`);
  }
  // Pinned connector, decision throwing: the fail-open fallback still names its engine.
  reset(voice({ engine: "gemini" }));
  decideEngine = "throw";
  v = await view(C_OWN);
  assert.equal(v?.engine, "gemini", "decision failure: today's (the pinned engine)");
  assert.ok(alerts.length > 0, "the fail-open alerted");

  // Unresolvable: no agent config → engine null, no controls, no languages.
  reset();
  cfg = null;
  v = await view(C_OWN);
  assert.ok(v);
  assert.equal(v.engine, null);
  assert.deepEqual(v.display, { controls: [], languages: [] });
  assert.ok(v.profile, "the stored profile is still read");
  // The resolution itself throwing → null too.
  // callVoiceForChoice is fail-open (it falls back), so only a throw outside
  // it is unresolvable: an account row whose read throws.
  reset();
  cfg ={ ...account(null), get realtimeProvider(): string {
    throw new Error("mock unreadable row");
  } } as unknown as ChoiceAccountRow;
  v = await view(C_OWN);
  assert.ok(v);
  assert.equal(v.engine, null, "a resolution that throws → engine null");
  assert.deepEqual(v.display, { controls: [], languages: [] });
  console.log("ok: 1. engine (auto × 3 defaults, Grok no speed, pinned, unresolvable)");

  // ── 2. Not a live connector of this account → null ───────────────────
  reset();
  assert.equal(await view(C_OTHER), null, "another account's connector");
  assert.equal(await view(C_DELETED), null, "a deleted connector");
  assert.equal(await view(C_UNKNOWN), null, "an unknown connector");
  assert.equal(await view("not-a-uuid"), null, "a malformed id");
  assert.equal(await loadConnectorVoiceView(OTHER, C_OWN, "tenant", deps), null, "the id of another account");
  assert.equal(await loadConnectorVoiceView(USER, C_OWN, "guest" as "tenant", deps), null, "an unknown viewer");
  console.log("ok: 2. not this account's / deleted / unknown → null");

  // ── 3. ifMatch ────────────────────────────────────────────────────────
  reset();
  const a = (await view(C_OWN))!.ifMatch;
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal((await view(C_OWN))!.ifMatch, a, "stable");
  // Key order does not matter (canonical JSON).
  const reversed = Object.fromEntries(Object.entries(voice()).reverse());
  assert.equal(voiceConfigIfMatch(reversed), a, "same voice, other key order → same ifMatch");
  rows[C_OWN].name = "Renamed bot";
  rows[C_OWN].number = "+15550000099";
  assert.equal((await view(C_OWN))!.ifMatch, a, "a name / number edit leaves it unchanged");
  rows[C_OWN].voiceConfig = voice({ voiceId: "cedar" });
  const b = (await view(C_OWN))!.ifMatch;
  assert.notEqual(b, a, "the voice changed → ifMatch changed");
  rows[C_OWN].voiceConfig = voice({ advanced: { ...DEFAULT_VOICE.advanced, speed: 1.1 } });
  assert.notEqual((await view(C_OWN))!.ifMatch, a, "a nested change counts");
  const n = (await view(C_NULL))!.ifMatch;
  assert.equal(n, NULL_VOICE_CONFIG_IF_MATCH);
  assert.equal(n, createHash("sha256").update("null").digest("hex").slice(0, 16), "NULL → hash of \"null\"");
  console.log("ok: 3. ifMatch");

  // ── 4. profile: tenant keys only ──────────────────────────────────────
  reset(
    voice({
      voiceId: "coral",
      keyTerms: ["Mock term"],
      pronunciations: [{ term: "Mock", sayAs: "mok" }],
      patience: 3,
      engine: "openai",
      advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime-2.1", voiceOverrides: { xai: "Eve" }, speed: 1.2 },
    }),
  );
  v = await view(C_OWN, "admin");
  assert.deepEqual(v?.profile, { voiceId: "coral", engine: "openai", model: "gpt-realtime-2.1" });
  for (const k of Object.keys(v!.profile!)) assert.ok(["voiceId", "style", "language", "engine", "model"].includes(k), `tenant key ${k}`);
  assert.doesNotMatch(JSON.stringify(v), /Mock term|Eve|sayAs|voiceOverrides|keyTerms|patience/, "no admin value anywhere in the view");
  // A connector without its own voice: the account's voice (what its calls speak).
  v = await view(C_NULL);
  assert.equal(v?.profile?.voiceId, "marin");
  console.log("ok: 4. profile carries tenant keys only");

  // ── 5. Presets and kept preset markers ───────────────────────────────
  for (const preset of ["dynamic", "professional", "calm"] as const) {
    reset(voice({ style: preset }));
    v = await view(C_OWN, "admin");
    assert.deepEqual(keys(v), ["speed", "warmth", "emotion"], `${preset}: admin on OpenAI sees all three`);
    for (const c of v!.display.controls) {
      assert.equal(c.stop, STYLE_PRESET_STOPS[preset][c.key], `${preset}.${c.key}: the preset's stop`);
      assert.equal(c.isDefault, false, `${preset}.${c.key}: never « par défaut »`);
      assert.equal(c.fromPreset, true, `${preset}.${c.key}: fromPreset`);
    }
    // A tenant on OpenAI: the speed row only, the preset's stop.
    v = await view(C_OWN);
    assert.deepEqual(v?.display.controls.map(({ key, stop, isDefault, fromPreset }) => ({ key, stop, isDefault, fromPreset })), [
      { key: "speed", stop: STYLE_PRESET_STOPS[preset].speed, isDefault: false, fromPreset: true },
    ]);
  }
  // Kept markers (v2): presetSpeed on the speed, presetTone on warmth / emotion.
  const base = voiceV1ToV2(DEFAULT_VOICE as Parameters<typeof voiceV1ToV2>[0]);
  reset({ ...base, presetSpeed: "dynamic", presetTone: "calm" });
  v = await view(C_OWN, "admin");
  const byKey = Object.fromEntries(v!.display.controls.map((c) => [c.key, c]));
  assert.deepEqual(byKey.speed, { key: "speed", inTest: false, stop: STYLE_PRESET_STOPS.dynamic.speed, isDefault: false, fromPreset: true });
  assert.deepEqual(byKey.warmth, { key: "warmth", inTest: true, stop: STYLE_PRESET_STOPS.calm.warmth, isDefault: false, fromPreset: true });
  assert.deepEqual(byKey.emotion, { key: "emotion", inTest: true, stop: STYLE_PRESET_STOPS.calm.emotion, isDefault: false, fromPreset: true });
  // The default voice: middle stops, « par défaut ».
  reset();
  v = await view(C_OWN);
  assert.deepEqual(v?.display.controls, [{ key: "speed", inTest: false, stop: 2, isDefault: true, fromPreset: false }]);
  console.log("ok: 5. presets + kept markers show the preset's stops, fromPreset");

  // ── 6. Admin viewer: « en test » carried through; the opened gate ────
  for (const e of ["openai", "gemini", "xai"] as const) {
    reset();
    decideEngine = e;
    v = await view(C_OWN, "admin");
    const want = e === "openai" ? [["speed", false], ["warmth", true], ["emotion", true]] : [["warmth", true], ["emotion", true]];
    assert.deepEqual(v?.display.controls.map((c) => [c.key, c.inTest]), want, `admin on ${e}: warmth / emotion « en test »`);
  }
  // The server opens warmth on xai: a tenant sees it, an admin no longer « en test ».
  reset();
  decideEngine = "xai";
  opened = { xai: ["warmth"] };
  assert.deepEqual(keys(await view(C_OWN)), ["warmth"]);
  assert.deepEqual((await view(C_OWN, "admin"))?.display.controls.map((c) => [c.key, c.inTest]), [["warmth", false], ["emotion", true]]);
  // Opened on another engine changes nothing here.
  opened = { gemini: ["warmth", "emotion"] };
  assert.deepEqual(keys(await view(C_OWN)), []);
  console.log("ok: 6. admin « en test » flags, the opened gate");

  // ── 7. Languages: call-start only ─────────────────────────────────────
  const withEs = { ...base, language: { preferred: "es" as const } };
  for (const id of [C_OWN, C_NULL]) {
    reset(withEs);
    v = await view(id);
    assert.deepEqual(v?.display.languages, [
      { code: "fr", isDefault: true },
      { code: "en", isDefault: false },
      { code: "he", isDefault: false },
    ], `${id}: OpenAI offers fr / en / he, default the account's`);
  }
  reset(withEs);
  v = await view(C_OWN);
  assert.deepEqual(v?.profile?.language, { preferred: "es" }, "the stored preferred is read as stored");
  assert.ok(!v!.display.languages.some((l) => ["es", "ar", "ru"].includes(l.code)), "never es / ar / ru");
  // A Hebrew account on OpenAI: he is the default.
  reset();
  cfg = account(null, "he");
  v = await view(C_OWN);
  assert.deepEqual(v?.display.languages.find((l) => l.isDefault), { code: "he", isDefault: true });
  // Grok: the engine's own call languages (the default table: fr / en).
  reset(withEs);
  decideEngine = "xai";
  v = await view(C_OWN);
  assert.deepEqual(v?.display.languages.map((l) => l.code), ["fr", "en"]);
  console.log("ok: 7. languages fr / en / he only");

  // ── 8. The voice → languages catalogue: the resolved engine's voices ──
  // The account's OWN engine is `e` (no override decision): the call serves
  // the connector's voice on it, its override for `e` kept as the spoken name.
  const overridden = (e: RealtimeProvider, name: string) =>
    voice({ advanced: { ...DEFAULT_VOICE.advanced, voiceOverrides: { [e]: name } } });
  const onOwnEngine = (e: RealtimeProvider, name: string) => {
    reset(overridden(e, name));
    cfg = account(e === "openai" ? null : e);
    decideEngine = "openai"; // no override: today's path on the account's engine
  };
  // A catalogue voice of the resolved engine → that engine's languages.
  for (const [e, name, want] of [
    ["openai", "coral", ["fr", "en", "he"]],
    ["xai", "luna", ["fr", "en"]],
    ["gemini", "Kore", ["fr", "en"]],
  ] as const) {
    onOwnEngine(e, name);
    v = await view(C_OWN);
    assert.equal(v?.engine, e);
    assert.deepEqual(v?.display.languages.map((l) => l.code), want, `${e}/${name}: a catalogue voice → the engine's languages`);
  }
  // An unknown voice (not in any catalogue) → no language row.
  for (const e of ["openai", "xai", "gemini"] as const) {
    onOwnEngine(e, "mock-custom-voice");
    v = await view(C_OWN);
    assert.equal(v?.engine, e);
    assert.deepEqual(v?.display.languages, [], `${e}: an unknown voice → []`);
  }
  // A voice of ANOTHER engine's catalogue, spoken on this engine → [].
  for (const [e, name] of [
    ["xai", "Kore"],
    ["gemini", "eve"],
    ["openai", "Sulafat"],
  ] as const) {
    onOwnEngine(e, name);
    v = await view(C_OWN);
    assert.equal(v?.engine, e);
    assert.deepEqual(v?.display.languages, [], `${e}/${name}: another engine's voice → []`);
  }
  // The default deps list exactly each engine's catalogue voices.
  assert.ok("marin" in connectorVoiceViewDeps.voiceLanguages("openai"));
  assert.ok(!("marin" in connectorVoiceViewDeps.voiceLanguages("xai")), "an OpenAI voice is not in Grok's list");
  assert.ok("eve" in connectorVoiceViewDeps.voiceLanguages("xai"));
  assert.ok("Kore" in connectorVoiceViewDeps.voiceLanguages("gemini"));
  console.log("ok: 8. languages per the resolved engine's catalogue voices; unknown / other engine → []");

  console.log("ALL CONNECTOR-VOICE-VIEW TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
