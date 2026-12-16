// M5: the receptionist serves its STORED voice behind RECEPTION_STORED_VOICE
// (lib/voice/reception-stored-voice.ts). PURE part; the real
// buildInboundConfig + DB + pinned payload snapshots are
// scripts/reception-stored-voice-db.sh.
//   0. sensors first: the leaf diff DETECTS a planted one-leaf change; the
//      fallback / failure captures SEE a real event;
//   1. the ONE switch reader: only "on" (trimmed, any case) is on;
//   2. switch OFF: every state (NULL, warm, non-warm, drift, unreadable, a
//      throwing read) → exactly today's column voice; the stored read never
//      runs (no event);
//   3. switch ON: the call's voice (the picker's composition inboundCallVoice
//      → toEngineSettings, + the agent contract's voice) differs ONLY for a
//      non-warm style (style + speakingStyle, + speed on OpenAI) and a drifted
//      voice id, each as an exact list of changed leaves; NULL / warm in sync
//      → identical;
//   4. fail-open: unreadable / a broken v2 → today's + ONE voice_contract_fallback
//      ("reception_call"); a throw in the read → today's + ONE failure event;
//   5. the opener's voice == the call's served voice, every case, off and on;
//   7. (VP Q2) the opener's STYLE: off, warm, NULL, in sync, unreadable,
//      drift → null (the neutral opener, today's key); a non-warm stored style
//      → the call's OpenAI style words + the call's OpenAI speed;
//   8. the opener cache + render (lib/greeting-opener.ts) on FAKES (no DB,
//      never a real render): a neutral opener = today's key (main's
//      openerHash) and today's render options, byte for byte; a styled one
//      → its own key, a miss serves the neutral audio rendered at the call's speed
//      (never today's 1.0 row at another speed); THROW-INJECTION:
//      the styled render throwing → the neutral render, the neutral opener
//      served next, the request never fails;
//   9. (VP 09/12, after #618) ONE rule for the neutral AND the styled opener:
//      #618's openerPlayable (OpenAI-served AND the served voice == the
//      opener's voice), its decision + language table faked: OpenAI calm →
//      playable + styled (the probe); Grok fr calm → not playable (no lookup,
//      no render); Grok he calm (falls back to OpenAI) → playable + styled;
//      drift with the switch on → playable on the STORED voice (the voice the
//      call speaks), not on the column; off → #618's result exactly; the
//      decision throwing → not playable; the warm's beforeRender gate stops
//      every render; renders go through #618's ONE seam;
//   6. the engine decision is the receptionist's, unchanged: with
//      VOX_ENGINE_CHOICE=on AND the switch on, a stored non-auto engine does
//      not beat the product override (while the same voice as a CONNECTOR's
//      would: the sensor); the language fallback stays the receptionist's.

import assert from "node:assert/strict";

import { mapOpenAI, resolveVoiceProfile } from "tamara-voice/engine";

import { agentFromReceptionist } from "../../lib/agent/adapters";
import { latestOpenaiModel } from "../../lib/openai-latest-model";
import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";
import { fromInboundColumns } from "../../lib/voice/adapters";
import type { Voice } from "../../lib/voice/contract";
import { toEngineSettings } from "../../lib/voice/engine";
import { inboundCallVoice, inboundTodayModel, inboundTodayVoice, type InboundCallConfig } from "../../lib/voice/inbound-call-voice";
import { setVoiceContractFallbackSink, type VoiceContractFallback } from "../../lib/voice/read";
import {
  RECEPTION_STORED_FAILED_EVENT,
  RECEPTION_STORED_WHERE,
  receptionistOpenerVoice,
  receptionistServedVoice,
  receptionStoredHooks,
  receptionStoredVoiceEnabled,
  setReceptionStoredFailureSink,
} from "../../lib/voice/reception-stored-voice";
import { servedInboundVoice } from "../../lib/voice/serve";
import { EVENT_CLASSES } from "../../lib/event-classes";
import { openerAudioFor, openerCacheHash, openerDeps, openerNeutralHash, resolveOpenerAudio, type OpenerStyle } from "../../lib/greeting-opener";
import { openerHash } from "../../lib/opener";
import { VOICE_STYLE_PRESETS } from "../../lib/voice/contract";
import { callVoiceForChoice, choiceEngineDeps } from "../../lib/voice/choice-load";
import { voiceEngineOf } from "../../lib/voice/choice";
import { openerDeps as openerEngineDeps, openerPlayable } from "../../lib/opener-engine";

const UID = "00000000-0000-4000-8000-00000000e501";
const NO_OVERRIDE: EngineForCall = { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" };

type Row = InboundCallConfig & { id: string; userId: string; voice: string; model: string; voiceConfig: unknown };

function row(over: Partial<Row> = {}): Row {
  return {
    id: "00000000-0000-4000-8000-00000000e5a1",
    userId: UID,
    voice: "marin",
    model: "gpt-realtime-2",
    speed: 1,
    realtimeProvider: null,
    voiceProfile: null,
    noiseReductionLevel: 8,
    primaryLanguage: "fr",
    voiceConfig: null,
    ...over,
  };
}
/** The stored voice IN SYNC with the row's columns (what every writer stores), patched; JSON as in the column. */
const storedOf = (r: Row, patch: Partial<Voice> = {}) => JSON.parse(JSON.stringify({ ...fromInboundColumns(r), ...patch }));

/** The voice part of a receptionist call: the served Voice, the legacy engine fields, the agent contract's voice. */
function callVoiceOf(r: Row, decision: EngineForCall = NO_OVERRIDE) {
  const voice = inboundCallVoice({ config: r, connectorVoice: null, decision, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
  const engine = toEngineSettings(voice, { defaultModel: inboundTodayModel(r), stored: null });
  const agent = agentFromReceptionist({
    ...r,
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
  });
  return JSON.parse(JSON.stringify({ voiceConfig: voice, ...engine, agentVoice: agent.voice }));
}

/** Every leaf path whose value differs (objects walked, arrays / scalars compared whole). */
function changedLeaves(a: unknown, b: unknown, p = ""): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  const obj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
  if (obj(a) && obj(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((k) => changedLeaves(a[k], b[k], p ? `${p}.${k}` : k));
  }
  return [p || "<root>"];
}

function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    prev[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}
const OFF = { RECEPTION_STORED_VOICE: undefined, VOX_ENGINE_CHOICE: undefined };
const ON = { RECEPTION_STORED_VOICE: "on", VOX_ENGINE_CHOICE: undefined };

/** Runs fn with both event captures; returns its result and what they saw. */
function captured<T>(fn: () => T): { out: T; fallbacks: VoiceContractFallback[]; failures: Array<[string | null, string]> } {
  const fallbacks: VoiceContractFallback[] = [];
  const failures: Array<[string | null, string]> = [];
  const r1 = setVoiceContractFallbackSink((e) => fallbacks.push(e));
  const r2 = setReceptionStoredFailureSink((u, e) => failures.push([u, e]));
  try {
    return { out: fn(), fallbacks, failures };
  } finally {
    r1();
    r2();
  }
}

/** Makes the stored read throw for the duration of fn. */
function readThrows<T>(fn: () => T): T {
  const prev = receptionStoredHooks.read;
  receptionStoredHooks.read = () => {
    throw new TypeError("injected");
  };
  try {
    return fn();
  } finally {
    receptionStoredHooks.read = prev;
  }
}

const base = row();
const CASES: Record<string, { r: Row; onLeaves: string[] }> = {
  "NULL voice_config": { r: base, onLeaves: [] },
  "warm, in sync": { r: row({ voiceConfig: storedOf(base) }), onLeaves: [] },
  "dynamic, OpenAI": {
    r: row({ voiceConfig: storedOf(base, { style: "dynamic" }) }),
    onLeaves: ["agentVoice.style", "voiceConfig.style", "voiceProfile.pace", "voiceProfile.speakingStyle"],
  },
  "calm, OpenAI": {
    r: row({ voiceConfig: storedOf(base, { style: "calm" }) }),
    onLeaves: ["agentVoice.style", "voiceConfig.style", "voiceProfile.pace", "voiceProfile.speakingStyle"],
  },
  "professional, OpenAI (no speed stop)": {
    r: row({ voiceConfig: storedOf(base, { style: "professional" }) }),
    onLeaves: ["agentVoice.style", "voiceConfig.style", "voiceProfile.speakingStyle"],
  },
  // Voice v2: a style's speed is its pace STOP (calm = slow) on every engine, never a speed factor.
  "calm, Grok fr (the stop, no factor)": {
    r: row({ realtimeProvider: "xai", voiceConfig: storedOf(row({ realtimeProvider: "xai" }), { style: "calm" }) }),
    onLeaves: ["agentVoice.style", "voiceConfig.style", "voiceProfile.pace", "voiceProfile.speakingStyle"],
  },
  "drifted voice id (column marin, stored cedar)": {
    r: row({ voiceConfig: storedOf(base, { voiceId: "cedar" }) }),
    onLeaves: ["agentVoice.voiceId", "voice", "voiceConfig.voiceId"],
  },
  "unreadable v1": { r: row({ voiceConfig: { version: 1, voiceId: "" } }), onLeaves: [] },
  "broken v2": { r: row({ voiceConfig: { version: 2, voice: 42 } }), onLeaves: [] },
};

// ── 0. Sensors ────────────────────────────────────────────────────────────
{
  const a = withEnv(OFF, () => callVoiceOf(base));
  const planted = JSON.parse(JSON.stringify(a));
  planted.voiceProfile.speakingStyle = "planted";
  assert.deepEqual(changedLeaves(a, planted), ["voiceProfile.speakingStyle"], "the leaf diff detects a planted one-leaf change");
  assert.deepEqual(changedLeaves(a, a), [], "and nothing on identical input");
  const seen = withEnv(ON, () => captured(() => receptionistServedVoice(CASES["unreadable v1"].r, "gpt-realtime-2")));
  assert.equal(seen.fallbacks.length, 1, "the fallback capture sees a real event");
  const thrown = withEnv(ON, () => captured(() => readThrows(() => receptionistServedVoice(base, "gpt-realtime-2"))));
  assert.equal(thrown.failures.length, 1, "the failure capture sees a real event");
  console.log("ok: 0. sensors (planted leaf detected; both captures see a real event)");
}

// ── 1. The switch reader ──────────────────────────────────────────────────
{
  for (const v of ["on", "ON", " On ", "on\n"]) assert.equal(receptionStoredVoiceEnabled({ RECEPTION_STORED_VOICE: v }), true, JSON.stringify(v));
  for (const v of [undefined, "", "off", "1", "true", "yes", "o n"]) assert.equal(receptionStoredVoiceEnabled({ RECEPTION_STORED_VOICE: v }), false, JSON.stringify(v));
  // Read at REQUEST time: the same process flips with the env.
  assert.equal(withEnv(ON, () => receptionStoredVoiceEnabled()), true);
  assert.equal(withEnv(OFF, () => receptionStoredVoiceEnabled()), false);
  assert.equal(EVENT_CLASSES[RECEPTION_STORED_FAILED_EVENT], "admin", "the failure event is admin-only");
  console.log("ok: 1. ONE switch reader, only \"on\", read at request time; its event is admin");
}

// ── 2. Switch OFF: today's voice, the stored read never runs ──────────────
{
  const prev = receptionStoredHooks.read;
  let reads = 0;
  receptionStoredHooks.read = (raw, r) => {
    reads++;
    return prev(raw, r);
  };
  try {
    for (const [name, { r }] of Object.entries(CASES)) {
      const seen = withEnv(OFF, () => captured(() => ({ step1: inboundTodayVoice(r, null), call: callVoiceOf(r) })));
      // Today's step 1, verbatim (main's expression).
      assert.deepEqual(seen.out.step1, servedInboundVoice(r, inboundTodayModel(r)), `${name}: OFF step 1 = servedInboundVoice`);
      // The whole voice part equals the same account WITHOUT a stored voice (the columns alone).
      assert.deepEqual(changedLeaves(withEnv(OFF, () => callVoiceOf({ ...r, voiceConfig: null })), seen.out.call), [], `${name}: OFF = the columns`);
      assert.deepEqual([seen.fallbacks.length, seen.failures.length], [0, 0], `${name}: OFF raises no event`);
    }
    // A throwing read is never reached with the switch off.
    withEnv(OFF, () => readThrows(() => assert.deepEqual(inboundTodayVoice(base, null), servedInboundVoice(base, "gpt-realtime-2"))));
  } finally {
    receptionStoredHooks.read = prev;
  }
  assert.equal(reads, 0, "OFF: the stored read never runs");
  console.log(`ok: 2. switch OFF: ${Object.keys(CASES).length} states → today's column voice, no read, no event`);
}

// ── 3 + 4. Switch ON: exact changed leaves; fail-open ─────────────────────
{
  for (const [name, { r, onLeaves }] of Object.entries(CASES)) {
    const off = withEnv(OFF, () => callVoiceOf(r));
    const seen = withEnv(ON, () => captured(() => callVoiceOf(r)));
    assert.deepEqual(changedLeaves(off, seen.out), onLeaves, `${name}: ON changes exactly these leaves`);
    const wantFallbacks = name === "unreadable v1" || name === "broken v2" ? 1 : 0;
    // The pipeline reads the stored voice twice (inboundCallVoice + the agent contract): the reader reports
    // each read; the events row dedups them per (row, reason, day) (lib/voice/fallback-event.ts).
    assert.equal(seen.fallbacks.length > 0 ? 1 : 0, wantFallbacks, `${name}: fallback events`);
    for (const e of seen.fallbacks) {
      assert.deepEqual([e.reason, e.where, e.row?.kind, e.row?.userId], ["unreadable", RECEPTION_STORED_WHERE, "agent_config", UID], `${name}: the reader's own event`);
    }
    assert.equal(seen.failures.length, 0, `${name}: no failure event`);
  }
  // The values, not only the paths.
  const dyn = withEnv(ON, () => callVoiceOf(CASES["dynamic, OpenAI"].r));
  // Voice v2: the base speed, and the preset's speed as its pace stop (dynamic = fast, calm = slow).
  assert.equal(dyn.speed, 1);
  assert.equal(dyn.voiceProfile.pace, "fast");
  assert.match(dyn.voiceProfile.speakingStyle, /^Sound upbeat and energetic/);
  const calmOn = withEnv(ON, () => callVoiceOf(CASES["calm, OpenAI"].r));
  assert.deepEqual([calmOn.speed, calmOn.voiceProfile.pace], [1, "slow"]);
  assert.equal(withEnv(ON, () => callVoiceOf(CASES["drifted voice id (column marin, stored cedar)"].r)).voice, "cedar");

  // A throw in the stored branch → today's voice + ONE failure event (class only, never the message).
  for (const [name, { r }] of Object.entries(CASES)) {
    const off = withEnv(OFF, () => callVoiceOf(r));
    const seen = withEnv(ON, () => captured(() => readThrows(() => ({ step1: inboundTodayVoice(r, null), call: callVoiceOf(r) }))));
    assert.deepEqual(seen.out.step1, servedInboundVoice(r, inboundTodayModel(r)), `${name}: throw → today's step 1`);
    assert.deepEqual(changedLeaves(off, seen.out.call), [], `${name}: throw → today's call`);
    assert.ok(seen.failures.length >= 1, `${name}: the failure is reported`);
    assert.ok(seen.failures.every(([u, e]) => u === UID && e === "TypeError"), `${name}: the account + the error class only`);
  }
  console.log("ok: 3. switch ON: only a non-warm style / a drifted voice id change, each by an exact leaf list; NULL / warm in sync identical");
  console.log("ok: 4. fail-open: unreadable / broken v2 → today's + the reader's event; a throw → today's + the failure event");
}

// ── 5. The opener's voice == the call's served voice ──────────────────────
{
  for (const env of [OFF, ON]) {
    for (const [name, { r }] of Object.entries(CASES)) {
      for (const throwing of [false, true]) {
        const run = () => ({ opener: receptionistOpenerVoice(r), served: inboundTodayVoice(r, null) });
        const { out } = withEnv(env, () => captured(() => (throwing ? readThrows(run) : run())));
        const label = `${env.RECEPTION_STORED_VOICE ?? "off"} ${name}${throwing ? " (read throws)" : ""}`;
        assert.equal(out.opener.voice, out.served.voiceId, `${label}: opener voice = served voice`);
      }
    }
  }
  // OFF: the opener is today's voice column, verbatim; its model is the one the CALL is served
  // (2026-12-16: servedOpenaiModel, the column default → the latest offered), never the raw column.
  const drift = CASES["drifted voice id (column marin, stored cedar)"].r;
  assert.deepEqual(withEnv(OFF, () => receptionistOpenerVoice(drift)), { voice: "marin", model: latestOpenaiModel(), style: null, speed: 1 });
  assert.deepEqual(withEnv(ON, () => receptionistOpenerVoice(drift)), { voice: "cedar", model: latestOpenaiModel(), style: null, speed: 1 });
  console.log("ok: 5. the opener's voice = the call's served voice in every case (off, on, read throwing)");
}

// ── 6. The engine decision and the language fallback stay the receptionist's ─
{
  // The account pinned OpenAI (stored engine "openai", explicit); the product override moves calls to Gemini.
  const pinned = row({ realtimeProvider: "openai" });
  const r = row({ realtimeProvider: "openai", voiceConfig: storedOf(pinned, { engine: "openai" }) });
  const override: EngineForCall = { apply: true, engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini, servedModel: "gpt-realtime-2", source: "product" };
  const both = { RECEPTION_STORED_VOICE: "on", VOX_ENGINE_CHOICE: "on" };
  const engineOf = (env: Record<string, string | undefined>) =>
    withEnv(env, () => inboundCallVoice({ config: r, connectorVoice: null, decision: override, languages: DEFAULT_ENGINE_LANGUAGES }).voice.engine);
  assert.equal(engineOf(OFF), "gemini", "today: the product override applies");
  assert.equal(engineOf(both), "gemini", "VOX_ENGINE_CHOICE + the switch on: the stored engine does NOT beat the override");
  assert.deepEqual(
    changedLeaves(withEnv(OFF, () => callVoiceOf(r, override)), withEnv(both, () => callVoiceOf(r, override))),
    [],
    "the receptionist's call is unchanged with both switches on",
  );
  // Sensor: the SAME stored voice handed to the connector path would have won (so the test above can fail).
  const asConnector = withEnv(both, () =>
    inboundCallVoice({ config: { ...r, userId: UID }, connectorVoice: fromInboundColumns(pinned), decision: override, languages: DEFAULT_ENGINE_LANGUAGES }).voice.engine,
  );
  assert.equal(asConnector, "openai", "sensor: as a connector's explicit engine, it beats the override");

  // ENGINE × LANGUAGE: a Grok account in Hebrew falls back to OpenAI through the receptionist's remap, switch on or off.
  const grokHe = row({ realtimeProvider: "xai", primaryLanguage: "he", voice: "cedar" });
  const synced = { ...grokHe, voiceConfig: storedOf(grokHe) };
  const fb = (env: Record<string, string | undefined>) => withEnv(env, () => callVoiceOf(synced));
  assert.equal(fb(ON).realtimeProvider, "openai", "the fallback applies");
  assert.deepEqual(changedLeaves(fb(OFF), fb(ON)), [], "warm in sync on the fallback: identical (the receptionist's remap, no catalogue pin)");
  console.log("ok: 6. VOX_ENGINE_CHOICE on cannot change a receptionist call (sensor: a connector's would); the language fallback is the receptionist's");
}

// ── 7. The opener's style ─────────────────────────────────────────────────
{
  const NEUTRAL = ["NULL voice_config", "warm, in sync", "drifted voice id (column marin, stored cedar)", "unreadable v1", "broken v2"];
  for (const [name, { r }] of Object.entries(CASES)) {
    assert.equal(withEnv(OFF, () => receptionistOpenerVoice(r)).style, null, `${name}: OFF → the neutral opener`);
    const on = withEnv(ON, () => receptionistOpenerVoice(r));
    if (NEUTRAL.includes(name)) {
      assert.equal(on.style, null, `${name}: ON, warm / none → the neutral opener`);
      continue;
    }
    const stored = r.voiceConfig as Voice;
    assert.ok(on.style, `${name}: ON, non-warm → a styled opener`);
    assert.equal(on.style.tone, VOICE_STYLE_PRESETS[stored.style].openai.instruction, `${name}: the OpenAI style words`);
    const callOnOpenai = withEnv(ON, () => toEngineSettings({ ...receptionistServedVoice(r, inboundTodayModel(r)), engine: "openai" }, { defaultModel: inboundTodayModel(r), stored: null }));
    // The speed the worker sends OpenAI for that payload (tamara-voice mapOpenAI; the full matrix: opener-speed-matches-call.test.ts).
    const workerSpeed = mapOpenAI(resolveVoiceProfile(JSON.parse(JSON.stringify(callOnOpenai.voiceProfile))), { model: callOnOpenai.model, speed: callOnOpenai.speed, primaryLanguage: "fr", webhookMode: false }).speed;
    assert.equal(on.style.speed, workerSpeed, `${name}: the call's OpenAI speed`);
    assert.equal(on.speed, workerSpeed, `${name}: the opener's speed`);
    assert.ok(callOnOpenai.voiceProfile.speakingStyle.startsWith(on.style.tone), `${name}: the call's style words`);
    if (r.realtimeProvider === null) {
      const served = withEnv(ON, () => callVoiceOf(r));
      assert.equal(on.style.speed, mapOpenAI(resolveVoiceProfile(served.voiceProfile), { model: served.model, speed: served.speed, primaryLanguage: "fr", webhookMode: false }).speed, `${name}: = the served call's speed`);
    }
  }
  // A warm voice with a custom speed / pace keeps the neutral opener (its key never changes).
  const customWarm = row({ speed: 1.13, voiceConfig: storedOf(row({ speed: 1.13 })) });
  assert.equal(withEnv(ON, () => receptionistOpenerVoice(customWarm)).style, null, "warm + a custom speed → neutral");
  console.log("ok: 7. the opener's style: neutral for off / warm / none; a non-warm style → the call's words + speed");
}

// ── 8. The opener cache + render, on fakes ────────────────────────────────
async function openerCache() {
  const prev = { ...openerDeps };
  const store = new Map<string, Buffer>();
  const keyOf = (k: { userId: string; textHash: string; voice: string; language: string }) => `${k.userId}|${k.textHash}|${k.voice}|${k.language}`;
  const gets: string[] = [];
  const renders: Array<Record<string, unknown>> = [];
  let renderImpl: (o: { tone?: string }) => Promise<{ pcm: Buffer; sampleRate: number }> = async () => ({ pcm: Buffer.from("x"), sampleRate: 24000 });
  openerDeps.get = async (k) => {
    gets.push(keyOf(k));
    const pcm = store.get(keyOf(k));
    return pcm ? ({ audioPcm: pcm, voice: k.voice, sampleRate: 24000 } as never) : null;
  };
  openerDeps.put = async (k, pcm) => {
    store.set(keyOf(k), pcm);
  };
  openerDeps.render = async (o) => {
    renders.push({ ...o });
    return renderImpl(o);
  };
  openerDeps.renderFailed = async () => {}; // the event: scripts/tests/opener-speed-matches-call.test.ts
  try {
    const text = "Bonjour ! Comment puis-je vous aider ?";
    const base = { userId: UID, text, language: "fr", voice: "marin", model: "gpt-realtime-2" };
    const neutralKey = keyOf({ userId: UID, textHash: openerHash(text), voice: "marin", language: "fr" });
    const style: OpenerStyle = { tone: VOICE_STYLE_PRESETS.calm.openai.instruction, speed: 0.92 };

    // Sensor: the fakes see a real miss + render.
    const miss = await openerAudioFor({ ...base, style: null });
    assert.equal(miss.hit, null);
    await miss.pending;
    // Neutral = today's code: key { userId, openerHash(text), voice, language }, render { text, voice, model } only.
    assert.deepEqual(gets, [neutralKey], "neutral: today's key (main's openerHash)");
    assert.deepEqual(renders, [{ text, voice: "marin", model: "gpt-realtime-2" }], "neutral: today's render options, nothing more");
    assert.equal(openerCacheHash(text, null), openerHash(text), "neutral hash = today's");
    assert.deepEqual([...store.keys()], [neutralKey]);
    renders.length = 0;
    const hit = await openerAudioFor({ ...base, style: null });
    assert.ok(hit.hit && hit.pending === null && renders.length === 0, "a cached neutral opener: served, nothing renders");

    // Styled: its own key; a miss serves the neutral audio meanwhile and renders with tone + speed.
    gets.length = 0;
    const styledKey = keyOf({ userId: UID, textHash: openerCacheHash(text, style), voice: "marin", language: "fr" });
    assert.notEqual(styledKey, neutralKey, "the styled key never collides with the neutral one");
    assert.notEqual(openerCacheHash(text, style), openerCacheHash(text, { ...style, speed: 1.08 }), "the speed is part of the key");
    renderImpl = async (o) => ({ pcm: Buffer.from(o.tone ? "styled" : "neutral"), sampleRate: 24000 });
    // The neutral fallback is the neutral row AT THE CALL'S SPEED (0.92), never today's 1.0 row.
    const neutral092Key = keyOf({ userId: UID, textHash: openerNeutralHash(text, 0.92), voice: "marin", language: "fr" });
    const s0 = await openerAudioFor({ ...base, style, beforeRender: async () => false });
    assert.equal(s0.hit, null, "a styled miss never serves the 1.0 neutral row (another tempo)");
    store.set(neutral092Key, Buffer.from("x"));
    const s1 = await openerAudioFor({ ...base, style });
    assert.equal(s1.hit?.audioPcm.toString(), "x", "a styled miss serves the neutral audio rendered at the call's speed");
    await s1.pending;
    assert.deepEqual(renders, [{ text, voice: "marin", model: "gpt-realtime-2", tone: style.tone, speed: 0.92 }], "ONE styled render, the existing path");
    assert.equal(store.get(styledKey)?.toString(), "styled");
    assert.equal((await openerAudioFor({ ...base, style })).hit?.audioPcm.toString(), "styled", "then the styled opener is served");

    // THROW-INJECTION: the styled render throws.
    //   (a) the neutral audio cached → it stays served, no other render;
    store.clear();
    store.set(neutral092Key, Buffer.from("x"));
    renders.length = 0;
    renderImpl = async (o) => {
      if (o.tone) throw new Error("injected");
      return { pcm: Buffer.from("neutral"), sampleRate: 24000 };
    };
    const t1 = await openerAudioFor({ ...base, style });
    assert.equal(t1.hit?.audioPcm.toString(), "x");
    await t1.pending;
    assert.equal(renders.length, 1, "(a) only the styled attempt");
    assert.equal((await openerAudioFor({ ...base, style })).hit?.audioPcm.toString(), "x", "(a) the neutral opener is still served");
    //   (b) nothing cached → the neutral render, then the neutral opener is served.
    store.clear();
    renders.length = 0;
    const t2 = await openerAudioFor({ ...base, style });
    assert.equal(t2.hit, null, "(b) nothing to serve yet (the worker's model greeting, as on any miss)");
    await t2.pending;
    assert.deepEqual(renders.map((r) => "tone" in r), [true, false], "(b) styled tried, then the neutral render");
    assert.equal((await openerAudioFor({ ...base, style })).hit?.audioPcm.toString(), "neutral", "(b) the neutral opener is served next");
    //   (c) both renders throw → the request still resolves (never rejects).
    store.clear();
    renderImpl = async () => {
      throw new Error("injected");
    };
    const t3 = await openerAudioFor({ ...base, style });
    await t3.pending;
    assert.equal(t3.hit, null);
    console.log("ok: 8. opener cache: neutral = today's key + render; styled = own key, neutral served meanwhile; a failing styled render → the neutral opener");
  } finally {
    Object.assign(openerDeps, prev);
  }
}

async function openerServedEngine() {
  const prevDeps = { ...choiceEngineDeps };
  const prevEngine = { ...openerEngineDeps };
  const prevOpener = { ...openerDeps };
  let decides = 0;
  choiceEngineDeps.decide = async () => {
    decides++;
    return { decision: NO_OVERRIDE };
  };
  choiceEngineDeps.languages = async () => DEFAULT_ENGINE_LANGUAGES;
  choiceEngineDeps.alert = async () => true;
  try {
    const cfg = (r: Row) => ({ ...r, toolsConfig: null });
    const calm = (over: Partial<Row>) => {
      const r = row(over);
      return cfg({ ...r, voiceConfig: storedOf(r, { style: "calm" }) });
    };
    // The env must hold across the awaits (the served voice reads the switch at request time).
    const withEnvAsync = async <T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> => {
      const prev: Record<string, string | undefined> = {};
      for (const k of Object.keys(env)) {
        prev[k] = process.env[k];
        if (env[k] === undefined) delete process.env[k];
        else process.env[k] = env[k];
      }
      try {
        return await fn();
      } finally {
        for (const k of Object.keys(prev)) {
          if (prev[k] === undefined) delete process.env[k];
          else process.env[k] = prev[k];
        }
      }
    };
    const playable = (c: ReturnType<typeof cfg>, env: Record<string, string | undefined>) =>
      withEnvAsync(env, async () => {
        const o = receptionistOpenerVoice(c);
        return { p: await openerPlayable({ config: c, accountIsAdmin: false, phone: null }), o };
      });
    // Probe first: OpenAI-served calm → playable, styled, the decision WAS asked.
    const openai = await playable(calm({}), ON);
    assert.equal(openai.p, true, "probe: OpenAI-served → playable");
    assert.ok(openai.o.style, "probe: and styled");
    assert.equal(decides, 1, "probe: the call's engine resolution ran");
    // Grok-served fr calm → not playable (the route answers 204 before any lookup or render).
    assert.equal((await playable(calm({ realtimeProvider: "xai" }), ON)).p, false, "Grok-served → not playable");
    // Grok + he calm falls back to OpenAI (same voice id) → playable + styled.
    const he = await playable(calm({ realtimeProvider: "xai", primaryLanguage: "he", voice: "cedar" }), ON);
    assert.deepEqual([he.p, Boolean(he.o.style)], [true, true], "Grok + he (OpenAI fallback) → playable + styled");
    // Drift, switch on: the call speaks the STORED voice (cedar): playable on it, not on the column (marin).
    const drift = cfg(CASES["drifted voice id (column marin, stored cedar)"].r);
    const d = await playable(drift, ON);
    assert.deepEqual([d.o.voice, d.p], ["cedar", true], "drift on: keyed + played on the voice the call speaks");
    assert.equal(await withEnvAsync(OFF, () => openerPlayable({ config: drift, accountIsAdmin: false, phone: null })), true, "off: the column voice, the call speaks it");
    // Switch off: the derived opener voice IS the column → #618's rule exactly, case by case
    // (#618's comparison, served.voiceId === config.voice, recomputed here from the served voice).
    for (const [name, { r }] of Object.entries(CASES)) {
      const c = cfg(r);
      const off = await playable(c, OFF);
      assert.equal(off.o.voice, r.voice, `${name}: off → the column voice`);
      const served = await withEnvAsync(OFF, () => callVoiceForChoice(c, null, null, "opener"));
      const rule618 = !!served && voiceEngineOf(served) === "openai" && served.voiceId === c.voice;
      assert.equal(off.p, rule618, `${name}: off = #618's rule`);
    }
    // The decision throwing → not playable (fail-closed: the model greets).
    choiceEngineDeps.decide = async () => {
      throw new TypeError("injected");
    };
    assert.equal((await playable(calm({}), ON)).p, false, "the decision throwing → not playable");

    // The warm's gate (beforeRender) stops every render; renders go through #618's ONE seam.
    const rendered: Array<{ tone?: string }> = [];
    openerEngineDeps.render = async (x) => {
      rendered.push(x);
      return { pcm: Buffer.from("fake"), sampleRate: 24000 };
    };
    const stored = new Map<string, Buffer>();
    openerDeps.get = async (k) => (stored.has(k.textHash) ? ({ audioPcm: stored.get(k.textHash)!, voice: k.voice, sampleRate: 24000 } as never) : null);
    openerDeps.put = async (k, pcm) => {
      stored.set(k.textHash, pcm);
    };
    openerDeps.render = prevOpener.render; // the default: delegates to #618's seam
    const text = "Bonjour ! Comment puis-je vous aider ?";
    const style: OpenerStyle = { tone: VOICE_STYLE_PRESETS.calm.openai.instruction, speed: 0.92 };
    const base = { userId: UID, text, language: "fr", voice: "marin", model: "gpt-realtime-2" };
    // Sensor: with the gate open, the seam sees the renders.
    await (await openerAudioFor({ ...base, style, beforeRender: async () => true })).pending;
    assert.equal(rendered.length, 1, "sensor: the styled render reached #618's seam");
    assert.equal(rendered[0].tone, style.tone);
    rendered.length = 0;
    stored.clear();
    for (const st of [null, style]) {
      const r = await openerAudioFor({ ...base, style: st, beforeRender: async () => false });
      assert.deepEqual([r.hit, r.pending], [null, null], `${st ? "styled" : "neutral"}: gate closed → nothing`);
    }
    assert.equal(rendered.length, 0, "gate closed → no render at all");
    // THE TRAP (VP): a drifted account, switch on, ONLY the column-voice (marin) neutral row cached.
    // Every key is on the SERVED voice (cedar): the marin audio is never served → nothing (204), then cedar.
    {
      stored.clear();
      rendered.length = 0;
      const marinKey = openerHash(text);
      const dcfg = { ...drift, voice: "marin", model: "gpt-realtime-2" };
      // Probe first: switch off, the same marin row IS served (the lookup sees a presence).
      stored.set(marinKey, Buffer.from("marin-neutral"));
      openerDeps.get = async (k) => (k.voice === "marin" && stored.has(k.textHash) ? ({ audioPcm: stored.get(k.textHash)!, voice: "marin", sampleRate: 24000 } as never) : k.voice === "cedar" && stored.has(`cedar:${k.textHash}`) ? ({ audioPcm: stored.get(`cedar:${k.textHash}`)!, voice: "cedar", sampleRate: 24000 } as never) : null);
      openerDeps.put = async (k, pcm) => {
        stored.set(k.voice === "cedar" ? `cedar:${k.textHash}` : k.textHash, pcm);
      };
      const offHit = await withEnvAsync(OFF, () => resolveOpenerAudio({ config: dcfg, userId: UID, text, language: "fr" }));
      assert.equal(offHit.hit?.voice, "marin", "probe: off, the marin row is served");
      const on1 = await withEnvAsync(ON, () => resolveOpenerAudio({ config: dcfg, userId: UID, text, language: "fr" }));
      assert.equal(on1.hit, null, "on: the marin row is NEVER served (the call speaks cedar) → 204");
      await on1.pending;
      assert.deepEqual(rendered.map((x) => (x as { voice: string }).voice), ["cedar"], "on: the neutral render is on cedar");
      const on2 = await withEnvAsync(ON, () => resolveOpenerAudio({ config: dcfg, userId: UID, text, language: "fr" }));
      assert.deepEqual([on2.hit?.voice, on2.hit?.audioPcm.toString()], ["cedar", "fake"], "then 200 cedar");
    }
    console.log("ok: 9. one rule (openerPlayable): OpenAI → styled; Grok fr → not playable; Grok he → styled; drift on → the stored voice; off = #618; the gate stops every render");
  } finally {
    Object.assign(choiceEngineDeps, prevDeps);
    Object.assign(openerEngineDeps, prevEngine);
    Object.assign(openerDeps, prevOpener);
  }
}

openerCache()
  .then(openerServedEngine)
  .catch((e) => {
  console.error(e);
  process.exit(1);
});
