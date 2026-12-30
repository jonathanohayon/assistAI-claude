// CLASS GUARD: every write to agent_configs in app/ + lib/ that touches a
// VOICE or PERSONA column goes through the helper pair that refreshes the
// stored contracts (voice_config, persona_config) from the merged columns:
//   voice   → inboundLegacyVoiceUpdates / inboundVoiceConfigUpdates (lib/voice/route-writes.ts)
//   persona → inboundPersonaAfterLegacy / inboundPersonaUpdates (lib/persona/store.ts)
//   both    → inboundContractRefresh (lib/agent-config-contracts.ts)
//
// The column list is DERIVED from the helpers' own inputs (the TypeScript
// type of each helper's `row` parameter, read with the compiler API), never
// typed by hand; each name is checked to be a real agent_configs column.
//
// Write sites found: drizzle `.update(agentConfigs)` (its `.set(...)`),
// `.insert(agentConfigs)` (its `.values(...)` and `.onConflictDoUpdate`'s
// `set`), and raw SQL `UPDATE agent_configs` / `INSERT INTO agent_configs`.
// Rules:
//   - UPDATE / ON CONFLICT DO UPDATE touching a voice (persona) column, or
//     with a payload this scan can't read (a spread, a variable): the payload
//     must carry a voice (persona) helper's result: a helper call in it, or a
//     variable assigned / Object.assign-ed from one (aliases followed);
//   - INSERT: a new row with NULL voice_config / persona_config is consistent
//     by construction (readers derive the contracts from the columns:
//     currentInboundVoice / currentInboundPersona); writing either contract
//     by hand needs the helper, as above;
//   - raw SQL touching a contract column: always a violation;
//   - the ALLOWED sites below are reviewed exceptions, keyed by file AND the
//     exact payload text (an edit to the payload makes it red again), each
//     with its reason; an entry matching no site is itself a failure.
// Mutants: a new raw write (drizzle, raw SQL, insert, on-conflict) → red; the
// real internal-set-persona / apply-default-prompt with the helper removed → red.
// Run with:  npx tsx scripts/tests/agent-config-contract-writes.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";

import { assertScanRead, REPO_ROOT, scanSources } from "./helpers/source-scan";

// ── 1. The contract columns, derived from the helpers' inputs ───────────────
function rowParamProps(file: string, fn: string): string[] {
  const configPath = join(REPO_ROOT, "tsconfig.json");
  const cfg = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, REPO_ROOT);
  const program = ts.createProgram([join(REPO_ROOT, file)], { ...parsed.options, noEmit: true });
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(join(REPO_ROOT, file));
  assert.ok(sf, `${file}: source file loaded`);
  const mod = checker.getSymbolAtLocation(sf!);
  assert.ok(mod, `${file}: module symbol`);
  const sym = checker.getExportsOfModule(mod!).find((s) => s.name === fn);
  assert.ok(sym, `${file}: exports ${fn}`);
  const sig = checker.getTypeOfSymbolAtLocation(sym!, sf!).getCallSignatures()[0];
  assert.ok(sig, `${fn}: callable`);
  const row = sig.parameters[0];
  const rowType = checker.getTypeOfSymbolAtLocation(row, sf!);
  return checker.getPropertiesOfType(rowType).map((p) => p.name).sort();
}

const VOICE_COLS = rowParamProps("lib/voice/route-writes.ts", "inboundLegacyVoiceUpdates");
const PERSONA_COLS = rowParamProps("lib/persona/store.ts", "inboundPersonaAfterLegacy");

async function columns(): Promise<Map<string, string>> {
  const { getTableColumns } = await import("drizzle-orm");
  const { agentConfigs } = await import("../../lib/db/schema");
  return new Map(Object.entries(getTableColumns(agentConfigs)).map(([k, c]) => [k, (c as { name: string }).name]));
}

const VOICE_HELPERS = ["inboundLegacyVoiceUpdates", "inboundVoiceConfigUpdates", "inboundContractRefresh"];
const PERSONA_HELPERS = ["inboundPersonaAfterLegacy", "inboundPersonaUpdates", "inboundContractRefresh"];

// ── 2. The scanner ──────────────────────────────────────────────────────────
type Site = { file: string; line: number; kind: "update" | "insert" | "conflict" | "raw-update" | "raw-insert"; payload: string };
type Verdict = { site: Site; ok: boolean; why: string };

/** Index just past the bracket closing the one at `open` (quotes and template literals skipped). */
function closeOf(s: string, open: number): number {
  const pairs: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
  const stack: string[] = [];
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === "\\") i++;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) return i + 1;
    }
  }
  return s.length;
}

/** The `.name(args)` calls chained after `from`. */
function chain(s: string, from: number): Array<{ name: string; args: string }> {
  const out: Array<{ name: string; args: string }> = [];
  let i = from;
  for (;;) {
    const m = /^\s*\.\s*(\w+)\s*\(/.exec(s.slice(i));
    if (!m) return out;
    const open = i + m[0].length - 1;
    const end = closeOf(s, open);
    out.push({ name: m[1], args: s.slice(open + 1, end - 1) });
    i = end;
  }
}

/** Top-level entries of an object literal, or null when `p` is not one. */
function literalEntries(p: string): string[] | null {
  const t = p.trim().replace(/\s+as\s+[\w.<>[\]]+\s*$/, "").trim();
  if (!t.startsWith("{") || closeOf(t, 0) !== t.length) return null;
  const body = t.slice(1, -1);
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < body.length && body[i] !== c; i++) if (body[i] === "\\") i++;
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      out.push(body.slice(start, i));
      start = i + 1;
    }
  }
  out.push(body.slice(start));
  return out.map((e) => e.trim()).filter(Boolean);
}

/** Literal keys + whether anything is opaque (spread, computed key, not a literal). */
function payloadKeys(p: string): { keys: string[]; opaque: boolean } {
  const entries = literalEntries(p);
  if (!entries) return { keys: [], opaque: true };
  const keys: string[] = [];
  let opaque = false;
  for (const e of entries) {
    if (e.startsWith("...")) opaque = true;
    else {
      const m = /^["']?([A-Za-z_$][\w$]*)["']?\s*(:|$)/.exec(e);
      if (m) keys.push(m[1]);
      else opaque = true;
    }
  }
  return { keys, opaque };
}

const KEYWORDS = new Set(["await", "new", "Date", "as", "never", "null", "true", "false", "undefined", "sql", "jsonb"]);
const esc = (s: string) => s.replace(/[$]/g, "\\$");

/** Does `text` carry one of `helpers`' results (directly, or through variables assigned from one)? */
function carries(text: string, src: string, helpers: string[], depth = 0, seen = new Set<string>()): boolean {
  const call = new RegExp(`\\b(${helpers.join("|")})\\s*\\(`);
  if (call.test(text)) return true;
  if (depth > 3) return false;
  const idents = [...new Set(text.match(/[A-Za-z_$][\w$]*/g) ?? [])].filter((x) => !KEYWORDS.has(x) && !seen.has(x));
  for (const x of idents) {
    seen.add(x);
    const X = esc(x);
    const rhs: string[] = [];
    for (const re of [
      new RegExp(`Object\\.assign\\(\\s*${X}\\s*,\\s*([^\\n]*)`, "g"),
      new RegExp(`(?:^|[^\\w$.])${X}\\s*=(?!=)\\s*([^\\n]*)`, "g"),
      new RegExp(`(?:^|[^\\w$.])${X}\\.[\\w$]+\\s*=(?!=)\\s*([^\\n]*)`, "g"),
    ]) {
      for (const m of src.matchAll(re)) rhs.push(m[1]);
    }
    for (const r of rhs) {
      if (new RegExp(`^\\s*(?:await\\s+)?(${helpers.join("|")})\\s*\\(`).test(r)) return true;
      // A pure alias (`y`, `y.updates`): followed.
      const alias = /^\s*([A-Za-z_$][\w$]*)(?:\.[\w$]+)*\s*[;),]/.exec(r);
      if (alias && carries(alias[1], src, helpers, depth + 1, seen)) return true;
    }
  }
  return false;
}

/** Comment lines blanked (line numbers kept). */
const stripComments = (src: string) => src.split("\n").map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? "" : l)).join("\n");
const lineOf = (s: string, i: number) => s.slice(0, i).split("\n").length;

function sites(file: string, raw: string): Site[] {
  const src = stripComments(raw);
  const out: Site[] = [];
  for (const m of src.matchAll(/\.\s*(update|insert)\s*\(\s*(?:schema\.)?agentConfigs\s*\)/g)) {
    const calls = chain(src, m.index! + m[0].length);
    const line = lineOf(src, m.index!);
    if (m[1] === "update") {
      const set = calls.find((c) => c.name === "set");
      out.push({ file, line, kind: "update", payload: set ? set.args : "<no .set()>" });
    } else {
      const values = calls.find((c) => c.name === "values");
      out.push({ file, line, kind: "insert", payload: values ? values.args : "<no .values()>" });
      for (const c of calls.filter((c) => c.name === "onConflictDoUpdate")) {
        const at = /\bset\s*:\s*/.exec(c.args);
        const payload = at ? c.args.slice(at.index + at[0].length, closeOf(c.args, at.index + at[0].length)) : c.args;
        out.push({ file, line, kind: "conflict", payload });
      }
    }
  }
  for (const m of src.matchAll(/\b(UPDATE|INSERT\s+INTO)\s+agent_configs\b/gi)) {
    const rest = src.slice(m.index!);
    const end = rest.indexOf("`");
    out.push({ file, line: lineOf(src, m.index!), kind: /^UPDATE/i.test(m[1]) ? "raw-update" : "raw-insert", payload: rest.slice(0, end < 0 ? undefined : end) });
  }
  return out;
}

function judge(site: Site, src: string, cols: Map<string, string>): Verdict {
  const voice = new Set(VOICE_COLS);
  const persona = new Set(PERSONA_COLS);
  if (site.kind === "raw-update" || site.kind === "raw-insert") {
    const snake = new Map([...cols].map(([k, v]) => [v, k]));
    const names =
      site.kind === "raw-update"
        ? [...(/\bSET\b([\s\S]*?)(\bWHERE\b|\bFROM\b|\bRETURNING\b|$)/i.exec(site.payload)?.[1] ?? "").matchAll(/(\w+)\s*=/g)].map((x) => x[1])
        : (/\(([^)]*)\)/.exec(site.payload)?.[1] ?? "").split(",").map((x) => x.trim());
    const touched = names.map((n) => snake.get(n) ?? n).filter((k) => voice.has(k) || persona.has(k));
    return { site, ok: touched.length === 0, why: touched.length ? `raw SQL writes ${touched.join(", ")} (no helper possible)` : "raw SQL, no contract column" };
  }
  const { keys, opaque } = payloadKeys(site.payload);
  if (site.kind === "insert") {
    const byHand = keys.filter((k) => k === "voiceConfig" || k === "personaConfig");
    const bad = byHand.filter((k) => !carries(site.payload, src, k === "voiceConfig" ? VOICE_HELPERS : PERSONA_HELPERS));
    if (opaque) return { site, ok: false, why: "insert payload not readable (spread / variable): may write a contract by hand" };
    return { site, ok: bad.length === 0, why: bad.length ? `insert writes ${bad.join(", ")} by hand` : "insert: contracts left NULL (derived from the columns)" };
  }
  const needVoice = opaque || keys.some((k) => voice.has(k));
  const needPersona = opaque || keys.some((k) => persona.has(k));
  if (!needVoice && !needPersona) return { site, ok: true, why: "no contract column" };
  const missing = [
    ...(needVoice && !carries(site.payload, src, VOICE_HELPERS) ? ["voice helper"] : []),
    ...(needPersona && !carries(site.payload, src, PERSONA_HELPERS) ? ["persona helper"] : []),
  ];
  return { site, ok: missing.length === 0, why: missing.length ? `${opaque ? "unreadable payload" : `writes ${keys.filter((k) => voice.has(k) || persona.has(k)).join(", ")}`} without the ${missing.join(" + ")}` : "through the helper pair" };
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

// Reviewed exceptions: file + exact payload (whitespace-normalised) + reason.
const ALLOWED: Array<{ file: string; payload: string; reason: string }> = [
  {
    file: "lib/persona-reset.ts",
    payload: "{ ...neutral, personaConfig, updatedAt: new Date() }",
    reason: "reset: `neutral` = persona columns only (no voice column); personaConfig = inboundPersonaAfterLegacy(row, neutral)",
  },
  {
    file: "lib/persona-reset.ts",
    payload:
      "{ instructions: previous.instructions, greetingInstructions: previous.greetingInstructions, agentName: previous.agentName, personaConfig: previous.personaConfig, updatedAt: new Date(), }",
    reason: "undo: restores a snapshot whose columns and personaConfig were saved together by the reset",
  },
  {
    file: "lib/owner-recap-email-store.ts",
    payload: "{ ...write.updates, ...confirmations, updatedAt: new Date() }",
    reason: "write.updates = ownerRecapEmail only; confirmations = contactConfirmations only",
  },
  {
    file: "app/api/dashboard/forwarding-test/route.ts",
    payload: "CANCEL_TEST_PATCH",
    reason: "CANCEL_TEST_PATCH = { forwardingTestStartedAt: null } (lib/forwarding-test.ts)",
  },
  {
    file: "lib/tools/write.ts",
    payload:
      "{ toolsConfig: jsonb(ensured.tools), transferNumber: plan.columns.transferNumber, transferNumberParked: plan.columns.transferNumberParked, ...contactConfirmationsWrite(row, plan.columns), updatedAt: new Date(), } as never",
    reason: "tools columns; contactConfirmationsWrite returns { contactConfirmations } or {} only (lib/contact-confirmation-store.ts)",
  },
  {
    file: "lib/auth/signup-setup.ts",
    payload: "{ userId: row.id, ...(await agentConfigSeed(site, TRIAL_PLAN_KEY, locale, tx)) }",
    reason: "insert: agentConfigSeed writes no voiceConfig / personaConfig (checked below): contracts NULL = derived",
  },
  {
    file: "lib/auth/provision-tenant.ts",
    payload: "{ userId: created.id, ...(await agentConfigSeed(input.site, plan, locale)) }",
    reason: "insert: same seed as sign-up",
  },
];

function violations(files: Map<string, string>, cols: Map<string, string>): Verdict[] {
  const out: Verdict[] = [];
  for (const [file, src] of files) {
    for (const s of sites(file, src)) {
      const v = judge(s, stripComments(src), cols);
      if (v.ok) continue;
      if (ALLOWED.some((a) => a.file === file && norm(a.payload) === norm(s.payload))) continue;
      out.push(v);
    }
  }
  return out;
}

async function main() {
  const cols = await columns();

  // The derived lists: real columns, and anchored (a wrong derivation is red).
  for (const c of [...VOICE_COLS, ...PERSONA_COLS]) assert.ok(cols.has(c), `${c}: an agent_configs column`);
  for (const c of ["voice", "speed", "model", "realtimeProvider", "voiceProfile", "noiseReductionLevel", "voiceConfig"]) assert.ok(VOICE_COLS.includes(c), `voice input includes ${c} (${VOICE_COLS})`);
  for (const c of ["greetingInstructions", "primaryLanguage", "agentName", "personaConfig"]) assert.ok(PERSONA_COLS.includes(c), `persona input includes ${c} (${PERSONA_COLS})`);
  console.log(`voice columns: ${VOICE_COLS.join(", ")}\npersona columns: ${PERSONA_COLS.join(", ")}`);

  // The helper names are real exports.
  const helperModules = {
    inboundLegacyVoiceUpdates: await import("../../lib/voice/route-writes"),
    inboundVoiceConfigUpdates: await import("../../lib/voice/route-writes"),
    inboundPersonaAfterLegacy: await import("../../lib/persona/store"),
    inboundPersonaUpdates: await import("../../lib/persona/store"),
    inboundContractRefresh: await import("../../lib/agent-config-contracts"),
  } as Record<string, Record<string, unknown>>;
  for (const h of new Set([...VOICE_HELPERS, ...PERSONA_HELPERS])) assert.equal(typeof helperModules[h]?.[h], "function", `${h} exported`);

  // The scan read the real tree.
  const scan = scanSources(["app", "lib"], { ext: /\.(ts|tsx)$/ });
  assertScanRead(scan, "agent-config writes", {
    minFiles: 300,
    sentinels: ["app/api/dashboard/config/route.ts", "app/api/admin/internal-set-persona/route.ts", "lib/company-sheet-reset.ts"],
  });
  const files = new Map([...scan.text].filter(([f]) => !/\.test\.tsx?$/.test(f)));

  // Every write site found (a scan that found none would prove nothing).
  const all = [...files].flatMap(([f, s]) => sites(f, s));
  for (const must of [
    "app/api/dashboard/config/route.ts",
    "app/api/admin/configs/[userId]/route.ts",
    "app/api/admin/internal-set-persona/route.ts",
    "app/api/admin/internal-apply-default-prompt/route.ts",
    "app/api/onboarding/provision/route.ts",
    "app/api/onboarding/profile/route.ts",
    "lib/company-sheet-reset.ts",
  ]) {
    assert.ok(all.some((s) => s.file === must), `a write site found in ${must}`);
  }
  assert.ok(all.some((s) => s.kind === "raw-update"), "raw SQL sites are scanned");
  assert.ok(all.some((s) => s.kind === "insert"), "insert sites are scanned");

  // The six voice / persona writers pass through the helper pair (not by exception).
  for (const f of ["app/api/dashboard/config/route.ts", "app/api/admin/configs/[userId]/route.ts", "app/api/admin/internal-set-persona/route.ts", "app/api/admin/internal-apply-default-prompt/route.ts", "app/api/onboarding/provision/route.ts", "app/api/onboarding/profile/route.ts"]) {
    const src = files.get(f)!;
    const v = sites(f, src).map((s) => judge(s, stripComments(src), cols)).filter((x) => x.why === "through the helper pair");
    assert.ok(v.length >= 1, `${f}: a write through the helper pair`);
  }

  // THE GUARD.
  const bad = violations(files, cols);
  assert.deepEqual(bad.map((v) => `${v.site.file}:${v.site.line} ${v.why}`), [], "every voice / persona write goes through the helper pair");

  // No stale exception.
  for (const a of ALLOWED) {
    assert.ok(all.some((s) => s.file === a.file && norm(s.payload) === norm(a.payload)), `ALLOWED entry still matches a site: ${a.file} ${a.payload}`);
  }
  // The sign-up seed really writes no contract (the inserts' exception).
  const seedSrc = files.get("lib/auth/provision-tenant.ts")!;
  const seedFn = seedSrc.slice(seedSrc.indexOf("export async function agentConfigSeed"));
  const seedBody = seedFn.slice(0, closeOf(seedFn, seedFn.indexOf("{")));
  assert.doesNotMatch(seedBody, /voiceConfig|personaConfig/, "agentConfigSeed writes no stored contract");

  // ── Mutants: each must be red ──
  const red = (label: string, file: string, src: string) => {
    const v = violations(new Map([[file, src]]), cols);
    assert.ok(v.length > 0, `mutant ${label}: caught`);
  };
  const green = (label: string, file: string, src: string) => assert.deepEqual(violations(new Map([[file, src]]), cols), [], `control ${label}`);
  red("drizzle update", "lib/mutant.ts", "await db.update(agentConfigs).set({ voice: 'ash', updatedAt: new Date() }).where(eq(agentConfigs.userId, id));");
  red("drizzle update (persona)", "lib/mutant.ts", "await tx\n  .update(agentConfigs)\n  .set({ primaryLanguage: 'he' })\n  .where(w);");
  red("opaque update", "lib/mutant.ts", "const patch = { speed: 2 };\nawait db.update(agentConfigs).set(patch).where(w);");
  red("raw SQL update", "lib/mutant.ts", "await db.execute(sql`UPDATE agent_configs SET primary_language = 'fr' WHERE user_id = ${id}`);");
  red("raw SQL update (voice)", "lib/mutant.ts", "await db.execute(sql`update agent_configs set noise_reduction_level = 3, updated_at = now() where id = ${id}`);");
  red("insert with a hand-built contract", "lib/mutant.ts", "await db.insert(agentConfigs).values({ userId, personaConfig: { version: 1 } });");
  red("on conflict update", "lib/mutant.ts", "await db.insert(agentConfigs).values({ userId }).onConflictDoUpdate({ target: agentConfigs.userId, set: { greetingInstructions: 'x' } });");
  green("helper pair", "lib/mutant.ts", "await db.update(agentConfigs).set({ voice: 'ash', ...inboundContractRefresh(cur, { voice: 'ash' }) }).where(w);");
  green("unrelated column", "lib/mutant.ts", "await db.update(agentConfigs).set({ ownerWhatsapp: '+1', updatedAt: new Date() }).where(w);");
  green("raw SQL unrelated", "lib/mutant.ts", "await db.execute(sql`UPDATE agent_configs SET business = '{}' WHERE id = ${id}`);");
  // The real routes with the helper removed.
  const persona = "app/api/admin/internal-set-persona/route.ts";
  const pSrc = files.get(persona)!;
  assert.match(pSrc, /\.\.\.contracts \}/);
  red("internal-set-persona without the refresh", persona, pSrc.replace("...contracts }", "}"));
  const dflt = "app/api/admin/internal-apply-default-prompt/route.ts";
  const dSrc = files.get(dflt)!;
  assert.match(dSrc, /\.\.\.inboundContractRefresh\(/);
  red("apply-default-prompt without the refresh", dflt, dSrc.replace(/\.\.\.inboundContractRefresh\([^\n]*\n/, ""));
  const prof = "app/api/onboarding/profile/route.ts";
  const prSrc = readFileSync(join(REPO_ROOT, prof), "utf8");
  red("profile without the refresh", prof, prSrc.replace(/\.\.\.\(cur \? inboundContractRefresh[^\n]*\n/, ""));

  console.log(`agent-config contract writes: ${all.length} write sites, ${ALLOWED.length} reviewed exceptions, OK`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
