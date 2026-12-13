// Guard: no OpenAI model id on the supplier's retiring list
// (lib/openai-retiring-models.ts, ONE table: id + shutdown date) is typed as a
// string literal (or JSX text) in the runtime code: lib/, app/, components/.
// A default must come from the catalogue resolver
// (lib/openai-latest-model.ts), never from a literal that outlives its model.
// Comments are not code: they may name ids. Exact matches only
// ("gpt-realtime-2.1" is not "gpt-realtime-2").
//
// Exceptions, each pinned to a file + id + exact count (a second occurrence
// fails): the table itself, and the DEFAULT MARKER "gpt-realtime-2"
// (tamara-voice LEGACY_DEFAULT_OPENAI_MODEL) where it must stay a literal:
// the agent_configs.model column default and the admin display entry
// REALTIME_PROVIDER_MODEL.openai (client-reachable: it cannot import the
// catalogue). The marker is resolved to the latest offered model before any
// call, never sent.
//
// No clock: every listed id is forbidden as a literal TODAY. The table's dates
// are for the weekly frozen-clock run, which can be made stricter with
// retiredOn(now) (lib/openai-retiring-models.ts): e.g. fail when an exception
// below still exists past its id's shutdown (the marker past 2027-06-01 means
// the column default must have moved).
// Run with:  npx tsx scripts/tests/openai-retiring-models-guard.test.ts
import assert from "node:assert/strict";

import ts from "typescript";

import { isRetiringOpenaiModel, RETIRING_OPENAI_MODELS, retiredOn, retiringOpenaiModelIds } from "../../lib/openai-retiring-models";
import { assertScanRead, scanSources } from "./helpers/source-scan";

type Hit = { id: string; line: number };

/** Every string literal / template part / JSX text exactly equal to a listed id. Comments are never visited. */
export function findRetiringLiterals(source: string, ids: readonly string[], fileName = "x.ts"): Hit[] {
  const set = new Set(ids);
  const kind = /\.(tsx|jsx)$/.test(fileName) ? ts.ScriptKind.TSX : /\.(js|mjs)$/.test(fileName) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const hits: Hit[] = [];
  const visit = (node: ts.Node): void => {
    let text: string | undefined;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) text = node.text;
    else if (ts.isJsxText(node)) text = node.text.trim();
    if (text !== undefined && set.has(text)) hits.push({ id: text, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

const IDS = retiringOpenaiModelIds();

// ── 0. The table ───────────────────────────────────────────────────────────
assert.equal(new Set(IDS).size, IDS.length, "unique ids");
for (const m of RETIRING_OPENAI_MODELS) {
  assert.match(m.shutdown, /^\d{4}-\d{2}-\d{2}$/, m.id);
  assert.ok(!Number.isNaN(Date.parse(`${m.shutdown}T00:00:00Z`)), m.id);
}
assert.ok(isRetiringOpenaiModel(IDS[0]) && !isRetiringOpenaiModel(`${IDS[0]}-mock`) && !isRetiringOpenaiModel(` ${IDS[0]}`));
// retiredOn: a fixed instant before every date → none; after every date → all.
assert.deepEqual(retiredOn(new Date("2026-01-01T00:00:00Z")), []);
assert.deepEqual(retiredOn(new Date("2030-01-01T00:00:00Z")).sort(), [...IDS].sort());
console.log("ok: the retiring table (unique ids, valid dates, retiredOn at fixed instants)");

// ── 1. SENSOR: the scan finds a planted literal, ignores comments / longer ids ──
{
  const planted = [
    "// a comment naming 'gpt-realtime' is fine",
    "/* whisper-1 in a block comment too */",
    "const ok = 'gpt-realtime-2.1';",
    "const bad = process.env.X ?? 'gpt-realtime';",
    "const t = `whisper-1`;",
    'const obj = { model: "gpt-4o-transcribe" };',
  ].join("\n");
  assert.deepEqual(findRetiringLiterals(planted, IDS), [
    { id: "gpt-realtime", line: 4 },
    { id: "whisper-1", line: 5 },
    { id: "gpt-4o-transcribe", line: 6 },
  ]);
  assert.deepEqual(findRetiringLiterals("const x = 'gpt-realtime-2.1'; // gpt-realtime", IDS), []);
  assert.deepEqual(findRetiringLiterals("const el = <span> gpt-realtime-2 </span>;", IDS, "x.tsx"), [{ id: "gpt-realtime-2", line: 1 }]);
  // A template's literal part counts too.
  assert.deepEqual(findRetiringLiterals("const s = `${a}gpt-4o-mini-transcribe`;", IDS), [{ id: "gpt-4o-mini-transcribe", line: 1 }]);
  console.log("ok: sensor — planted literals found, comments and longer ids ignored");
}

// ── 2. The repo ────────────────────────────────────────────────────────────
const MARKER = "gpt-realtime-2";
// `line` pins an exception to ONE line (any other line with the id fails).
const ALLOWED: ReadonlyArray<{ file: string; id: string; count: number; reason: string; line?: number }> = [
  ...IDS.map((id) => ({ file: "lib/openai-retiring-models.ts", id, count: 1, reason: "the table itself" })),
  { file: "lib/db/schema.ts", id: MARKER, count: 1, reason: "agent_configs.model column default = the default marker" },
  { file: "lib/realtime-provider.ts", id: MARKER, count: 1, reason: "REALTIME_PROVIDER_MODEL.openai, the marker for display (client-reachable)" },
  // DATED exceptions (2026-12-13), removed by E0b: these literals are served in
  // the NORMAL path (sales / outbound-test model; browser sessions naming no
  // model), so replacing them changes a served model and ships on its own.
  { file: "lib/voice/serve.ts", id: "gpt-realtime", count: 1, line: 13, reason: "2026-12-13, removed by E0b: outboundModel()'s default" },
  { file: "lib/realtime.ts", id: "gpt-realtime", count: 1, line: 66, reason: "2026-12-13, removed by E0b: browser fallback catalogue entry (keeps DEFAULT_REALTIME_VOICE as is)" },
  { file: "lib/realtime.ts", id: "gpt-realtime", count: 1, line: 82, reason: "2026-12-13, removed by E0b: DEFAULT_REALTIME_MODEL (/api/session, no model named)" },
];
const scan = scanSources(["lib", "app", "components"], { ext: /\.(ts|tsx|js|jsx|mjs)$/ });
assertScanRead(scan, "retiring-models guard", {
  minFiles: 300,
  minPerRoot: 20,
  sentinels: ["lib/openai-latest-model.ts", "lib/voice/serve.ts", "app/api/session/route.ts", "lib/openai-retiring-models.ts"],
});
const offenders: string[] = [];
const seen = new Map<string, number>();
for (const file of scan.files) {
  if (file.endsWith(".d.ts")) continue;
  for (const hit of findRetiringLiterals(scan.text.get(file)!, IDS, file)) {
    const rule = ALLOWED.find((a) => a.file === file && a.id === hit.id && (a.line === undefined || a.line === hit.line));
    if (rule) {
      const k = `${file}|${hit.id}${rule.line === undefined ? "" : `|${rule.line}`}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      continue;
    }
    offenders.push(`${file}:${hit.line} "${hit.id}"`);
  }
}
assert.deepEqual(offenders, [], `retiring OpenAI model ids typed in runtime code:\n${offenders.join("\n")}`);
for (const a of ALLOWED) {
  const n = seen.get(`${a.file}|${a.id}${a.line === undefined ? "" : `|${a.line}`}`) ?? 0;
  assert.ok(n <= a.count, `${a.file}: "${a.id}" appears ${n} times, ${a.count} allowed (${a.reason})`);
}
// Each dated exception still matches its line (a moved line fails here, not silently).
for (const a of ALLOWED.filter((x) => x.line !== undefined)) {
  assert.equal(seen.get(`${a.file}|${a.id}|${a.line}`), 1, `dated exception ${a.file}:${a.line} no longer matches (${a.reason})`);
}
// The table really is read by the scan (an exception that matches nothing would hide a broken walk).
assert.equal(seen.get(`lib/openai-retiring-models.ts|${IDS[0]}`), 1, "the scan sees the table's own literals");
console.log(`ok: ${scan.files.length} runtime files, no retiring OpenAI model id typed outside the pinned exceptions`);
