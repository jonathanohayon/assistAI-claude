// The vox « Voix et style » MORE settings: the owner keys of an agent's voice
// (lib/voice/owner-voice-edit.ts) through the save (PATCH /api/vox/connectors/[id]/voice
// and the one-request /save), into THAT connector's served call config, and back
// in the browser view. No database: fake deps around the real save, the real
// stored-voice reader, the real view profile and the REAL served-config steps
// of a connector route (lib/connectors/route.ts connectorServing →
// lib/agent/inbound-served-engine.ts inboundServedVoice → inboundServedEngine,
// as lib/agent/session-config/inbound.ts composes them).
//   1. PINS (main 2de68f82's output, captured by running THIS section on that
//      tree with --print-pins): an untouched agent (no own voice), agents saved
//      with tenant keys only, and the account's reception → the served config
//      is byte-identical (sha256 of its JSON);
//   2. each owner key edited on agent A → in A's served config; agent B of the
//      same account and the account's reception: byte-unchanged; the stored
//      voice changed at THAT key only (every unedited key kept);
//   3. each key at its limit → saved; over it → 400 invalid_profile with its
//      NEUTRAL id, nothing written;
//   4. a tenant sending an engine (admin) key → 400 invalid_profile with its
//      neutral id, nothing written, no supplier word in the body;
//   5. the browser view carries the saved owner values, never an engine
//      setting nor a supplier word;
//   6. the /save route: the same keys land through prepareConnectorVoiceSave.
// fetch is replaced BEFORE any import (the test fails on a network attempt).
// Mock data only. Run with:  npx tsx scripts/tests/vox-voice-owner-keys.test.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";

let networkAttempts = 0;
globalThis.fetch = (async () => {
  networkAttempts++;
  throw new Error("test: no network");
}) as typeof fetch;

const PRINT_PINS = process.argv.includes("--print-pins");

const UID = "00000000-0000-4000-8000-00000000a001";
const CA = "00000000-0000-4000-8000-00000000c00a";
const CB = "00000000-0000-4000-8000-00000000c00b";
const PHONE = "00000000-0000-4000-8000-00000000f001";
const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** main 2de68f82 (section 1 run there with --print-pins). */
const MAIN_PINS: Record<string, string> = {
  "untouched": "26b3e6fe6449430fb7830615aa4baa3a4b77858e2dd23d27af5c68d5a2f16a5f",
  "reception": "26b3e6fe6449430fb7830615aa4baa3a4b77858e2dd23d27af5c68d5a2f16a5f",
  "tenant-speed-stored": "07d92efd6258fa2fa1043402b94b6dcf7053e71a6610a89253a5f73476d67f1b",
  "tenant-speed": "f9c4e1142156809256f78f2a0df04adef9034e1a349ee4fad42a5553638e11b6",
  "tenant-voice-stored": "5a48e33604d05b3e0402df83f124b73d3617f5e229356d641773e32655ff4a6f",
  "tenant-voice": "5f282f87a5225787fb96bdfb8b0abb4e7b18e4cfd0ddae76c6ef1ffac800197c",
  "tenant-empty-stored": "f1b15bbaeba6dc12541f9fe2a858eabba639df202f723108bc2c8ae3791696a6",
  "tenant-empty": "26b3e6fe6449430fb7830615aa4baa3a4b77858e2dd23d27af5c68d5a2f16a5f",
};

async function main() {
  // Modules that exist on main (section 1 runs on main's tree too).
  const { connectorServing } = await import("../../lib/connectors/route");
  const { inboundCallLanguages, inboundServedEngine, inboundServedVoice } = await import("../../lib/agent/inbound-served-engine");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  const { DEFAULT_ENGINE_LANGUAGES } = await import("../../lib/engine-languages");
  const { storedVoiceRow } = await import("../../lib/voice/read");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { saveConnectorVoice } = await import("../../lib/voice/connector-voice-save");
  const { engineTagFor, NULL_VOICE_CONFIG_IF_MATCH, voiceConfigIfMatch, tenantVoiceProfile, toBrowserView } = await import("../../lib/voice/connector-voice-view");
  type Deps = import("../../lib/voice/connector-voice-save").ConnectorVoiceDeps;
  type View = import("../../lib/voice/connector-voice-view").ConnectorVoiceView;
  type DecideDeps = import("../../lib/engine-override-load").DecideDeps;
  type AccountConfig = import("../../lib/tenant").ResolvedTenant["config"];

  // ── The world: one vox account, two agents, its reception ──────────────
  const config = {
    userId: UID,
    voice: "marin",
    model: "gpt-realtime-2",
    speed: 1,
    realtimeProvider: "openai",
    voiceProfile: null,
    noiseReductionLevel: null,
    primaryLanguage: "fr",
    personaConfig: null,
    voiceConfig: null,
  } as unknown as AccountConfig;
  const rows = new Map<string, { voiceConfig: unknown }>();
  let writes = 0;
  const MODEL = "mock-model-1";
  const TAG = engineTagFor("openai", MODEL);
  const fakeView = (c: string): View | null => {
    const row = rows.get(c);
    if (!row) return null;
    const ifMatch = row.voiceConfig == null ? NULL_VOICE_CONFIG_IF_MATCH : voiceConfigIfMatch(row.voiceConfig);
    // The REAL profile reader (the connector's own voice, else the account's).
    return { profile: tenantVoiceProfile(row.voiceConfig ?? DEFAULT_VOICE), engine: "openai", model: MODEL, ifMatch, display: { controls: [], languages: [] } };
  };
  const deps: Deps = {
    connector: async (u, c) => (u === UID && rows.has(c) ? { voiceConfig: rows.get(c)!.voiceConfig } : null),
    view: async (u, c) => (u === UID ? fakeView(c) : null),
    accountVoice: async () => DEFAULT_VOICE,
    opened: async () => ({}),
    consume: async () => ({ ok: true }),
    write: async (u, c, expected, next) => {
      const row = rows.get(c);
      if (u !== UID || !row || JSON.stringify(row.voiceConfig ?? null) !== JSON.stringify(expected ?? null)) return false;
      row.voiceConfig = clone(next);
      writes++;
      return true;
    },
    logError: async () => {},
    engineChoiceOn: () => false,
  };
  const reset = () => {
    rows.clear();
    rows.set(CA, { voiceConfig: null });
    rows.set(CB, { voiceConfig: null });
    writes = 0;
  };
  const ifMatchOf = (c: string) => fakeView(c)!.ifMatch;
  const save = (c: string, profile: unknown, viewer: "tenant" | "admin" = "tenant") =>
    saveConnectorVoice(
      new Request("http://localhost/api/vox/connectors/x/voice", { method: "PATCH", body: JSON.stringify({ profile, engineTag: TAG, ifMatch: ifMatchOf(c) }), headers: { "content-type": "application/json" } }),
      { userId: UID, connectorId: c, viewer, site: "vox" },
      deps,
    );

  // ── The served call config, the call path's own steps ───────────────────
  const decide: DecideDeps = {
    overrides: async () => noEngineOverrides(),
    entitled: async () => ["reception"],
    languages: async () => DEFAULT_ENGINE_LANGUAGES,
    clientSalesOverride: async () => null,
  };
  /** A connector route's served config (c = a connector id), or the account's own reception (c = null). */
  async function served(c: string | null) {
    const serving = c
      ? connectorServing({ id: c, url: "https://agent.example.com/hook", mode: "voice", secret: "mock-plain-secret", voiceConfig: rows.get(c)!.voiceConfig, enabled: true, phoneNumberId: PHONE })
      : null;
    const connectorVoice = serving?.voice ?? null;
    const agentVoiceV2 = serving?.voice ? (serving.voiceV2 ?? null) : null;
    const { callLanguage, callSpoken } = inboundCallLanguages(config, agentVoiceV2);
    const { voice, languages } = await inboundServedVoice({ userId: UID, config, voiceRow: config, connectorVoice, agentVoiceV2, alert: async () => true, deps: decide });
    const { servedEngine } = inboundServedEngine(voice, {
      config,
      callLanguage,
      callSpoken,
      route: c ? "connector" : "account",
      stored: {
        stored: c && connectorVoice ? (serving!.voiceV2 ?? null) : null,
        ...(c ? { storedRow: storedVoiceRow("connector", null, { id: c, userId: UID }) } : {}),
      },
      table: languages,
    });
    return servedEngine;
  }

  // ── 1. Pins against main ───────────────────────────────────────────────
  const pins: Record<string, string> = {};
  reset();
  pins.untouched = sha(await served(CA));
  pins.reception = sha(await served(null));
  for (const [name, profile] of [
    ["tenant-speed", { style: { speed: 3 } }],
    ["tenant-voice", { voiceId: "voice-102" }],
    ["tenant-empty", {}],
  ] as const) {
    reset();
    const r = await save(CA, profile);
    assert.equal(r.status, 200, `${name}: saved`);
    pins[`${name}-stored`] = sha(rows.get(CA)!.voiceConfig);
    pins[name] = sha(await served(CA));
  }
  if (PRINT_PINS) {
    console.log(JSON.stringify(pins, null, 2));
    assert.equal(networkAttempts, 0);
    return;
  }
  assert.deepEqual(pins, MAIN_PINS, "untouched / tenant-only agents and the reception: main's served config and stored bytes, byte for byte");
  console.log(`ok: 1. ${Object.keys(pins).length} pins = main 2de68f82 (served config + stored bytes)`);

  // ── 2. Each owner key → THAT connector's served config only ───────────
  type Edit = { label: string; profile: Record<string, unknown>; path: string[]; stored: unknown; servedAt: (s: Awaited<ReturnType<typeof served>>) => unknown; want: unknown };
  const EDITS: Edit[] = [
    { label: "patience", profile: { patience: 1 }, path: ["patience"], stored: 1, servedAt: (s) => s.voiceProfile.turnSensitivity, want: 1 },
    { label: "bargeIn", profile: { bargeIn: false }, path: ["bargeIn"], stored: false, servedAt: (s) => s.voiceProfile.bargeIn, want: false },
    { label: "noiseReduction", profile: { noiseReduction: 3 }, path: ["noiseReduction"], stored: 3, servedAt: (s) => s.noiseReductionLevel, want: 3 },
    { label: "languageLock", profile: { languageLock: true }, path: ["languageLock"], stored: true, servedAt: (s) => s.voiceProfile.languageLock, want: true },
    { label: "keyTerms", profile: { keyTerms: ["Mock Clinic"] }, path: ["keyTerms"], stored: ["Mock Clinic"], servedAt: (s) => s.voiceProfile.keyTerms, want: ["Mock Clinic"] },
    {
      label: "pronunciations",
      profile: { pronunciations: [{ term: "Mock", sayAs: "mok" }] },
      path: ["pronunciations"],
      stored: [{ term: "Mock", sayAs: "mok" }],
      servedAt: (s) => s.voiceProfile.pronunciations,
      want: [{ term: "Mock", sayAs: "mok" }],
    },
    { label: "advanced.minInterruptionMs", profile: { advanced: { minInterruptionMs: 900 } }, path: ["advanced", "minInterruptionMs"], stored: 900, servedAt: (s) => s.voiceProfile.minInterruptionMs, want: 900 },
    { label: "advanced.idleHangupSec", profile: { advanced: { idleHangupSec: 60 } }, path: ["advanced", "idleHangupSec"], stored: 60, servedAt: (s) => s.voiceProfile.idleHangupSec, want: 60 },
    { label: "advanced.maxDurationMin", profile: { advanced: { maxDurationMin: 12 } }, path: ["advanced", "maxDurationMin"], stored: 12, servedAt: (s) => s.voiceProfile.maxDurationMin, want: 12 },
    { label: "advanced.speed", profile: { advanced: { speed: 1.2 } }, path: ["advanced", "speed"], stored: 1.2, servedAt: (s) => s.speed, want: 1.2 },
  ];
  const at = (o: unknown, path: string[]) => path.reduce<unknown>((x, k) => (x as Record<string, unknown>)[k], o);
  const without = (o: unknown, path: string[]) => {
    const c = clone(o) as Record<string, unknown>;
    let x = c;
    for (const k of path.slice(0, -1)) x = x[k] as Record<string, unknown>;
    delete x[path[path.length - 1]];
    return c;
  };
  for (const e of EDITS) {
    // From a stored own voice whose every key is OFF its default (an unedited key that resets is seen).
    reset();
    assert.equal((await save(CA, { style: { speed: 1 } })).status, 200);
    const seeded = clone(rows.get(CA)!.voiceConfig) as Record<string, unknown> & { advanced: Record<string, unknown> };
    Object.assign(seeded, { patience: 4, bargeIn: true, noiseReduction: 9, languageLock: false, keyTerms: ["Seed"], pronunciations: [{ term: "Seed", sayAs: "seed" }] });
    Object.assign(seeded.advanced, { minInterruptionMs: 300, idleHangupSec: 40, maxDurationMin: 20, speed: 0.9, speakingStyle: "Mock admin style.", fillers: false });
    rows.get(CA)!.voiceConfig = seeded;
    rows.get(CB)!.voiceConfig = clone(seeded);
    const beforeA = rows.get(CA)!.voiceConfig;
    const servedB = sha(await served(CB));
    const servedReception = sha(await served(null));
    writes = 0;
    const r = await save(CA, e.profile);
    assert.equal(r.status, 200, `${e.label}: saved`);
    assert.equal(writes, 1, `${e.label}: one write`);
    const afterA = rows.get(CA)!.voiceConfig;
    assert.deepEqual(at(afterA, e.path), e.stored, `${e.label}: stored`);
    assert.deepEqual(without(afterA, e.path), without(beforeA, e.path), `${e.label}: every OTHER key unchanged (only the edited key)`);
    assert.deepEqual(e.servedAt(await served(CA)), e.want, `${e.label}: in agent A's served config`);
    assert.equal(sha(await served(CB)), servedB, `${e.label}: agent B's served config byte-unchanged`);
    assert.equal(sha(await served(null)), servedReception, `${e.label}: the account's reception byte-unchanged`);
    // The view the browser gets after the save carries the saved value.
    const view = (await r.json()) as { profile: Record<string, unknown> };
    assert.deepEqual(at(view.profile, e.path), e.stored, `${e.label}: the 200 view carries it`);
  }
  // A first save (no own voice yet) with an owner key: the account's voice + that key, nothing else.
  reset();
  assert.equal((await save(CA, { advanced: { idleHangupSec: 90 } })).status, 200);
  const first = rows.get(CA)!.voiceConfig as { advanced: Record<string, unknown>; engine: string };
  assert.equal(first.advanced.idleHangupSec, 90);
  assert.equal(first.engine, "auto", "a first save keeps following the account's engine");
  reset();
  assert.equal((await save(CA, {})).status, 200);
  assert.deepEqual(without(first, ["advanced", "idleHangupSec"]), without(rows.get(CA)!.voiceConfig, ["advanced", "idleHangupSec"]), "first save: only that key differs from a plain first save");
  // advanced.speed null = back to the style's speed; a style speed edit in the same body keeps the sent speed.
  reset();
  assert.equal((await save(CA, { advanced: { speed: 1.3 } })).status, 200);
  assert.equal((await save(CA, { advanced: { speed: null } })).status, 200);
  assert.equal((rows.get(CA)!.voiceConfig as { advanced: { speed: unknown } }).advanced.speed, null);
  assert.equal((await save(CA, { style: { speed: 3 }, advanced: { speed: 1.1 } })).status, 200);
  assert.equal((rows.get(CA)!.voiceConfig as { advanced: { speed: unknown } }).advanced.speed, 1.1, "a speed sent with a style speed edit is kept");
  // Several keys at once, with a tenant key.
  reset();
  assert.equal((await save(CA, { voiceId: "voice-102", patience: 2, advanced: { maxDurationMin: 5 } })).status, 200);
  const multi = rows.get(CA)!.voiceConfig as { patience: number; advanced: { maxDurationMin: number } };
  assert.deepEqual([multi.patience, multi.advanced.maxDurationMin], [2, 5]);
  console.log(`ok: 2. ${EDITS.length} owner keys: stored at that key only, served on THAT agent only (B and the reception byte-unchanged)`);

  // ── 3. Limits (voiceProfileSchema's; the stored contract's for noiseReduction / speed) ──
  const LIMITS: Array<[string, Record<string, unknown>, Record<string, unknown>, string]> = [
    ["patience", { patience: 5 }, { patience: 6 }, "voice.patience"],
    ["patience low", { patience: 1 }, { patience: 0 }, "voice.patience"],
    ["patience int", { patience: 3 }, { patience: 2.5 }, "voice.patience"],
    ["bargeIn type", { bargeIn: true }, { bargeIn: "yes" }, "voice.bargeIn"],
    ["noiseReduction", { noiseReduction: 10 }, { noiseReduction: 11 }, "voice.noiseReduction"],
    ["noiseReduction low", { noiseReduction: 1 }, { noiseReduction: 0 }, "voice.noiseReduction"],
    ["languageLock type", { languageLock: false }, { languageLock: 1 }, "voice.languageLock"],
    ["keyTerms count", { keyTerms: Array.from({ length: 50 }, (_, i) => `T${i}`) }, { keyTerms: Array.from({ length: 51 }, (_, i) => `T${i}`) }, "voice.keyTerms"],
    ["keyTerms length", { keyTerms: ["x".repeat(40)] }, { keyTerms: ["x".repeat(41)] }, "voice.keyTerms"],
    ["keyTerms empty", { keyTerms: [] }, { keyTerms: [" "] }, "voice.keyTerms"],
    ["pronunciations sayAs", { pronunciations: [{ term: "a", sayAs: "y".repeat(80) }] }, { pronunciations: [{ term: "a", sayAs: "y".repeat(81) }] }, "voice.pronunciations"],
    ["pronunciations term", { pronunciations: [{ term: "t".repeat(40), sayAs: "b" }] }, { pronunciations: [{ term: "t".repeat(41), sayAs: "b" }] }, "voice.pronunciations"],
    ["pronunciations extra key", { pronunciations: [] }, { pronunciations: [{ term: "a", sayAs: "b", x: 1 }] }, "voice.pronunciations"],
    ["minInterruptionMs", { advanced: { minInterruptionMs: 2000 } }, { advanced: { minInterruptionMs: 2001 } }, "voice.advanced.minInterruptionMs"],
    ["minInterruptionMs low", { advanced: { minInterruptionMs: 0 } }, { advanced: { minInterruptionMs: -1 } }, "voice.advanced.minInterruptionMs"],
    ["idleHangupSec", { advanced: { idleHangupSec: 120 } }, { advanced: { idleHangupSec: 121 } }, "voice.advanced.idleHangupSec"],
    ["idleHangupSec low", { advanced: { idleHangupSec: 10 } }, { advanced: { idleHangupSec: 9 } }, "voice.advanced.idleHangupSec"],
    ["maxDurationMin", { advanced: { maxDurationMin: 60 } }, { advanced: { maxDurationMin: 61 } }, "voice.advanced.maxDurationMin"],
    ["maxDurationMin low", { advanced: { maxDurationMin: 1 } }, { advanced: { maxDurationMin: 0 } }, "voice.advanced.maxDurationMin"],
    ["speed", { advanced: { speed: 4 } }, { advanced: { speed: 4.01 } }, "voice.advanced.speed"],
    ["speed low", { advanced: { speed: 0.25 } }, { advanced: { speed: 0.2 } }, "voice.advanced.speed"],
    ["advanced not an object", { advanced: {} }, { advanced: 3 }, "voice.advanced"],
  ];
  const refusal = async (r: Response) => {
    assert.equal(r.status, 400);
    const b = (await r.json()) as { error: string; fields: string[] };
    assert.deepEqual(Object.keys(b).sort(), ["error", "fields"]);
    return b;
  };
  for (const [label, okProfile, badProfile, id] of LIMITS) {
    reset();
    assert.equal((await save(CA, okProfile)).status, 200, `${label}: at the limit → saved`);
    const before = JSON.stringify(rows.get(CA)!.voiceConfig);
    writes = 0;
    const b = await refusal(await save(CA, { ...badProfile, voiceId: "voice-102" }));
    assert.equal(b.error, "invalid_profile", `${label}: code`);
    assert.deepEqual(b.fields, [id], `${label}: its neutral id`);
    assert.equal(writes, 0, `${label}: nothing written`);
    assert.equal(JSON.stringify(rows.get(CA)!.voiceConfig), before, `${label}: stored bytes unchanged`);
  }
  console.log(`ok: 3. ${LIMITS.length} limits: at the limit saved, over it 400 + the neutral id, nothing written`);

  // ── 4. A tenant sending an engine (admin) key → refused, its neutral id ─
  const SUPPLIER = /openai|gemini|grok|xai|gpt|eleven|azure|deepgram/i;
  const ADMIN: Array<[Record<string, unknown>, string]> = [
    [{ advanced: { model: "gpt-realtime-2" } }, "voice.advanced.model"],
    [{ advanced: { voiceOverrides: { xai: "Eve" } } }, "voice.advanced.voiceOverride"],
    [{ advanced: { openaiTurnMode: "semantic_vad" } }, "voice.advanced.turnMode"],
    [{ advanced: { openaiEagerness: "high" } }, "voice.advanced.eagerness"],
    [{ advanced: { openaiNoiseReduction: "far_field" } }, "voice.advanced.noiseSuppression"],
    [{ advanced: { openaiReasoning: "high" } }, "voice.advanced.reasoning"],
    [{ advanced: { grokReasoning: "none" } }, "voice.advanced.reasoning"],
    [{ advanced: { languageHint: "he" } }, "voice.advanced.languageHint"],
    [{ advanced: { fillers: false } }, "voice.advanced.fillers"],
    [{ advanced: { speakingStyle: "Mock style." } }, "voice.advanced.speakingStyle"],
    [{ advanced: { mockUnknown: 1 } }, "voice.advanced"],
    // An admin key next to a valid owner key: the whole body refused, the owner key NOT written.
    [{ patience: 2, advanced: { idleHangupSec: 50, fillers: false } }, "voice.advanced.fillers"],
  ];
  for (const [profile, id] of ADMIN) {
    reset();
    const raw = await save(CA, profile);
    const text = await raw.clone().text();
    const b = await refusal(raw);
    assert.equal(b.error, "invalid_profile", `${JSON.stringify(profile)}: code`);
    assert.deepEqual(b.fields, [id], `${JSON.stringify(profile)}: neutral id`);
    assert.doesNotMatch(text, SUPPLIER, `${JSON.stringify(profile)}: no supplier word in the owner response`);
    assert.equal(writes, 0, `${JSON.stringify(profile)}: nothing written`);
    assert.equal(rows.get(CA)!.voiceConfig, null, `${JSON.stringify(profile)}: nothing stored`);
  }
  // The admin viewer of the same save: engine keys refused too in THIS PR (the admin kit is the next one).
  reset();
  assert.equal((await save(CA, { advanced: { openaiReasoning: "high" } }, "admin")).status, 400, "admin viewer: an engine key is refused too (next PR)");
  assert.equal((await save(CA, { patience: 2 }, "admin")).status, 200, "admin viewer: an owner key is saved");
  console.log(`ok: 4. ${ADMIN.length} engine keys from a tenant: 400 + the neutral id, nothing written, no supplier word`);

  const BUNDLE = (await import("../tenant-bundle-match.mjs")) as { PATTERN: RegExp };
  // ── 5. The browser view: the saved owner values, no engine setting, no supplier word ──
  reset();
  const ALL = { patience: 2, bargeIn: false, noiseReduction: 4, languageLock: true, keyTerms: ["Mock"], pronunciations: [{ term: "Mock", sayAs: "mok" }], advanced: { minInterruptionMs: 700, idleHangupSec: 45, maxDurationMin: 15, speed: 1.1 } };
  assert.equal((await save(CA, ALL)).status, 200);
  for (const site of ["vox", null] as const) {
    const b = toBrowserView(fakeView(CA)!, site);
    const { voiceId: _v, style: _s, language: _l, ...owner } = b.profile!;
    void _v;
    void _s;
    void _l;
    assert.deepEqual(owner, ALL, `site ${site}: the browser profile carries exactly the saved owner keys`);
    assert.doesNotMatch(JSON.stringify(b.profile), SUPPLIER, `site ${site}: no supplier word in the profile`);
    // The tenant bundle check's own matcher (scripts/tenant-bundle-match.mjs PATTERN: suppliers, model ids, admin markers).
    assert.equal(JSON.stringify(b.profile).match(new RegExp(BUNDLE.PATTERN.source, "gi")), null, `site ${site}: the bundle matcher finds nothing in the profile`);
    assert.ok(!/voiceOverrides|turnMode|Eagerness|Reasoning|fillers|speakingStyle|languageHint|"model"|"engine"/.test(JSON.stringify(b)), `site ${site}: no engine setting`);
  }
  // An agent without its own voice: the account's values (what its calls speak).
  const follow = toBrowserView(fakeView(CB)!, "vox");
  assert.equal(follow.profile!.patience, DEFAULT_VOICE.patience);
  assert.deepEqual(follow.profile!.advanced, { minInterruptionMs: DEFAULT_VOICE.advanced.minInterruptionMs, idleHangupSec: DEFAULT_VOICE.advanced.idleHangupSec, maxDurationMin: DEFAULT_VOICE.advanced.maxDurationMin, speed: null });
  console.log("ok: 5. the browser view carries the saved owner values; no engine setting, no supplier word");

  // ── 6. The one-request /save: the same keys through prepareConnectorVoiceSave ──
  {
    const { voxAgentSave } = await import("../../lib/connectors/agent-save");
    const { PATCH_ROLLED_BACK } = await import("../../lib/connectors/write");
    const { NextRequest } = await import("next/server");
    type SaveDeps = import("../../lib/connectors/agent-save").AgentSaveDeps;
    reset();
    const agentDeps: SaveDeps = {
      gate: async () => ({ ok: true, actor: { userId: UID, sessionIsAdmin: false, viaAsUserId: false } }),
      siteRefusal: async () => null,
      accountSite: async () => "vox",
      voice: deps,
      writeIn: async (_tx, u, c, expected, next) => deps.write(u, c, expected, next as never),
      patch: async (_a, _id, _p, step) => ((await step!.prepare()) === "commit" && (await step!.write({} as never, CA)) === "commit" ? { ok: true, status: 200, body: { connector: null, page: null } } : PATCH_ROLLED_BACK),
    };
    const send = (voice: unknown) =>
      voxAgentSave(new NextRequest(`http://localhost/api/vox/connectors/${CA}/save`, { method: "PATCH", body: JSON.stringify({ agent: {}, voice }), headers: { "content-type": "application/json" } }), CA, agentDeps);
    let r = await send({ profile: { advanced: { maxDurationMin: 7 }, keyTerms: ["Mock"] }, engineTag: TAG, ifMatch: ifMatchOf(CA) });
    assert.equal(r.status, 200);
    const stored = rows.get(CA)!.voiceConfig as { keyTerms: string[]; advanced: { maxDurationMin: number } };
    assert.deepEqual([stored.keyTerms, stored.advanced.maxDurationMin], [["Mock"], 7]);
    assert.equal(((await r.json()) as { view: { profile: { advanced: { maxDurationMin: number } } } }).view.profile.advanced.maxDurationMin, 7, "/save: the view carries it");
    const before = JSON.stringify(rows.get(CA)!.voiceConfig);
    r = await send({ profile: { advanced: { maxDurationMin: 99 } }, engineTag: TAG, ifMatch: ifMatchOf(CA) });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: "invalid_profile", fields: ["voice.advanced.maxDurationMin"] });
    r = await send({ profile: { advanced: { openaiTurnMode: "semantic_vad" } }, engineTag: TAG, ifMatch: ifMatchOf(CA) });
    assert.deepEqual(await r.json(), { error: "invalid_profile", fields: ["voice.advanced.turnMode"] });
    assert.equal(JSON.stringify(rows.get(CA)!.voiceConfig), before, "/save: nothing written on a refusal");
  }
  console.log("ok: 6. /save: owner keys saved, over-limit and engine keys refused with neutral ids");

  assert.equal(networkAttempts, 0, "no network attempt");
  console.log("ALL VOX-VOICE-OWNER-KEYS TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
