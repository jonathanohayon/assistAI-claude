// MERGE GATE, proof 1: moving the reception voice save to v2 must not change
// a call. For EVERY case of the grid (stored voice_config null / v1 / garbage
// × every v1 panel patch × tenant / admin), the legacy columns the NEW path
// (lib/voice/reception-v2-write.ts planReceptionVoiceV2Write) writes are
// BYTE-IDENTICAL to what TODAY's v1 path wrote (columns-golden.json,
// generated on web main 4832d44c by scripts/gen-reception-voice-v2-golden.ts),
// and every refusal has today's status + body.
//
// Without the module (this test's own branch): the presence controls run,
// then the test SKIPS with one line. Any other failure (an import that
// throws, a missing export) is red.
//
// Mutants the TL runs on the MERGED branch (each must turn this test red;
// M1 and M2 proven red on a scratch stand-in of the module, 16/12):
//   M1 drop the column write: planReceptionVoiceV2Write returns the stored
//      columns (`columns: input.storedColumns`) → every case that changes a
//      column diverges;
//   M2 columns from the v2 row WITHOUT toVoiceV1: build the columns from a
//      v1 view that ignores the v2 speed stop / sampleStyle (e.g.
//      inboundColumnsFromVoice({ ...DEFAULT_VOICE, voiceId: merged.voiceId }))
//      → the pace / style / field cases diverge;
//   M3 a new refusal (e.g. 409 voice_v2_stored on a v1 row) or a dropped gate
//      (actor ignored) → the refusal cases diverge.
//
// Run with:  env -u DATABASE_URL npx tsx scripts/tests/reception-voice-v2-differential.test.ts
import assert from "node:assert/strict";

import {
  columnsDivergence,
  pathsOnly,
  COLUMN_KEYS,
  json,
  loadReceptionV2,
  muteFallbackEvents,
  readColumnsGolden,
  RV2_SKIP_LINE,
  type WriteResult,
} from "./lib/reception-voice-v2-golden";

muteFallbackEvents();
const golden = readColumnsGolden();
const ids = Object.keys(golden.cases);

// ── Presence controls (run on every branch) ─────────────────────────────
// The golden really covers the grid and really varies.
assert.equal(ids.length, golden._meta.cases, "every case of the generator is in the file");
assert.ok(ids.length >= 3000, `the grid is the full grid (${ids.length} cases)`);
const written = ids.filter((id) => golden.cases[id].result.ok);
const refused = ids.filter((id) => !golden.cases[id].result.ok);
const distinct = new Set(written.map((id) => JSON.stringify((golden.cases[id].result as Extract<WriteResult, { ok: true }>).columns)));
assert.ok(distinct.size >= 100, `the golden columns vary across cases (${distinct.size} distinct sets)`);
for (const k of COLUMN_KEYS) {
  const vals = new Set(written.map((id) => JSON.stringify((golden.cases[id].result as Extract<WriteResult, { ok: true }>).columns[k])));
  assert.ok(vals.size >= 2, `column ${k} varies across the grid (${vals.size} values)`);
}
const statuses = new Set(refused.map((id) => (golden.cases[id].result as Extract<WriteResult, { ok: false }>).status));
assert.deepEqual([...statuses].sort(), [400, 403], "the golden holds today's 400 and 403 refusals");
assert.ok(written.some((id) => id.endsWith("|tenant")) && written.some((id) => id.endsWith("|admin")), "both actors write");
// The comparator's sensor: the golden against itself → 0; one value altered in memory → red.
const anyWritten = written.find((id) => id.startsWith("v1-calm-fast|pace-slow|"))!;
const g = golden.cases[anyWritten].result as Extract<WriteResult, { ok: true }>;
assert.deepEqual(columnsDivergence(anyWritten, g, g), [], "the golden against itself: no divergence");
const altered = { ...g, columns: { ...g.columns, voiceProfile: { ...(g.columns.voiceProfile as object), pace: "normal" } } };
assert.equal(columnsDivergence(anyWritten, g, altered).length, 1, "one altered golden value → the differential detects it");
assert.equal(columnsDivergence(anyWritten, g, { ...g, columns: { ...g.columns, speed: 1.0000001 } }).length, 1, "a speed off by 1e-7 → detected");
assert.equal(columnsDivergence(anyWritten, g, { ok: false, status: 409, body: { error: "voice_v2_stored" } }).length, 1, "a refusal where today wrote → detected");
const aRefusal = refused[0];
const r = golden.cases[aRefusal].result;
assert.equal(columnsDivergence(aRefusal, r, { ok: true, columns: g.columns }).length, 1, "a write where today refused → detected");
assert.equal(columnsDivergence(aRefusal, r, { ...(r as object), body: { error: "other" } } as never).length, 1, "another refusal body → detected");
// Paths-only: the golden's old bodies carry « path: message » text; the compare reduces them (presence control).
const withText = refused.find((id) => JSON.stringify(golden.cases[id].result).includes('fields":["voice.') && JSON.stringify(golden.cases[id].result).includes(": "));
assert.ok(withText, "the golden holds refusals with message text");
assert.ok(!JSON.stringify(pathsOnly((golden.cases[withText!].result as { body: unknown }).body)).includes(": "), "pathsOnly drops the message text");
console.log(`presence controls: ${ids.length} cases, ${written.length} written / ${refused.length} refused, ${distinct.size} distinct column sets`);

// ── The gate (the new module) ───────────────────────────────────────────
// Loaded only when present (CJS test: no top-level await). Any failure → red.
async function gate(): Promise<void> {
  const mod = await loadReceptionV2();
  if (!mod) {
    console.log(RV2_SKIP_LINE);
    return;
  }

  const divergences: string[] = [];
  for (const id of ids) {
    const c = golden.cases[id];
    const s = golden.stored[c.stored];
    const actual = mod.planReceptionVoiceV2Write({ storedVoiceConfig: json(s.voiceConfig), storedColumns: json(s.columns), v1Patch: json(golden.patches[c.patch]), actor: c.actor });
    divergences.push(...columnsDivergence(id, c.result, actual, c.actor));
  }
  if (divergences.length) console.error(divergences.slice(0, 40).join("\n"));
  assert.equal(divergences.length, 0, `${divergences.length} divergence(s) from today's columns`);
  console.log(`ALL RECEPTION-VOICE-V2 DIFFERENTIAL TESTS PASSED (${ids.length} cases: ${written.length} byte-identical column sets, ${refused.length} identical refusals)`);
}

gate().catch((e) => {
  console.error(e);
  process.exit(1);
});
