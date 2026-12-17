// Every caller of loadConnectorVoiceView under app/ and lib/ passes its own
// `opened` (the switch read, getStyleOpened): no caller relies on the view's
// fail-closed default ({}), which would show an owner nothing the rollout
// switch opened (the first-render defect: the vox agent page ignored the
// switch while the save honoured it). A static scan of the call sites
// (comments stripped): each call has a 4th argument (the deps) that sets
// `opened:`. Behavioural proofs of the two production paths are
// scripts/tests/vox-voice-view-opened.test.ts (the page) and the
// voice-style-opened DB suite (section 7).
//   1. presence: the scan finds the known callers (account-source.ts, the
//      save's connector-voice-deps.ts) — a scan finding nothing can't pass;
//   2. control: the checker flags a call without deps, a call whose deps
//      leave `opened` out, and passes one that sets it;
//   3. every real call site passes `opened`.
// No network, no database. Run with:  npx tsx scripts/tests/connector-voice-view-callers-opened.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network disabled in connector-voice-view-callers-opened: ${String(input)}`);
}) as typeof fetch;

const ROOT = path.resolve(__dirname, "..", "..");
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");
const SRC = /\.(ts|tsx|js|jsx|mjs)$/;

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (SRC.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

/** The top-level arguments of the call whose "(" is at `open`. */
function argsAt(src: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = open + 1; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    if (ch === ")" || ch === "}" || ch === "]") {
      if (depth === 0) {
        if (cur.trim()) args.push(cur.trim());
        return args;
      }
      depth--;
    }
    if (ch === "," && depth === 0) {
      args.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  throw new Error("unbalanced call");
}

/** Each call of loadConnectorVoiceView in `code` (the definition excluded): its line and whether its deps set `opened`. */
function callSites(code: string): Array<{ line: number; passesOpened: boolean }> {
  const out: Array<{ line: number; passesOpened: boolean }> = [];
  for (const m of code.matchAll(/(\bfunction\s+)?\bloadConnectorVoiceView\s*\(/g)) {
    if (m[1]) continue; // the definition
    const open = m.index! + m[0].length - 1;
    const args = argsAt(code, open);
    const deps = args[3];
    out.push({ line: code.slice(0, m.index).split("\n").length, passesOpened: deps !== undefined && /\bopened\s*:/.test(deps) });
  }
  return out;
}

// ── 2. The checker's control ─────────────────────────────────────────────
assert.deepEqual(callSites("loadConnectorVoiceView(u, c, v)").map((s) => s.passesOpened), [false], "no deps → flagged");
assert.deepEqual(callSites("loadConnectorVoiceView(u, c, v, { ...connectorVoiceViewDeps, account: () => null })").map((s) => s.passesOpened), [false], "deps without opened → flagged");
assert.deepEqual(callSites("loadConnectorVoiceView(u, c, v, { ...connectorVoiceViewDeps, opened: () => getStyleOpened() })").map((s) => s.passesOpened), [true], "opened passed → ok");
assert.deepEqual(callSites("export async function loadConnectorVoiceView(\n a: string,\n) {}"), [], "the definition is not a call");
console.log("ok: 2. the checker flags a call without opened and passes one with it");

// ── 1 + 3. The real call sites ───────────────────────────────────────────
const files = ["app", "lib"].filter((d) => existsSync(path.join(ROOT, d))).flatMap((d) => walk(path.join(ROOT, d), []));
const found: Array<{ file: string; line: number; passesOpened: boolean }> = [];
for (const f of files) {
  const code = stripComments(readFileSync(f, "utf8"));
  if (!code.includes("loadConnectorVoiceView")) continue;
  for (const s of callSites(code)) found.push({ file: rel(f), ...s });
}
const callers = new Set(found.map((s) => s.file));
for (const known of ["app/vox-site/[locale]/compte/account-source.ts", "lib/voice/connector-voice-deps.ts"]) {
  assert.ok(callers.has(known), `presence: the scan finds the call in ${known}`);
}
console.log(`ok: 1. presence: ${found.length} call site(s) in ${[...callers].sort().join(", ")}`);
const missing = found.filter((s) => !s.passesOpened).map((s) => `${s.file}:${s.line}`);
assert.deepEqual(missing, [], "every loadConnectorVoiceView call passes its own `opened` (the switch read)");
console.log("ok: 3. every caller passes `opened`; none relies on the view's fail-closed default");
