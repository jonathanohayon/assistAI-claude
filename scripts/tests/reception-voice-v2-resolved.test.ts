// MERGE GATE, proof 2: with RECEPTION_STORED_VOICE unset, a reception call's
// RESOLVED voice (the payload's voiceConfig + realtimeProvider, model, voice,
// speed, noiseReductionLevel, voiceProfile, and the language guard's verdict)
// is identical before and after the move to v2. For every case today WROTE,
// the row the NEW path writes (voice_config = its v2 voice, + its columns) is
// run through the SAME resolver (scripts/tests/lib/reception-voice-v2-golden.ts
// resolveReceptionCall: the steps of lib/agent/session-config/inbound.ts for
// an account call) and must deep-equal resolved-golden.json (today's row,
// generated on web main 4832d44c).
//
// Without the module (this test's own branch): the presence controls run
// (incl. "the resolver reproduces the golden from today's rows"), then the
// test SKIPS with one line. Any other failure is red.
//
// Mutants the TL runs on the MERGED branch (each must turn this test red;
// M1 and M2 proven red on a scratch stand-in of the module, 16/12):
//   M1 drop the column write (`columns: input.storedColumns`) → the served
//      voice / pace / profile of every changing case diverges;
//   M2 columns from the v2 row without toVoiceV1 (see the differential's M2)
//      → the served speed / profile diverge;
//   M4 the receptionist reads its stored v2 voice with the switch unset
//      (e.g. receptionStoredVoiceEnabled returning true) → every v2 row with
//      a non-warm sampleStyle / speed stop serves another speed / style line.
//
// Run with:  env -u DATABASE_URL -u RECEPTION_STORED_VOICE npx tsx scripts/tests/reception-voice-v2-resolved.test.ts
import assert from "node:assert/strict";

import {
  json,
  loadReceptionV2,
  muteFallbackEvents,
  readColumnsGolden,
  readResolvedGolden,
  resolveReceptionCall,
  RV2_SKIP_LINE,
  sameBytes,
  type WriteResult,
} from "./lib/reception-voice-v2-golden";

delete process.env.RECEPTION_STORED_VOICE;
muteFallbackEvents();
const golden = readColumnsGolden();
const resolved = readResolvedGolden();
const written = Object.keys(golden.cases).filter((id) => golden.cases[id].result.ok);

// ── Presence controls (run on every branch) ─────────────────────────────
assert.deepEqual(Object.keys(resolved.cases), written, "one resolved golden per case today wrote, in the grid's order");
const distinct = new Set(Object.values(resolved.cases).map((v) => JSON.stringify(v)));
assert.ok(distinct.size >= 100, `the resolved goldens vary (${distinct.size} distinct)`);
const engines = new Set(Object.values(resolved.cases).map((v) => (v as { realtimeProvider: string }).realtimeProvider));
assert.ok(["openai", "gemini", "xai", "openai_live"].every((e) => engines.has(e)), `every served engine is in the goldens (${[...engines].join(",")})`);
const guards = new Set(Object.values(resolved.cases).map((v) => (v as { guard: string }).guard));
assert.ok(guards.has("fallback") && guards.has("speaks"), "the language guard's fallback is exercised");
// The resolver reproduces the golden from TODAY's rows (deterministic, current).
let reproduced = 0;
for (const id of written) {
  const c = golden.cases[id];
  const r = c.result as Extract<WriteResult, { ok: true }>;
  const now = resolveReceptionCall({ columns: r.columns, voiceConfig: r.voiceConfig, primaryLanguage: golden.stored[c.stored].primaryLanguage });
  assert.ok(sameBytes(now, resolved.cases[id]), `${id}: the resolver no longer reproduces its golden`);
  reproduced++;
}
// The sensor: one column altered → the resolved voice differs.
const probe = written.find((id) => id.startsWith("v1-warm-normal|noop-empty|"))!;
const pr = golden.cases[probe].result as Extract<WriteResult, { ok: true }>;
const base = { columns: pr.columns, voiceConfig: pr.voiceConfig, primaryLanguage: "fr" };
assert.ok(!sameBytes(resolveReceptionCall({ ...base, columns: { ...pr.columns, voice: "coral" } }), resolved.cases[probe]), "another voice column → detected");
assert.ok(!sameBytes(resolveReceptionCall({ ...base, columns: { ...pr.columns, speed: 1.1 } }), resolved.cases[probe]), "another speed column → detected");
// With the switch unset, the stored voice_config is not read (the columns are the call's voice).
assert.ok(sameBytes(resolveReceptionCall({ ...base, voiceConfig: { version: 1, anything: "else" } }), resolved.cases[probe]), "switch unset: voice_config is not served");
process.env.RECEPTION_STORED_VOICE = "on";
assert.throws(() => resolveReceptionCall(base), /must be unset/, "the resolver refuses to run with the switch set");
delete process.env.RECEPTION_STORED_VOICE;
console.log(`presence controls: ${written.length} resolved goldens (${distinct.size} distinct), ${reproduced} reproduced from today's rows`);

// ── The gate (the new module) ───────────────────────────────────────────
// Loaded only when present (CJS test: no top-level await). Any failure → red.
async function gate(): Promise<void> {
  const mod = await loadReceptionV2();
  if (!mod) {
    console.log(RV2_SKIP_LINE);
    return;
  }

  const divergences: string[] = [];
  for (const id of written) {
    const c = golden.cases[id];
    const s = golden.stored[c.stored];
    const next = mod.planReceptionVoiceV2Write({ storedVoiceConfig: json(s.voiceConfig), storedColumns: json(s.columns), v1Patch: json(golden.patches[c.patch]), actor: c.actor });
    if (!next.ok) {
      divergences.push(`${id}: today wrote, the new path refused ${next.status}`);
      continue;
    }
    // The row the new path leaves: its v2 voice_config + its columns (as stored: JSON).
    const now = resolveReceptionCall({ columns: json(next.columns), voiceConfig: json(next.voiceConfig), primaryLanguage: s.primaryLanguage });
    if (!sameBytes(now, resolved.cases[id])) divergences.push(`${id}: resolved ${JSON.stringify(now)} != golden ${JSON.stringify(resolved.cases[id])}`);
  }
  if (divergences.length) console.error(divergences.slice(0, 20).join("\n"));
  assert.equal(divergences.length, 0, `${divergences.length} resolved call voice(s) changed`);
  console.log(`ALL RECEPTION-VOICE-V2 RESOLVED TESTS PASSED (${written.length} cases, switch unset)`);
}

gate().catch((e) => {
  console.error(e);
  process.exit(1);
});
