// The « Voix et style » read (lib/voice/connector-voice-view.ts), with
// injected deps (no database, no network). Mock data only.
//   1. the engine: an account on "auto" under each call default (openai /
//      xai / gemini) → that engine, and that engine's controls (voice v2:
//      speed only for a tenant, on every engine); a connector's own engine;
//      unresolvable → null, no controls, no languages;
//   2. not this account's / deleted / unknown / malformed connector → null;
//   3. ifMatch: stable, changes with the voice, not with name / number,
//      NULL → the constant;
//   4. profile: tenant keys only, even from an admin-keyed voice;
//   5. presets and kept preset markers: the preset's stops, fromPreset;
//   6. admin viewer: warmth / emotion « en test » on every engine; opened;
//   7. languages: fr / en / he only, never es / ar / ru;
//  11. (#598) every engine × default / pinned × stored language: the browser's
//      languages ⊆ CALL_START_LANGUAGES, byLanguage keys = them, `served`
//      server-side only and without es / ar / ru.
// Run with:  npx tsx scripts/tests/connector-voice-view.test.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { STYLE_PRESET_STOPS, voiceV1ToV2 } from "tamara-voice";

import { defaultEngineLanguages } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "../../lib/realtime-provider";
import { LEGACY_DEFAULT_OPENAI_MODEL, latestOpenaiModel } from "../../lib/openai-latest-model";
import { inboundCallVoice } from "../../lib/voice/inbound-call-voice";
import { choiceEngineDeps, type ChoiceAccountRow } from "../../lib/voice/choice-load";
import { setVoiceContractFallbackSink } from "../../lib/voice/read";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { PATTERN } from "../tenant-bundle-match.mjs";
import { catalogueIdFor, catalogueVoice, VOICE_CATALOGUE } from "../../lib/voice/catalogue";
import { effectiveEngineVoiceName } from "../../lib/voice/choice";
import { slugForVoice } from "../../lib/voice/voice-slugs";
import { voiceDisplayRank, voiceSlug } from "../../lib/voice/voice-label";
import {
  connectorVoiceViewDeps,
  engineTagFor,
  toBrowserView,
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
const C_OFF = "00000000-0000-4000-8000-00000000c005";

type Row = { userId: string; voiceConfig: unknown; name: string; number: string | null; deleted: boolean; enabled?: boolean };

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
  // #675: no measured figures by default (a unit test never reads the DB); §14b injects some.
  measuredPerMinute: async () => null,
};

/** A profile's tenant keys only (the owner keys are pinned in section 4). */
const tenantPart = (p: object | null | undefined) =>
  p ? Object.fromEntries(Object.entries(p).filter(([k]) => ["voiceId", "style", "language", "engine", "model"].includes(k))) : p;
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
    // Switched off by its owner, not deleted: still the account's connector.
    [C_OFF]: { userId: USER, voiceConfig: voice({ style: "calm" }), name: "Off bot", number: null, deleted: false, enabled: false },
  };
}

const view = (id: string, viewer: "tenant" | "admin" = "tenant") => loadConnectorVoiceView(USER, id, viewer, deps);
const keys = (v: { display: { controls: { key: string }[] } } | null) => v?.display.controls.map((c) => c.key);

async function main() {
  // The reader's fallback events stay in the process (no events row from a unit test).
  setVoiceContractFallbackSink(() => {});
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
  // Voice v2 (tamara-voice 0.6.0): the speed control on every engine.
  const expectTenant: Record<RealtimeProvider, string[]> = { openai: ["speed"], gemini: ["speed"], xai: ["speed"] };
  for (const e of ["openai", "xai", "gemini"] as const) {
    for (const id of [C_OWN, C_NULL]) {
      reset();
      decideEngine = e;
      const v = await view(id);
      assert.ok(v, `${e}/${id}: a view`);
      assert.equal(v.engine, e, `${e}/${id}: an "auto" account under the ${e} default runs on ${e}`);
      assert.deepEqual(keys(v), expectTenant[e], `${e}/${id}: the tenant controls of ${e}`);
      const kind = { openai: "exact", xai: "steps", gemini: "asked" }[e];
      assert.equal(v.display.controls[0].speedKind, kind, `${e}/${id}: how it takes the speed`);
      for (const entry of Object.values(v.byLanguage ?? {})) assert.ok(entry.controls.find((c) => c.key === "speed")?.speedKind, `${e}/${id}: each language's entry says it`);
    }
  }
  // A Grok account (its own setting) shows the speed row to a tenant (voice v2: Grok's native speed), nothing else.
  reset();
  cfg = account("xai");
  decideEngine = "xai";
  let v = await view(C_OWN);
  assert.equal(v?.engine, "xai");
  assert.deepEqual(keys(v), ["speed"], "tenant on Grok: the speed row only");
  // The engine is never "auto".
  assert.notEqual(v?.engine, "auto");

  // A connector on GPT-Live: an instruction where GPT-Live is served, OpenAI's real speed where it is not.
  const liveSwitch = process.env.GPT_LIVE_SERVED;
  for (const [lang, on, kind] of [["fr", "on", "asked"], ["he", "on", "exact"], ["fr", "off", "exact"]] as const) {
    reset(voice({ engine: "openai_live" as Voice["engine"] }));
    cfg = account(null, lang);
    process.env.GPT_LIVE_SERVED = on;
    v = await view(C_OWN);
    assert.equal(v?.display.controls[0]?.speedKind, kind, `GPT-Live connector, ${lang}, switch ${on}`);
  }
  if (liveSwitch === undefined) delete process.env.GPT_LIVE_SERVED;
  else process.env.GPT_LIVE_SERVED = liveSwitch;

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

  // ── 4. profile: tenant keys + the owner keys (never an engine setting) ──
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
  // The owner keys (lib/voice/owner-voice-edit.ts) are carried as stored (vox more settings, VP 17/12).
  const D = DEFAULT_VOICE;
  assert.deepEqual(v?.profile, {
    voiceId: "coral",
    engine: "openai",
    model: "gpt-realtime-2.1",
    patience: 3,
    bargeIn: D.bargeIn,
    noiseReduction: D.noiseReduction,
    languageLock: D.languageLock,
    keyTerms: ["Mock term"],
    pronunciations: [{ term: "Mock", sayAs: "mok" }],
    advanced: { minInterruptionMs: D.advanced.minInterruptionMs, idleHangupSec: D.advanced.idleHangupSec, maxDurationMin: D.advanced.maxDurationMin, speed: 1.2 },
  });
  const OWNER = ["patience", "bargeIn", "noiseReduction", "languageLock", "keyTerms", "pronunciations", "advanced"];
  for (const k of Object.keys(v!.profile!)) assert.ok(["voiceId", "style", "language", "engine", "model", ...OWNER].includes(k), `tenant / owner key ${k}`);
  assert.deepEqual(Object.keys(v!.profile!.advanced!).sort(), ["idleHangupSec", "maxDurationMin", "minInterruptionMs", "speed"], "advanced: the owner keys only");
  assert.doesNotMatch(JSON.stringify(v), /Eve|voiceOverrides|openai[A-Z]|grokReasoning|fillers|speakingStyle|languageHint/, "no engine setting anywhere in the view");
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
  assert.deepEqual(byKey.speed, { key: "speed", inTest: false, stop: STYLE_PRESET_STOPS.dynamic.speed, isDefault: false, fromPreset: true, speedKind: "exact" });
  assert.deepEqual(byKey.warmth, { key: "warmth", inTest: true, stop: STYLE_PRESET_STOPS.calm.warmth, isDefault: false, fromPreset: true });
  assert.deepEqual(byKey.emotion, { key: "emotion", inTest: true, stop: STYLE_PRESET_STOPS.calm.emotion, isDefault: false, fromPreset: true });
  // The default voice: middle stops, « par défaut ».
  reset();
  v = await view(C_OWN);
  assert.deepEqual(v?.display.controls, [{ key: "speed", inTest: false, stop: 2, isDefault: true, fromPreset: false, speedKind: "exact" }]);
  console.log("ok: 5. presets + kept markers show the preset's stops, fromPreset");

  // ── 6. Admin viewer: « en test » carried through; the opened gate ────
  for (const e of ["openai", "gemini", "xai"] as const) {
    reset();
    decideEngine = e;
    v = await view(C_OWN, "admin");
    // Voice v2: the speed row on every engine.
    const want = [["speed", false], ["warmth", true], ["emotion", true]];
    assert.deepEqual(v?.display.controls.map((c) => [c.key, c.inTest]), want, `admin on ${e}: warmth / emotion « en test »`);
  }
  // The server opens warmth on xai: a tenant sees it, an admin no longer « en test ».
  reset();
  decideEngine = "xai";
  opened = { xai: ["warmth"] };
  assert.deepEqual(keys(await view(C_OWN)), ["speed", "warmth"]);
  assert.deepEqual((await view(C_OWN, "admin"))?.display.controls.map((c) => [c.key, c.inTest]), [["speed", false], ["warmth", false], ["emotion", true]]);
  // Opened on another engine changes nothing here.
  opened = { gemini: ["warmth", "emotion"] };
  assert.deepEqual(keys(await view(C_OWN)), ["speed"]);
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
  // Grok: every language a call can be SERVED in (#598, VP 08/12): Grok's own
  // (the default table: fr / en) + he, which the ENGINE × LANGUAGE fallback serves on OpenAI.
  reset(withEs);
  decideEngine = "xai";
  v = await view(C_OWN);
  assert.deepEqual(v?.display.languages.map((l) => l.code), ["fr", "en", "he"]);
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
    // + he: served on OpenAI by the fallback (#598).
    ["xai", "luna", ["fr", "en", "he"]],
    ["gemini", "Kore", ["fr", "en", "he"]],
  ] as const) {
    onOwnEngine(e, name);
    v = await view(C_OWN);
    assert.equal(v?.engine, e);
    assert.deepEqual(v?.display.languages.map((l) => l.code), want, `${e}/${name}: a catalogue voice → the engine's languages`);
  }
  // An unknown voice (not in any catalogue) → no language row on its own
  // engine; on Gemini / Grok, he stays offered: its calls are served on OpenAI
  // (the fallback), with the catalogue voice the fallback maps it to (#598).
  for (const e of ["openai", "xai", "gemini"] as const) {
    onOwnEngine(e, "mock-custom-voice");
    v = await view(C_OWN);
    assert.equal(v?.engine, e);
    assert.deepEqual(v?.display.languages, e === "openai" ? [] : [{ code: "he", isDefault: true }], `${e}: an unknown voice → its engine's languages none`);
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
    assert.deepEqual(v?.display.languages, e === "openai" ? [] : [{ code: "he", isDefault: true }], `${e}/${name}: another engine's voice → none of its engine's (he: served on OpenAI)`);
  }
  // The default deps list exactly each engine's catalogue voices.
  assert.ok("marin" in connectorVoiceViewDeps.voiceLanguages("openai"));
  assert.ok(!("marin" in connectorVoiceViewDeps.voiceLanguages("xai")), "an OpenAI voice is not in Grok's list");
  assert.ok("eve" in connectorVoiceViewDeps.voiceLanguages("xai"));
  assert.ok("Kore" in connectorVoiceViewDeps.voiceLanguages("gemini"));
  console.log("ok: 8. languages per the resolved engine's catalogue voices; unknown / other engine → []");

  // ── 9. A switched-off (enabled = false), non-deleted agent → a FULL view ─
  reset();
  for (const viewer of ["tenant", "admin"] as const) {
    v = await view(C_OFF, viewer);
    assert.ok(v, `${viewer}: a switched-off agent still has a view`);
    assert.equal(v.engine, "openai");
    assert.deepEqual(tenantPart(v.profile), { voiceId: "marin", engine: "auto", model: null });
    assert.equal(v.ifMatch, voiceConfigIfMatch(rows[C_OFF].voiceConfig));
    assert.deepEqual(keys(v), viewer === "tenant" ? ["speed"] : ["speed", "warmth", "emotion"]);
    assert.ok(v.display.controls.every((c) => c.fromPreset), "its calm preset shows");
    assert.deepEqual(v.display.languages.map((l) => l.code), ["fr", "en", "he"]);
  }
  console.log("ok: 9. a switched-off, non-deleted agent → a full view");

  // ── 10. The resolved model, the engine tag, the browser view ─────────
  const leaks = (x: unknown) => JSON.stringify(x).match(PATTERN);
  const tags = new Set<string>();
  for (const e of ["openai", "xai", "gemini"] as const) {
    const t = engineTagFor(e, "mock-model");
    assert.match(t, /^[0-9a-f]{12}$/);
    assert.equal(engineTagFor(e, "mock-model"), t, `${e}: stable`);
    assert.equal(t, createHash("sha256").update(`engine:${e}|model:mock-model`).digest("hex").slice(0, 12));
    tags.add(t);
  }
  assert.equal(tags.size, 3, "distinct per engine");
  assert.notEqual(engineTagFor("openai", "gpt-realtime-2"), engineTagFor("openai", "gpt-realtime-2.1"), "same engine, another model → another tag");
  const browserTags = new Set<string>();
  for (const e of ["openai", "xai", "gemini"] as const) {
    reset();
    decideEngine = e;
    const server = (await view(C_OWN, "admin"))!;
    // OpenAI on the column default = the supplier's latest offered model (lib/openai-latest-model.ts).
    assert.equal(server.model, e === "openai" ? latestOpenaiModel() : REALTIME_PROVIDER_MODEL[e], `${e}: the model the call runs on`);
    assert.ok(leaks(server), `${e}: the server view does name the engine (the matcher works)`);
    const b = toBrowserView(server);
    // #598: byLanguage is ADDITIVE; the server-only `served` never reaches the browser.
    assert.deepEqual(Object.keys(b).sort(), ["byLanguage", "display", "engineTag", "ifMatch", "profile"]);
    assert.ok(server.served && !("served" in b), `${e}: served stays server-side`);
    assert.deepEqual(Object.keys(b.byLanguage), b.display.languages.map((l) => l.code), `${e}: one entry per offered language`);
    assert.equal(b.byLanguage.fr?.engineTag, b.engineTag, `${e}: the call's own language (fr) → today's tag`);
    assert.equal(b.engineTag, engineTagFor(e, server.model!));
    // Here the engine comes from an ENGINE DECISION (an override: choiceEngineDeps.decide → e) over an OpenAI
    // account: the browser names the stored voice on the engine the account CHOSE (OpenAI: marin = « liat »),
    // never the overriding engine's voice (Grok eve « ella », Gemini Sulafat « rose »: the mutant).
    assert.deepEqual(tenantPart(b.profile), { voiceId: "liat" }, `${e}: no profile.engine / model; the CHOSEN engine's voice as its SLUG (#666)`);
    assert.equal(b.profile?.patience, DEFAULT_VOICE.patience, `${e}: the owner keys reach the browser`);
    if (e !== "openai") assert.notEqual(voiceSlug(catalogueIdFor(e, effectiveEngineVoiceName(DEFAULT_VOICE, e))!), "liat", `${e}: mutant (the resolved engine's voice) → another slug`);
    assert.equal(server.profile?.voiceId, "marin", `${e}: the server view keeps the stored value`);
    assert.ok(!/voice-\d{3}/.test(JSON.stringify(b)), `${e}: no id of ours in the browser view (#666)`);
    for (const entry of Object.values(b.byLanguage)) for (const v of entry!.voices) {
      assert.deepEqual(Object.keys(v).filter((k) => k !== "best").sort(), ["gender", "label", "recommended", "slug"], `${e}: a browser voice = slug, label, gender, recommended (+ best)`);
      if ("best" in v) assert.equal(v.best, true, `${e}: best only when true`);
    }
    assert.deepEqual(b.display, server.display);
    assert.equal(b.ifMatch, server.ifMatch);
    assert.equal(leaks(b), null, `${e}: no supplier / internal word in the browser view`);
    browserTags.add(b.engineTag!);
  }
  assert.equal(browserTags.size, 3);
  // An admin model change on OpenAI changes the tag; the same config keeps it.
  reset();
  const t2 = toBrowserView((await view(C_OWN))!).engineTag;
  assert.equal(toBrowserView((await view(C_OWN))!).engineTag, t2, "stable");
  // (A model other than the latest offered one: the column default now serves the latest.)
  cfg = { ...account(null), model: "gpt-realtime-mini" };
  const v21 = (await view(C_OWN))!;
  assert.equal(v21.model, "gpt-realtime-mini");
  assert.notEqual(toBrowserView(v21).engineTag, t2, "model change → tag change");
  // A connector pinned to a model (admin): that model.
  reset(voice({ advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime-2.1" } }));
  assert.equal((await view(C_OWN))!.model, "gpt-realtime-2.1");
  // Engine null → model null, engineTag null.
  reset();
  cfg = null;
  const nul = (await view(C_OWN))!;
  assert.equal(nul.engine, null);
  assert.equal(nul.model, null);
  const bn = toBrowserView(nul);
  assert.equal(bn.engineTag, null);
  assert.deepEqual(bn.display, { controls: [], languages: [] });
  assert.equal(leaks(bn), null);
  console.log("ok: 10. model, engine tag, browser view");

  // ── 11. Languages filtered AT THE SOURCE (#598) ─────────────────────────
  // Every engine, default (the account's) and pinned (the agent's own), ×
  // every stored agent language: the browser's languages are call-start ones
  // only, byLanguage has exactly those keys, `served` never reaches a browser
  // and the server's own map carries no es / ar / ru.
  {
    const { CALL_START_LANGUAGES } = await import("tamara-voice/catalogue");
    const start = new Set<string>(CALL_START_LANGUAGES);
    let n = 0;
    let orderChecks = 0;
    const catalogueOrder = (id: string) => VOICE_CATALOGUE.findIndex((v) => v.id === id);
    let engineBlindWrong = 0;
    let fallbackCases = 0;
    for (const e of ["openai", "gemini", "xai"] as const) {
      for (const mode of ["default", "pinned"] as const) {
        for (const lang of [null, "fr", "he", "en", "es", "ar", "ru"] as const) {
          const what = `${e} ${mode} × ${lang ?? "no language"}`;
          const v2 = voiceV1ToV2(voice(mode === "pinned" ? { engine: e } : {}));
          reset(lang ? { ...v2, language: { preferred: lang } } : v2);
          cfg = account(mode === "default" && e !== "openai" ? e : null);
          const server = (await view(C_OWN))!;
          const b = toBrowserView(server);
          const codes = b.display.languages.map((l) => l.code);
          assert.ok(codes.length > 0 && codes.every((c) => start.has(c)), `${what}: display.languages ⊆ the call-start languages (${codes})`);
          assert.deepEqual(Object.keys(b.byLanguage), codes, `${what}: byLanguage keys = display.languages codes`);
          const body = JSON.stringify(b);
          assert.ok(!("served" in b) && !body.includes('"served"'), `${what}: served never in a browser body`);
          assert.deepEqual(Object.keys(server.served ?? {}).filter((k) => k !== "auto" && !start.has(k)), [], `${what}: the server's served map has no es / ar / ru key`);
          // #666: the browser names the stored voice by its slug ON THE ENGINE THE ACCOUNT CHOSE (pinned: e; default:
          // the account's, e), never the RESOLVED engine (a language fallback serves another) nor the OpenAI-column name.
          if (server.engine && server.profile) {
            assert.ok(server.profileVoice, `${what}: the chosen engine's voice id`);
            assert.equal(catalogueVoice(server.profileVoice!)!.engine, e, `${what}: the voice of the CHOSEN engine's block`);
            assert.equal(b.profile!.voiceId, voiceSlug(server.profileVoice!), `${what}: the browser's slug = the chosen engine's voice`);
            if (voiceSlug(server.profileVoice!) !== slugForVoice(server.profile.voiceId)) engineBlindWrong++;
            if (server.engine !== e) {
              // A fallback serves another engine: the mutant (the RESOLVED engine's voice) would name another voice.
              const resolvedVoice = catalogueIdFor(server.engine, effectiveEngineVoiceName(voice(mode === "pinned" ? { engine: e } : {}), server.engine));
              assert.notEqual(voiceSlug(resolvedVoice!), b.profile!.voiceId, `${what}: mutant (the resolved engine ${server.engine}) → another voice`);
              fallbackCases++;
            }
          }
          // Each list keeps main's order where main served it: the SERVER list in catalogue order (as main's
          // tenantVoiceChoice); the BROWSER list in the pickers' display order (main's client sort, now done
          // in the server's projection: the page has no id to sort by). Each language, he included.
          for (const [l, entry] of Object.entries(server.byLanguage ?? {})) {
            const ids = entry!.voices.map((x) => x.id);
            assert.deepEqual(ids, [...ids].sort((x, y) => catalogueOrder(x) - catalogueOrder(y)), `${what} ${l}: the server list in catalogue order (main's)`);
            assert.deepEqual(b.byLanguage[l as keyof typeof b.byLanguage]!.voices.map((x) => x.slug), [...ids].sort((x, y) => voiceDisplayRank(x) - voiceDisplayRank(y)).map((x) => voiceSlug(x)), `${what} ${l}: the browser list in display order`);
            orderChecks++;
          }
          n++;
        }
      }
    }
    // The two accounts by name: a default Grok one offers fr / en AND he; an OpenAI one fr / en / he.
    for (const [e, want] of [["xai", ["fr", "en", "he"]], ["openai", ["fr", "en", "he"]]] as const) {
      reset();
      cfg = account(e === "openai" ? null : e);
      assert.deepEqual(toBrowserView((await view(C_OWN))!).display.languages.map((l) => l.code), want, `a default ${e} account`);
    }
    // The display order is not the catalogue order (mutant: the catalogue order would pass a weaker check).
    const cat = ["voice-101", "voice-102", "voice-103", "voice-104", "voice-112"];
    assert.notDeepEqual(cat, [...cat].sort((x, y) => voiceDisplayRank(x) - voiceDisplayRank(y)), "presence: catalogue order ≠ display order (the two checks above can tell them apart)");
    assert.ok(orderChecks > 100, `${orderChecks} served lists checked`);
    assert.ok(fallbackCases > 0, `presence: ${fallbackCases} fallback cases (resolved ≠ chosen) were checked`);
    assert.ok(engineBlindWrong > 0, `mutant: an engine-blind slug (of the stored OpenAI-column name) is WRONG in ${engineBlindWrong} Gemini / Grok cases`);
    console.log(`ok: 11. ${n} engine × pin × stored-language cases: call-start languages only, byLanguage keys = them, served server-side only, no es / ar / ru; ${orderChecks} served lists: server in catalogue order, browser in display order`);
  }

  // ── 12. An OpenAI-served DEFAULT agent: the view names the model the call sends = the latest ──
  {
    const latest = latestOpenaiModel();
    const defaults: Array<[string, Voice]> = [
      ["follows the account (auto)", voice()],
      ["explicit OpenAI, no model", voice({ engine: "openai" })],
      ["explicit OpenAI, the legacy default id", voice({ engine: "openai", advanced: { ...DEFAULT_VOICE.advanced, model: LEGACY_DEFAULT_OPENAI_MODEL } })],
    ];
    for (const [label, own] of defaults) {
      reset(own);
      // The call: the same pipeline as buildInboundConfig (decision 5 + the guard + the served-engine step).
      const call = inboundCallVoice({ config: cfg!, connectorVoice: own, decision: decisionOn("openai"), languages: defaultEngineLanguages() }).voice;
      assert.equal(call.advanced.model, latest, `${label}: the call sends the latest offered model`);
      for (const choiceOn of [false, true]) {
        const v = (await loadConnectorVoiceView(USER, C_OWN, "admin", { ...deps, engineChoiceOn: () => choiceOn }))!;
        assert.equal(v.engine, "openai");
        assert.equal(v.model, call.advanced.model, `${label} (switch ${choiceOn}): view.model = the call's model`);
        const served = Object.values(v.served ?? {});
        assert.ok(served.length > 0, `${label}: served per language`);
        for (const sv of served) assert.deepEqual(sv, { engine: "openai", model: latest }, `${label} (switch ${choiceOn}): served = the call's model`);
        assert.equal(toBrowserView(v).engineTag, engineTagFor("openai", latest), `${label}: the tag is the call's model's`);
        if (choiceOn) {
          // M3: the served display per option names what the call sends; no option names the legacy id.
          for (const sv of Object.values(v.servedByOption!.auto)) assert.equal(sv!.model, latest, `${label}: auto option served`);
          for (const [, pair] of Object.entries(v.optionPairs ?? {})) assert.notEqual(pair.model, LEGACY_DEFAULT_OPENAI_MODEL, `${label}: no option pair names the legacy id`);
          for (const e of Object.values(v.byOption!.auto.byLanguage)) assert.equal(e!.served?.raw, latest, `${label}: the auto entries' served display = the latest`);
        }
      }
    }
  }
  console.log("ok: 12. an OpenAI-served default agent: view.served = the call's model = the latest offered");

  // ── 13. The vox ADMIN view's option pairs, pinned ─────────────────────
  {
    const { offeredModels } = await import("tamara-voice/catalogue");
    const want = [
      { engine: "openai", model: offeredModels("openai")[0] },
      { engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini },
      { engine: "xai", model: REALTIME_PROVIDER_MODEL.xai },
    ];
    const key = (p: { engine: string; model: string }) => `${p.engine}|${p.model}`;
    for (const own of [voice(), voice({ engine: "openai" })]) {
      reset(own);
      const v = (await loadConnectorVoiceView(USER, C_OWN, "admin", { ...deps, engineChoiceOn: () => true }))!;
      const pairs = Object.values(v.optionPairs ?? {});
      assert.equal(new Set(pairs.map(key)).size, pairs.length, "no duplicate option pair");
      assert.deepEqual(pairs.map(key).sort(), want.map(key).sort(), `admin view (${own.engine}): exactly the offered + admin pairs`);
      assert.ok(!pairs.some((p) => p.model === LEGACY_DEFAULT_OPENAI_MODEL), "never the legacy default id");
    }
  }
  console.log("ok: 13. the vox admin view offers exactly openai (latest offered), gemini, xai");

  // ── 14. The admin « Moteur vocal » select's per-option cost: ADMIN RESPONSE ONLY ──
  // Through the REAL GET handler (getConnectorVoice → toBrowserView), switch on, a vox site.
  {
    reset();
    const { getConnectorVoice } = await import("../../lib/voice/connector-voice-save");
    const stored = { openai: { [latestOpenaiModel()]: 0.07 }, gemini: {}, xai: {} };
    const get = async (viewer: "tenant" | "admin") => {
      const res = await getConnectorVoice({ userId: USER, connectorId: C_OWN, viewer, site: "vox" }, {
        view: (u: string, c: string, v: "tenant" | "admin", op: Awaited<ReturnType<ConnectorVoiceViewDeps["opened"]>>) =>
          loadConnectorVoiceView(u, c, v, { ...deps, opened: () => op, engineChoiceOn: () => true, storedPerMinute: async () => stored }),
        opened: async () => ({}),
        logError: async () => {},
      } as unknown as Parameters<typeof getConnectorVoice>[1]);
      assert.equal(res.status, 200, viewer);
      return { text: await res.text() };
    };
    const admin = await get("admin");
    const a = JSON.parse(admin.text) as { engineChoice?: { options: Array<{ key: string; group: string; cost?: unknown }> } };
    // Presence control: the admin response carries a cost on EVERY option.
    assert.ok(a.engineChoice && a.engineChoice.options.length >= 3, "sensor: the admin response has the engine options");
    assert.ok(a.engineChoice.options.every((o) => "cost" in o), "admin: every option carries `cost`");
    const costs = a.engineChoice.options.map((o) => o.cost);
    assert.ok(costs.some((c) => JSON.stringify(c) === JSON.stringify({ usdPerMinute: 0.07, source: "stored" })), "a stored key wins (shown as stored)");
    assert.ok(costs.some((c) => JSON.stringify(c) === JSON.stringify({ usdPerMinute: 0.014, source: "code", kind: "floor" })), "gemini: the code floor");
    assert.ok(costs.some((c) => JSON.stringify(c) === JSON.stringify({ usdPerMinute: 0.08, source: "code", kind: "published" })), "grok: published");
    // The TENANT response: the same view, NO cost anywhere (the response, not only the render).
    const tenant = await get("tenant");
    const t = JSON.parse(tenant.text) as { engineChoice?: { options: unknown[] } };
    assert.ok(t.engineChoice && t.engineChoice.options.length >= 1, "sensor: the tenant response has engine options too");
    assert.doesNotMatch(tenant.text, /"cost"|usdPerMinute|"floor"|"published"/, "tenant: no cost field in the response at all");
    console.log("ok: 14. the « Moteur vocal » options carry `cost` in the ADMIN response only (stored wins; the tenant response has none)");
  }

  // ── 14b. #675: a MEASURED figure reaches the admin options (stored still wins); never the tenant ──
  {
    reset();
    const { getConnectorVoice } = await import("../../lib/voice/connector-voice-save");
    const { foldMeasuredPerMinute } = await import("../../lib/finance/measured-per-minute");
    const gem = REALTIME_PROVIDER_MODEL.gemini;
    // 10 Gemini calls of 180 s at $0.06: 30 min, $0.60 → $0.02 / min. Mock figures.
    const measured = foldMeasuredPerMinute(Array.from({ length: 10 }, () => ({ provider: "gemini", model: gem, seconds: 180, costUsd: 0.06 })));
    const stored = { openai: { [latestOpenaiModel()]: 0.07 }, gemini: {}, xai: {} };
    const get = async (viewer: "tenant" | "admin", m: typeof measured | null) => {
      const res = await getConnectorVoice({ userId: USER, connectorId: C_OWN, viewer, site: "vox" }, {
        view: (u: string, c: string, v: "tenant" | "admin", op: Awaited<ReturnType<ConnectorVoiceViewDeps["opened"]>>) =>
          loadConnectorVoiceView(u, c, v, { ...deps, opened: () => op, engineChoiceOn: () => true, storedPerMinute: async () => stored, measuredPerMinute: async () => m }),
        opened: async () => ({}),
        logError: async () => {},
      } as unknown as Parameters<typeof getConnectorVoice>[1]);
      assert.equal(res.status, 200, viewer);
      return await res.text();
    };
    const costs = (text: string) => (JSON.parse(text) as { engineChoice: { options: Array<{ group: string; cost?: unknown }> } }).engineChoice.options.map((o) => o.cost);
    const admin = costs(await get("admin", measured));
    const want = { source: "measured", calls: 10, minutes: 30, windowDays: 30 };
    const gemCost = admin.find((c) => !!c && (c as { source?: string }).source === "measured") as { usdPerMinute: number } | undefined;
    assert.ok(gemCost, "admin: the Gemini option is measured");
    assert.deepEqual({ ...gemCost, usdPerMinute: undefined }, { ...want, usdPerMinute: undefined });
    assert.ok(Math.abs(gemCost.usdPerMinute - 0.02) < 1e-12);
    assert.ok(admin.some((c) => JSON.stringify(c) === JSON.stringify({ usdPerMinute: 0.07, source: "stored" })), "stored still wins for OpenAI");
    // Presence control: the same view without the measured map shows Gemini's code floor.
    const plain = costs(await get("admin", null));
    assert.ok(plain.some((c) => JSON.stringify(c) === JSON.stringify({ usdPerMinute: 0.014, source: "code", kind: "floor" })), "sensor: no map → the floor");
    assert.ok(!plain.some((c) => !!c && (c as { source?: string }).source === "measured"), "no map → nothing measured");
    const tenant = await get("tenant", measured);
    assert.doesNotMatch(tenant, /"cost"|usdPerMinute|measured|"calls"|windowDays/, "tenant: nothing, even with a measured map");
    console.log("ok: 14b. a measured figure reaches the ADMIN options only (stored wins; no map → the code figure; tenant: none)");
  }

  console.log("ALL CONNECTOR-VOICE-VIEW TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
