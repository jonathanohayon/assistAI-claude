// Generator of the reception-voice-v2 merge-gate goldens. Run on the code the
// goldens must pin (they were generated on web main 4832d44c, BEFORE the
// reception v2 write path existed):
//
//   env -u DATABASE_URL -u RECEPTION_STORED_VOICE npx tsx scripts/gen-reception-voice-v2-golden.ts
//
// No DB, no env, no network; deterministic (run it twice: byte-identical
// files). Mock data only. It writes, under scripts/tests/fixtures/reception-voice-v2/:
//   - columns-golden.json: the grid's inputs (stored rows, patches) and, per
//     case `<stored>|<patch>|<actor>`, TODAY's write: the legacy columns +
//     the voice_config written, or today's refusal (status + body);
//   - resolved-golden.json: per written case, the reception call's resolved
//     voice (RECEPTION_STORED_VOICE unset) on the row today's write leaves.
// Each distinct value is stored once (a table); cases name it by index
// (readColumnsGolden / readResolvedGolden expand them).
//
// `--resolved-only` (an INTENDED change of the served payload, e.g. voice v2
// serving the pace stop): keeps columns-golden.json as committed (today's
// write is not re-run) and re-resolves resolved-golden.json from ITS rows
// with the current resolver.
// The functions it calls are in scripts/tests/lib/reception-voice-v2-golden.ts.

import { mkdirSync, writeFileSync } from "node:fs";

import {
  ACTORS,
  caseId,
  COLUMNS_GOLDEN,
  FIXTURE_DIR,
  interner,
  muteFallbackEvents,
  patchGrid,
  readColumnsGolden,
  resolveReceptionCall,
  RESOLVED_GOLDEN,
  storedGrid,
  todayWrite,
  type EncodedColumnsGolden,
  type EncodedResolvedGolden,
} from "./tests/lib/reception-voice-v2-golden";

delete process.env.RECEPTION_STORED_VOICE;
muteFallbackEvents();

if (process.argv.includes("--resolved-only")) {
  const committed = readColumnsGolden();
  const values = interner();
  const resolved: EncodedResolvedGolden["cases"] = {};
  for (const [id, c] of Object.entries(committed.cases)) {
    if (!c.result.ok) continue;
    const primaryLanguage = committed.stored[c.stored].primaryLanguage;
    resolved[id] = values.index(resolveReceptionCall({ columns: c.result.columns, voiceConfig: c.result.voiceConfig, primaryLanguage }));
  }
  const meta = { ...committed._meta, cases: Object.keys(resolved).length, resolvedRegenerated: "--resolved-only: re-resolved from columns-golden.json with the current resolver (voice v2: the pace stop served)" };
  for (const k of ["storedRows", "patches", "written", "refused"]) delete (meta as Record<string, unknown>)[k];
  writeFileSync(RESOLVED_GOLDEN, renderGolden({ _meta: meta, values: values.table, cases: resolved }));
  console.log(`reception-voice-v2 resolved golden: ${Object.keys(resolved).length} resolved (${values.table.length} distinct), columns golden kept`);
  process.exit(0);
}

const stored = storedGrid();
const patches = patchGrid();
const columnSets = interner();
const voiceConfigs = interner();
const values = interner();
const cases: EncodedColumnsGolden["cases"] = {};
const resolved: EncodedResolvedGolden["cases"] = {};
let refused = 0;
for (const [sid, s] of Object.entries(stored)) {
  for (const [pid, p] of Object.entries(patches)) {
    for (const actor of ACTORS) {
      const id = caseId(sid, pid, actor);
      const result = todayWrite(s, p, actor);
      if (!result.ok) {
        refused++;
        cases[id] = { stored: sid, patch: pid, actor, result };
        continue;
      }
      cases[id] = { stored: sid, patch: pid, actor, result: { ok: true, columns: columnSets.index(result.columns), voiceConfig: voiceConfigs.index(result.voiceConfig) } };
      resolved[id] = values.index(resolveReceptionCall({ columns: result.columns, voiceConfig: result.voiceConfig, primaryLanguage: s.primaryLanguage }));
    }
  }
}

const meta = {
  generatedOn: "web main 4832d44c, before the reception v2 write path",
  generator: "scripts/gen-reception-voice-v2-golden.ts",
  writePath: "lib/voice/route-writes.ts inboundVoiceConfigUpdates({ voiceConfig: patch }, row, actor === 'admin', voicesFor)",
  resolver: "scripts/tests/lib/reception-voice-v2-golden.ts resolveReceptionCall (RECEPTION_STORED_VOICE unset)",
  caseId: "<stored id>|<patch id>|<actor>",
};
const n = Object.keys(cases).length;
const columnsGolden: EncodedColumnsGolden = {
  _meta: { ...meta, storedRows: Object.keys(stored).length, patches: Object.keys(patches).length, cases: n, written: n - refused, refused },
  stored,
  patches,
  columnSets: columnSets.table,
  voiceConfigs: voiceConfigs.table,
  cases,
};
const resolvedGolden: EncodedResolvedGolden = { _meta: { ...meta, cases: Object.keys(resolved).length }, values: values.table, cases: resolved };

/** One entry per line (a table row, a case): reviewable diffs, stable bytes. */
function renderGolden(o: Record<string, unknown>): string {
  const lines = Object.entries(o).map(([k, v]) => {
    if (k === "_meta" || !v || typeof v !== "object") return `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`;
    if (Array.isArray(v)) return `  ${JSON.stringify(k)}: [\n${v.map((x) => `    ${JSON.stringify(x)}`).join(",\n")}\n  ]`;
    const inner = Object.entries(v as Record<string, unknown>).map(([ik, iv]) => `    ${JSON.stringify(ik)}: ${JSON.stringify(iv)}`);
    return `  ${JSON.stringify(k)}: {\n${inner.join(",\n")}\n  }`;
  });
  return `{\n${lines.join(",\n")}\n}\n`;
}

mkdirSync(FIXTURE_DIR, { recursive: true });
writeFileSync(COLUMNS_GOLDEN, renderGolden(columnsGolden as unknown as Record<string, unknown>));
writeFileSync(RESOLVED_GOLDEN, renderGolden(resolvedGolden as unknown as Record<string, unknown>));
console.log(
  `reception-voice-v2 goldens: ${n} cases (${n - refused} written, ${refused} refused), ${columnSets.table.length} distinct column sets, ${Object.keys(resolved).length} resolved (${values.table.length} distinct)`,
);
