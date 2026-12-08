// Source scan for the wire inventory (W1): which route handlers put an
// exception text or an upstream body in what they SEND (a JSON / Response
// body, a redirect URL). Pure: text in, findings out. Used by
// scripts/tests/wire-words.test.ts ("a 17th path fails the inventory check").
//
// Heuristic, deliberately wide: a variable is TAINTED when it is assigned
// from `<x>.message`, `String(<err>)`, `await <res>.text()`, or from another
// tainted variable; a response is LEAKING when its argument mentions
// `.message`, `String(e…)`, a tainted variable, or spreads a result object
// that carries errors[] (`...r` from a sync). Review the hits; false
// positives are listed with a reason in the test, never silenced here.

const RESPONSE_CALL = /\b(?:NextResponse\.json|Response\.json|NextResponse\.redirect|redirectTo|new Response)\s*\(/g;

/** The text of a call's arguments, from the opening "(" to its matching ")". */
function callArgs(text: string, openIndex: number): string {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return text.slice(openIndex + 1);
}

/** Comments out, so a comment naming e.message is not a hit. */
const stripComments = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/[^\n]*/g, (m, p) => p + " ".repeat(m.length - p.length));

export function taintedNames(text: string): Set<string> {
  const tainted = new Set<string>();
  const assign = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*([^;\n]+)/g;
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of text.matchAll(assign)) {
      const [, name, rhs] = m;
      if (tainted.has(name)) continue;
      const fromError = /\.message\b|String\((?:e|err|error|ex)\)|await\s+\w+\.text\(\)|\.errors\b/.test(rhs);
      const fromTainted = [...tainted].some((t) => new RegExp(`\\b${t.replace(/\$/g, "\\$")}\\b`).test(rhs));
      if (fromError || fromTainted) {
        tainted.add(name);
        changed = true;
      }
    }
  }
  return tainted;
}

export type ResponseFinding = { line: number; snippet: string };

/** Every response construction whose argument carries exception / upstream text. */
export function leakingResponses(source: string): ResponseFinding[] {
  const text = stripComments(source);
  const tainted = taintedNames(text);
  const out: ResponseFinding[] = [];
  for (const m of text.matchAll(RESPONSE_CALL)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const args = callArgs(text, open);
    const direct = /\.message\b|String\((?:e|err|error|ex)\)/.test(args);
    // A tainted name used as a value (an object KEY of the same name is not a use).
    const code = args.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
    const viaVar = [...tainted].some((t) => new RegExp(`(?<![.\\w$])${t.replace(/\$/g, "\\$")}\\b(?!\\s*:)`).test(code));
    if (direct || viaVar) {
      const line = text.slice(0, m.index).split("\n").length;
      out.push({ line, snippet: args.replace(/\s+/g, " ").slice(0, 160) });
    }
  }
  return out;
}

/** Route files a tenant cannot reach (admin, cron, internal-secret only). */
export function tenantReachable(file: string, source: string): boolean {
  if (/^app\/api\/(?:admin|cron|internal)\//.test(file)) return false;
  const tenantGate = /\b(?:auth\(\)|requireSession|resolveTargetUserId|requireAgentCaller|resolveScopeUserId|verifiedWriteGate)\b/.test(source);
  const onlyInternal = /\brequireInternalSecret\b/.test(source) && !tenantGate;
  const onlyAdmin = /\brequireAdmin\(/.test(source) && !tenantGate;
  return !onlyInternal && !onlyAdmin;
}
