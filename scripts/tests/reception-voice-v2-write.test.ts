// Unit tests for the receptionist panel's v2 write (lib/voice/reception-v2-write.ts) and its
// route glue (lib/voice/route-writes.ts inboundVoiceConfigUpdates / inboundLegacyVoiceUpdates).
// Pure: no database, no env, mock values only.
// Run with:  npx tsx scripts/tests/reception-voice-v2-write.test.ts
// DECLARED edit: the internal-path map moved server-side (lib/voice/field-ids-internal.ts).
import { internalFieldIdOf as fieldIdOf } from "../../lib/voice/field-ids-internal";
import assert from "node:assert/strict";

import { DEFAULT_VOICE_V2, mergeVoiceV2, PACE_TO_SPEED_STOP, toVoiceV1, voiceV1ToV2, type VoiceV2 } from "tamara-voice";

import { voicesFor } from "../../lib/realtime";
import { fromInboundColumns } from "../../lib/voice/adapters";
import { DEFAULT_VOICE, VOICE_STYLES, type Voice } from "../../lib/voice/contract";
import { VOICE_PACES } from "../../lib/voice/public";
import { setVoiceContractFallbackSink } from "../../lib/voice/read";
import { planReceptionVoiceV2Write, refreshReceptionVoiceV2, type ReceptionVoiceWriteResult } from "../../lib/voice/reception-v2-write";
import { inboundLegacyVoiceUpdates, inboundVoiceConfigUpdates } from "../../lib/voice/route-writes";
import { inboundVoiceAfterLegacyWrite, VOICE_ADMIN_ONLY_PATHS } from "../../lib/voice/store";

const J = (x: unknown) => JSON.stringify(x);
const events: unknown[] = [];
setVoiceContractFallbackSink((e) => void events.push(e));

const COLUMNS = { voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: 8 };
const okv = (r: ReceptionVoiceWriteResult, what: string) => {
  assert.ok(r.ok, `${what}: ${J(r)}`);
  return r as Extract<ReceptionVoiceWriteResult, { ok: true }>;
};
const write = (stored: unknown, v1Patch: unknown, actor: "tenant" | "admin" = "admin") =>
  planReceptionVoiceV2Write({ storedVoiceConfig: stored, storedColumns: COLUMNS, v1Patch, actor });
const mergeOk = (s: VoiceV2, p: unknown) => {
  const r = mergeVoiceV2(s, p);
  assert.ok(r.ok, J(r));
  return r.value;
};

// Real v2 rows (written by the v2 merge, as the vox screen does): warmth / emotion / language set.
const V2_TONED = mergeOk(DEFAULT_VOICE_V2, { style: { warmth: 3, emotion: 1 }, language: { preferred: "fr" } });
const V2_FAST_TONED = mergeOk(V2_TONED, { style: { speed: 4 } });
const V2_PRESET_CALM = voiceV1ToV2({ ...DEFAULT_VOICE, style: "calm" }); // preset mode, nothing stored off the middle
const V2_PRESET_DYNAMIC_SLOW = { ...voiceV1ToV2({ ...DEFAULT_VOICE, style: "dynamic", pace: "slow" }), language: { preferred: "en" as const } };
const V2_ROWS: Record<string, VoiceV2> = { toned: V2_TONED, "fast toned": V2_FAST_TONED, "preset calm": V2_PRESET_CALM, "preset dynamic slow + language": V2_PRESET_DYNAMIC_SLOW };
for (const [name, v] of Object.entries(V2_ROWS)) assert.equal(v.version, 2, `${name}: a v2 row`);

// ── 1. The mapping: each pace notch ↔ style.speed stop; style → sampleStyle ───────────
for (const [name, stored] of Object.entries(V2_ROWS)) {
  for (const pace of VOICE_PACES) {
    const r = okv(write(stored, { pace }), `${name} pace ${pace}`);
    assert.equal(toVoiceV1(r.voiceConfig).pace, pace, `${name}: pace ${pace} reads back`);
    if (pace === toVoiceV1(stored).pace) {
      assert.ok(r.unchanged, `${name}: the stored pace re-sent → unchanged`);
    } else {
      assert.equal(r.voiceConfig.pace, undefined, `${name}: a written pace is a speed stop, never a kept v1 pace`);
      const stop = PACE_TO_SPEED_STOP[pace];
      assert.equal(r.voiceConfig.style?.speed, stop === 2 ? undefined : stop, `${name}: pace ${pace} → style.speed ${stop}`);
    }
    assert.equal((r.columns.voiceProfile as { pace: string }).pace, pace, `${name}: the pace column`);
  }
  for (const style of VOICE_STYLES) {
    const r = okv(write(stored, { style }), `${name} style ${style}`);
    assert.equal(r.voiceConfig.sampleStyle, style, `${name}: style ${style} → sampleStyle`);
    assert.equal(toVoiceV1(r.voiceConfig).pace, toVoiceV1(stored).pace, `${name}: a style edit keeps the pace`);
  }
}
// A preset + a pace in ONE write keeps both (a non-warm sampleStyle would clear a stop not resent).
for (const [name, stored] of Object.entries(V2_ROWS)) {
  for (const style of VOICE_STYLES) {
    for (const pace of VOICE_PACES) {
      const r = okv(write(stored, { style, pace }), `${name} ${style} + ${pace}`);
      const v1 = toVoiceV1(r.voiceConfig);
      assert.deepEqual([v1.style, v1.pace], [style, pace], `${name}: ${style} + ${pace} both kept`);
    }
  }
}
// warmth / emotion / language untouched by every panel write.
for (const [name, stored] of Object.entries(V2_ROWS)) {
  const patches: unknown[] = [{ pace: "fast" }, { style: "calm" }, { style: "professional", pace: "very_slow" }, { style: "warm" }, { patience: 2 }, { voiceId: "cedar" }, { bargeIn: false, keyTerms: ["Mock"] }, { advanced: { speed: 1.2 } }];
  for (const p of patches) {
    const r = okv(write(stored, p), `${name} ${J(p)}`);
    assert.equal(J(r.voiceConfig.language), J(stored.language), `${name} ${J(p)}: language kept`);
    assert.equal(r.voiceConfig.style?.warmth, stored.style?.warmth, `${name} ${J(p)}: warmth kept`);
    assert.equal(r.voiceConfig.style?.emotion, stored.style?.emotion, `${name} ${J(p)}: emotion kept`);
  }
}
// Over a stored v2 row, the written v1 view and the columns = today's v1 write on that row's v1 view.
{
  const patches: unknown[] = [
    {}, { pace: "fast" }, { pace: "normal" }, { style: "dynamic" }, { style: "calm", pace: "slow" }, { style: "warm", pace: "very_fast" },
    { patience: 2, bargeIn: false }, { voiceId: "cedar" }, { noiseReduction: 5, languageLock: true }, { advanced: { speed: 1.13 } },
    { pace: "slow", advanced: { speed: 1.1 } }, { engine: "xai" }, { advanced: { model: null } }, { keyTerms: ["Mock"], pronunciations: [{ term: "Mock", sayAs: "mok" }] },
  ];
  let n = 0;
  for (const [name, stored] of Object.entries(V2_ROWS)) {
    for (const p of patches) {
      const r = okv(write(stored, p), `${name} ${J(p)}`);
      const today = okv(write(toVoiceV1(stored), p), `${name} ${J(p)} (v1 view)`);
      assert.equal(J(toVoiceV1(r.voiceConfig)), J(toVoiceV1(today.voiceConfig)), `${name} ${J(p)}: the v1 view = today's`);
      assert.equal(J(r.columns), J(today.columns), `${name} ${J(p)}: the columns = today's`);
      n++;
    }
  }
  console.log(`ok: 1. mapping: ${VOICE_PACES.length} pace notches ↔ stops, ${VOICE_STYLES.length} styles → sampleStyle, preset + pace in one write, v2 keys kept; ${n} v2 writes = today's v1 view + columns`);
}

// ── 2. The round trip toVoiceV1(voiceV1ToV2(v)) == v over a grid ─────────────────────
{
  let n = 0;
  for (const style of VOICE_STYLES)
    for (const pace of VOICE_PACES)
      for (const speed of [null, 1.13])
        for (const engine of ["auto", "openai", "gemini", "xai"] as const)
          for (const voiceId of ["marin", "cedar"]) {
            const v: Voice = { ...DEFAULT_VOICE, style, pace, engine, voiceId, advanced: { ...DEFAULT_VOICE.advanced, speed } };
            assert.equal(J(toVoiceV1(voiceV1ToV2(v))), J(v), `round trip ${J({ style, pace, speed, engine, voiceId })}`);
            n++;
          }
  // A NULL / v1 row writes today's result read as v2 (lossless).
  for (const stored of [null, { ...DEFAULT_VOICE, style: "calm", pace: "slow" }]) {
    const r = okv(write(stored, { pace: "fast" }), `v1 row ${J(stored)}`);
    assert.equal(r.voiceConfig.version, 2, "a v1 / NULL row is written as v2");
    assert.equal(r.unchanged, false);
    assert.equal(J(r.columns), J(okv(write(stored, { pace: "fast" }), "again").columns), "deterministic");
  }
  console.log(`ok: 2. round trip over ${n} v1 voices`);
}

// ── 3. The gate: a tenant can't write an admin-only path; refusals are today's ───────
{
  const adminPatches: Record<string, unknown> = {
    engine: { engine: "xai" },
    "advanced.model": { advanced: { model: "mock-model" } },
    "advanced.voiceOverrides": { advanced: { voiceOverrides: { xai: "rex" } } },
    "advanced.openaiTurnMode": { advanced: { openaiTurnMode: "semantic_vad" } },
    "advanced.openaiEagerness": { advanced: { openaiEagerness: "high" } },
    "advanced.openaiNoiseReduction": { advanced: { openaiNoiseReduction: "near_field" } },
    "advanced.openaiReasoning": { advanced: { openaiReasoning: "low" } },
    "advanced.grokReasoning": { advanced: { grokReasoning: "none" } },
    style: { style: "calm" },
  };
  assert.deepEqual(Object.keys(adminPatches).filter((k) => k !== "style").sort(), [...VOICE_ADMIN_ONLY_PATHS].sort(), "every admin-only path is probed");
  for (const stored of [null, DEFAULT_VOICE, V2_TONED, V2_PRESET_CALM]) {
    for (const [path, p] of Object.entries(adminPatches)) {
      const t = write(stored, p, "tenant");
      if (path === "style" && stored === V2_PRESET_CALM) {
        // calm IS the stored style: not a change, so not gated (today's rule).
        assert.ok(t.ok, J(t));
        continue;
      }
      assert.deepEqual(t, { ok: false, status: 403, body: { error: "admin_only", fields: [`voice.${fieldIdOf(path)}`] } }, `tenant ${path} on ${J(stored)?.slice(0, 40)}: 403`);
      // Presence control: the same write by an admin goes through (the gate, not the value, refused it).
      if (path !== "advanced.model") assert.ok(write(stored, p, "admin").ok, `admin ${path}: allowed`);
    }
    // A tenant's own fields pass; invalid and unknown voices are today's 400.
    assert.ok(write(stored, { pace: "fast", patience: 2 }, "tenant").ok, "tenant pace + patience");
    assert.deepEqual(write(stored, { patience: 9 }, "tenant"), { ok: false, status: 400, body: { error: "invalid_voice_config", fields: ["voice.patience"] } });
    const unknownVoice = write(stored, { voiceId: "nobody" }, "tenant");
    assert.equal(unknownVoice.ok, false);
    assert.equal((unknownVoice as { status: number }).status, 400);
  }
  console.log("ok: 3. the gate: every admin-only path → 403 for a tenant (presence: allowed for an admin), today's 400s");
}

// ── 4. No 409 over a stored v2 voice: the route glue writes the merge ──────────────
{
  const row = { ...COLUMNS, voiceConfig: V2_TONED };
  const w = inboundVoiceConfigUpdates({ voiceConfig: { patience: 2 } }, row, true, voicesFor);
  assert.ok(w && "updates" in w, `no 409: ${J(w)}`);
  assert.equal(J(w.updates.voiceConfig), J({ ...V2_TONED, patience: 2 }), "the v2 voice merged");
  assert.equal(J(w.voice), J(toVoiceV1(w.updates.voiceConfig as VoiceV2)), "voice = the written v1 view");
  assert.equal((w.updates.voiceProfile as { turnSensitivity: number }).turnSensitivity, 2, "the column follows");
  const tenant = inboundVoiceConfigUpdates({ voiceConfig: { pace: "slow" } }, row, false, voicesFor);
  assert.ok(tenant && "updates" in tenant && (tenant.updates.voiceConfig as VoiceV2).style?.speed === 1, "a tenant's pace over v2: written");
  // No change → nothing written (as before).
  assert.deepEqual(inboundVoiceConfigUpdates({ voiceConfig: {} }, row, false, voicesFor), { updates: {}, voice: toVoiceV1(V2_TONED) });
  assert.ok(okv(write(V2_TONED, { pace: "normal" }), "same pace").unchanged, "a re-sent value: unchanged");
  // Today's refusals before the write: a conflict, the gate.
  assert.deepEqual(inboundVoiceConfigUpdates({ voiceConfig: { patience: 2 }, speed: 1.2 }, row, true, voicesFor), { error: { status: 400, body: { error: "voice_config_conflict", fields: ["speed"] } } });
  assert.deepEqual(inboundVoiceConfigUpdates({ voiceConfig: { engine: "xai" } }, row, false, voicesFor), { error: { status: 403, body: { error: "admin_only", fields: ["voice.engine"] } } });
  console.log("ok: 4. a stored v2 voice: merged and written (no 409), no-op writes nothing, refusals unchanged");
}

// ── 5. refreshReceptionVoiceV2 mirrors the columns' keys into v2 ───────────────────
{
  const next = {
    voice: "cedar",
    model: "mock-model",
    speed: 1.13,
    realtimeProvider: "xai",
    voiceProfile: { pace: "fast", turnSensitivity: 2, bargeIn: false, keyTerms: ["Mock"], voiceOverrides: { xai: "rex" }, fillers: false },
    noiseReductionLevel: 5,
  };
  for (const [name, stored] of Object.entries(V2_ROWS)) {
    const { voiceConfig } = refreshReceptionVoiceV2({ storedVoiceConfig: stored, nextColumns: next });
    const v = voiceConfig as VoiceV2;
    assert.equal(v.version, 2, `${name}: still v2`);
    assert.equal(J(toVoiceV1(v)), J({ ...fromInboundColumns(next), style: stored.sampleStyle }), `${name}: the v1 view = the columns (style kept)`);
    assert.deepEqual([v.voiceId, v.engine, v.advanced.model, v.advanced.speed, v.patience, v.noiseReduction], ["cedar", "xai", "mock-model", 1.13, 2, 5], `${name}: keys mirrored`);
    assert.equal(v.sampleStyle, stored.sampleStyle, `${name}: sampleStyle kept`);
    assert.equal(J(v.language), J(stored.language), `${name}: language kept`);
    assert.equal(v.style?.warmth, stored.style?.warmth, `${name}: warmth kept`);
    assert.equal(v.style?.emotion, stored.style?.emotion, `${name}: emotion kept`);
    // Presence control: columns that already match change nothing.
    const same = refreshReceptionVoiceV2({ storedVoiceConfig: v, nextColumns: next });
    assert.equal(J(same.voiceConfig), J(v), `${name}: in step → unchanged`);
  }
  // A v1 / NULL row: today's refresh, byte for byte.
  for (const stored of [null, { ...DEFAULT_VOICE, style: "calm" }]) {
    assert.equal(J(refreshReceptionVoiceV2({ storedVoiceConfig: stored, nextColumns: next }).voiceConfig), J(inboundVoiceAfterLegacyWrite(stored, next)), "v1 / NULL: today's");
  }
  // Through the route glue: a v2 row written only when the mirror changes it.
  // (The model column's default marker is mirrored too, as today's v1 refresh does.)
  const row = { ...COLUMNS, voiceConfig: refreshReceptionVoiceV2({ storedVoiceConfig: V2_TONED, nextColumns: COLUMNS }).voiceConfig };
  assert.equal((row.voiceConfig as VoiceV2).advanced.model, COLUMNS.model, "the model column mirrored");
  assert.deepEqual(inboundLegacyVoiceUpdates(row, {}), {}, "in step: nothing written");
  const moved = inboundLegacyVoiceUpdates(row, { voice: "cedar" });
  assert.equal((moved.voiceConfig as VoiceV2).voiceId, "cedar", "the voice column mirrored");
  assert.equal((moved.voiceConfig as VoiceV2).style?.warmth, 3, "warmth kept");
  const sw = inboundLegacyVoiceUpdates(row, { realtimeProvider: "xai" });
  assert.ok("voice" in sw && "voiceProfile" in sw, "an engine switch: the columns follow");
  assert.equal((sw.voiceConfig as VoiceV2).engine, "xai", "an engine switch: v2 mirrors the engine");
  assert.equal(J((sw.voiceConfig as VoiceV2).advanced.voiceOverrides), J((sw.voiceProfile as { voiceOverrides: unknown }).voiceOverrides), "an engine switch: the override mirrored");
  console.log("ok: 5. refreshReceptionVoiceV2 mirrors voiceId / engine / model / speed / pace / profile into v2, v2 keys kept; v1 rows: today's");
}

assert.deepEqual(events, [], "no voice_contract_fallback for readable rows");
console.log("ALL RECEPTION-VOICE-V2-WRITE TESTS PASSED");
