// MERGE GATE, proof 3: a reception voice written as v2 by the vox screens
// (warmth / emotion stops, a preferred language, a kept preset tone, a
// sampleStyle) KEEPS its warmth, emotion and language through ANY reception
// save (every v1 panel patch of the grid × tenant / admin) and through the
// legacy-only refresh (refreshReceptionVoiceV2). A refusal is allowed (today's
// gate on the v1 view, the same status + body) but never the old 409
// voice_v2_stored, and a save that gate accepts is never refused.
// The v2 rows are built with tamara-voice's own parseVoiceV2 / mergeVoiceV2
// (mock values), never typed by hand.
//
// Without the module (this test's own branch): the presence controls run,
// then the test SKIPS with one line. Any other failure is red.
//
// Mutants the TL runs on the MERGED branch (each must turn this test red;
// all three proven red on a scratch stand-in of the module, 16/12):
//   M5 applyTenantVoiceEdit in place of mergeVoiceV2 for a tenant save →
//      the reception's tenant-editable fields are v2 ADMIN keys: tenant saves
//      on a v2 row are refused where today's gate on the v1 view accepts
//      (e.g. "voice.sampleStyle: not editable by a tenant") → red here;
//   M6 the v1 round trip on a stored v2 (voiceV1ToV2(toVoiceV1(stored)) merged
//      with the patch) → warmth / emotion / language dropped → red here;
//   M7 refreshReceptionVoiceV2 rebuilt from the columns alone
//      (voiceV1ToV2(toVoiceV1(...)) / fromInboundColumns) → red here.
//
// Run with:  env -u DATABASE_URL npx tsx scripts/tests/reception-voice-v2-keeps-v2.test.ts
import assert from "node:assert/strict";

import { displayedStyle, mergeVoiceV2, parseVoiceV2, STYLE_PRESET_STOPS, toVoiceV1, voiceV1ToV2, type VoiceStyle, type VoiceV2 } from "tamara-voice";

import { LEGACY_DEFAULT_OPENAI_MODEL } from "../../lib/openai-latest-model";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { inboundColumnsFromVoice } from "../../lib/voice/store";
import {
  ACTORS,
  json,
  loadReceptionV2,
  muteFallbackEvents,
  readColumnsGolden,
  RV2_SKIP_LINE,
  sameBytes,
  todayWrite,
  type Columns,
} from "./lib/reception-voice-v2-golden";

muteFallbackEvents();

const ok = (r: ReturnType<typeof parseVoiceV2>, what: string): VoiceV2 => {
  if (!r.ok) throw new Error(`${what}: ${r.error}`);
  return r.value;
};
const fromV1 = (over: Partial<Voice>) => voiceV1ToV2({ ...DEFAULT_VOICE, ...over } as never);

/** Vox-shaped stored v2 rows (mock values), canonical (parseVoiceV2). */
function voxRows(): Record<string, VoiceV2> {
  const out: Record<string, VoiceV2> = {};
  out["vox-warmth-emotion-he"] = ok(mergeVoiceV2(fromV1({}), { style: { warmth: 4, emotion: 0 }, language: { preferred: "he", adapt: false } }), "A");
  out["vox-professional-en"] = ok(mergeVoiceV2(fromV1({ style: "professional" }), { language: { preferred: "en" } }), "B");
  const dyn = ok(mergeVoiceV2(fromV1({ style: "dynamic", voiceId: "coral" }), { style: { speed: 1 } }, { visibleControls: ["speed"] }), "C");
  out["vox-presetTone-dynamic"] = ok(mergeVoiceV2(dyn, { language: { preferred: "fr" } }), "C2");
  out["vox-gemini-warmth"] = ok(mergeVoiceV2(fromV1({ engine: "gemini" }), { style: { warmth: 0, emotion: 4, speed: 1 }, language: { preferred: "fr" } }), "D");
  out["vox-calm-speed-he"] = ok(mergeVoiceV2(fromV1({ style: "calm", pace: "slow", keyTerms: ["Mockbrand"] }), { style: { speed: 0, warmth: 3 }, language: { preferred: "he" } }), "E");
  for (const [k, v] of Object.entries(out)) out[k] = ok(parseVoiceV2(json(v)), `${k} canonical`);
  return out;
}

/**
 * What a reception save must keep of a stored v2: the warmth and emotion the
 * sliders SHOW (tamara-voice displayedStyle: a preset's implicit stops count,
 * so a speed edit that turns a preset's implicit warmth / emotion into the
 * same explicit stops keeps them), the language, and a kept preset tone when
 * the save names no style.
 * ONE tolerance (open question for the PM / VP, see the report): an ADMIN
 * save that picks ANOTHER style preset (v1 `style` → sampleStyle) may show
 * either the stored warmth / emotion or that preset's own stops
 * (STYLE_PRESET_STOPS): picking a preset is a request for its tone. The
 * language is never tolerated.
 */
function keepsV2Divergence(id: string, stored: VoiceV2, written: unknown, namedStyle: VoiceStyle | null): string[] {
  const p = parseVoiceV2(json(written));
  if (!p.ok) return [`${id}: the written voice_config is not a valid v2 (${p.error})`];
  if (p.value.version !== 2) return [`${id}: written as v${p.value.version}, not v2`];
  const out: string[] = [];
  const tone = (v: VoiceV2) => {
    const d = displayedStyle(v);
    return JSON.stringify({ warmth: d.warmth, emotion: d.emotion });
  };
  const allowed = [tone(stored)];
  if (namedStyle && namedStyle !== stored.sampleStyle) {
    const s = STYLE_PRESET_STOPS[namedStyle];
    allowed.push(JSON.stringify({ warmth: s.warmth, emotion: s.emotion }));
  }
  if (!allowed.includes(tone(p.value))) out.push(`${id}: warmth / emotion ${tone(stored)} → ${tone(p.value)}`);
  if (JSON.stringify(p.value.language) !== JSON.stringify(stored.language)) out.push(`${id}: language ${JSON.stringify(stored.language)} → ${JSON.stringify(p.value.language)}`);
  if (!namedStyle && stored.presetTone !== p.value.presetTone) out.push(`${id}: presetTone ${stored.presetTone} → ${p.value.presetTone}`);
  return out;
}

const rows = voxRows();
const columnsOf = (v: VoiceV2) => inboundColumnsFromVoice(toVoiceV1(v) as unknown as Voice, LEGACY_DEFAULT_OPENAI_MODEL) as unknown as Columns;
const patches = readColumnsGolden().patches;

// ── Presence controls (run on every branch) ─────────────────────────────
const all = Object.values(rows);
assert.ok(all.some((v) => v.style?.warmth !== undefined) && all.some((v) => v.style?.emotion !== undefined), "the rows carry warmth and emotion stops");
assert.ok(all.every((v) => v.language?.preferred), "every row carries a preferred language");
assert.equal(rows["vox-presetTone-dynamic"].presetTone, "dynamic", "a row keeps a preset tone");
assert.equal(rows["vox-professional-en"].sampleStyle, "professional", "a row keeps a non-default sampleStyle");
assert.ok(Object.keys(patches).length >= 50, `every panel patch of the grid (${Object.keys(patches).length})`);
// The sensor: the row itself → 0; the v1 round trip (M6) → red; a warmth edit → red; a v1 write → red.
for (const [id, v] of Object.entries(rows)) {
  assert.deepEqual(keepsV2Divergence(id, v, v, null), [], `${id}: itself keeps everything`);
  assert.ok(keepsV2Divergence(id, v, voiceV1ToV2(toVoiceV1(v)), null).length >= 1, `${id}: the v1 round trip → detected`);
  assert.ok(keepsV2Divergence(id, v, toVoiceV1(v), null).length >= 1, `${id}: a v1 voice written → detected`);
}
assert.equal(keepsV2Divergence("A", rows["vox-warmth-emotion-he"], ok(mergeVoiceV2(rows["vox-warmth-emotion-he"], { style: { warmth: 2 } }), "A'"), null).length, 1, "a warmth change → detected");
// The tolerance is narrow: the same warmth loss under a save naming the STORED style → still detected.
assert.ok(keepsV2Divergence("A", rows["vox-warmth-emotion-he"], voiceV1ToV2(toVoiceV1(rows["vox-warmth-emotion-he"])), "warm").length >= 1, "a warm save on a warm row → no tolerance");
console.log(`presence controls: ${Object.keys(rows).length} vox v2 rows × ${Object.keys(patches).length} patches × ${ACTORS.length} actors`);

// ── The gate (the new module) ───────────────────────────────────────────
// Loaded only when present (CJS test: no top-level await). Any failure → red.
async function gate(): Promise<void> {
  const mod = await loadReceptionV2();
  if (!mod) {
    console.log(RV2_SKIP_LINE);
    return;
  }

  const divergences: string[] = [];
  let wrote = 0;
  let refusedN = 0;
  for (const [rid, v] of Object.entries(rows)) {
    for (const [pid, patch] of Object.entries(patches)) {
      for (const actor of ACTORS) {
        const id = `${rid}|${pid}|${actor}`;
        const r = mod.planReceptionVoiceV2Write({ storedVoiceConfig: json(v), storedColumns: columnsOf(v), v1Patch: json(patch), actor });
        // The same gate as today's on the row's v1 view (the contract: the
        // existing web gate on the v1 view, its refusals unchanged).
        const viewGate = todayWrite({ voiceConfig: toVoiceV1(v), columns: columnsOf(v), primaryLanguage: "fr" }, json(patch), actor);
        if (!viewGate.ok && (r.ok || r.status !== viewGate.status || !sameBytes(json(r.body), viewGate.body))) {
          divergences.push(`${id}: today's gate on the v1 view refuses ${viewGate.status} ${JSON.stringify(viewGate.body)}, the new path ${r.ok ? "wrote" : `${r.status} ${JSON.stringify(r.body)}`}`);
        }
        if (viewGate.ok && !r.ok) divergences.push(`${id}: today's gate on the v1 view accepts, the new path refused ${r.status} ${JSON.stringify(r.body)}`);
        if (!r.ok) {
          refusedN++;
          const err = (r.body as { error?: unknown } | null)?.error;
          if (r.status === 409 || err === "voice_v2_stored") divergences.push(`${id}: refused with the old 409 voice_v2_stored`);
          continue;
        }
        wrote++;
        const named = patch && typeof patch === "object" && "style" in patch ? ((patch as { style: VoiceStyle }).style ?? null) : null;
        divergences.push(...keepsV2Divergence(id, v, r.voiceConfig, named));
      }
    }
  }
  // The legacy-only refresh (onboarding, persona set, default prompt, an admin engine change).
  const nextColumnSets: Record<string, (c: Columns) => Columns> = {
    voice: (c) => ({ ...c, voice: "coral" }),
    speed: (c) => ({ ...c, speed: 1.2 }),
    pace: (c) => ({ ...c, voiceProfile: { ...(c.voiceProfile as object), pace: "fast" } }),
    engine: (c) => ({ ...c, realtimeProvider: "xai" }),
    noise: (c) => ({ ...c, noiseReductionLevel: 3 }),
    same: (c) => c,
  };
  let refreshed = 0;
  for (const [rid, v] of Object.entries(rows)) {
    for (const [nid, f] of Object.entries(nextColumnSets)) {
      const out = mod.refreshReceptionVoiceV2({ storedVoiceConfig: json(v), nextColumns: json(f(columnsOf(v))) });
      divergences.push(...keepsV2Divergence(`refresh ${rid}|${nid}`, v, out.voiceConfig, null));
      refreshed++;
    }
  }
  if (divergences.length) console.error(divergences.slice(0, 40).join("\n"));
  assert.equal(divergences.length, 0, `${divergences.length} divergence(s): a v2 key lost or a gate unlike the v1 view`);
  assert.ok(wrote > 0, "the new path wrote at least one v2 save");
  console.log(`ALL RECEPTION-VOICE-V2 KEEPS-V2 TESTS PASSED (${wrote} saves written, ${refusedN} refused, ${refreshed} refreshes)`);
}

gate().catch((e) => {
  console.error(e);
  process.exit(1);
});
