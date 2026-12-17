// Source scan for the event CLASS guard (W1): every event the web can log.
// Pure: text in, findings out. Used by scripts/tests/event-classes.test.ts.
//
// An "event object" is an object literal holding `source:` AND `event:` (the
// LogEvent shape passed to logEvent / fx.logEvent / deps.log, or inserted with
// insert(events).values(...)). Its `event:` value is read as:
//   - "literal"  : string literals only (a ternary of literals included): the names;
//   - "constant" : an UPPER_CASE identifier (resolved by the caller to a string const);
//   - "helper"   : a call to familyEvent(...) (lib/event-classes.ts): names enumerated in the table;
//   - "dynamic"  : anything else (a template literal, a variable, a member): the caller
//                  must know it as a reviewed pass-through, else the guard fails.

export type EventSite =
  | { line: number; kind: "literal"; names: string[]; expr: string }
  | { line: number; kind: "constant"; constants: string[]; names: string[]; expr: string }
  | { line: number; kind: "helper"; expr: string }
  | { line: number; kind: "dynamic"; expr: string };

export const stripComments = (t: string) =>
  t
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p: string) => p + " ".repeat(m.length - p.length));

/** Index of the `{` that opens the object containing `at`, or -1. */
export function enclosingOpen(text: string, at: number): number {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === "}") depth++;
    else if (ch === "{") {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}
export function matchingClose(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length;
}
/** The value expression after `event:` up to the next top-level `,` or `}`. */
export function valueExpr(text: string, from: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) return text.slice(from, i).trim();
      depth--;
    } else if (ch === "," && depth === 0) return text.slice(from, i).trim();
  }
  return text.slice(from).trim();
}

/** The direct (depth-0) keys of an object literal's text. */
export function topKeys(obj: string): Set<string> {
  const keys = new Set<string>();
  let depth = 0;
  let quote: string | null = null;
  let token = "";
  for (let i = 1; i < obj.length - 1; i++) {
    const ch = obj[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    if (depth !== 0) continue;
    if (/[\w$]/.test(ch)) token += ch;
    else {
      if (ch === ":" && token) keys.add(token);
      if (ch === "," || ch === "\n" || ch === ":") {
        if ((ch === "," || ch === "\n") && token && /^[A-Za-z_$][\w$]*$/.test(token)) keys.add(token); // shorthand
        token = "";
      } else if (!/\s/.test(ch)) token = "";
    }
  }
  if (token) keys.add(token);
  return keys;
}

export function eventSites(source: string): EventSite[] {
  const text = stripComments(source);
  const out: EventSite[] = [];
  for (const m of text.matchAll(/(?<![\w$.])event\s*:/g)) {
    const at = m.index ?? 0;
    const open = enclosingOpen(text, at);
    if (open < 0) continue;
    const obj = text.slice(open, matchingClose(text, open) + 1);
    const keys = topKeys(obj);
    if (!keys.has("event") || !(keys.has("source") || keys.has("message"))) continue;
    // Type declarations ({ source: LogSource; event: string; … }) are not values.
    if (/^\{\s*source\??\s*:\s*[A-Z][\w<>|"' ]*;/.test(obj) || /event\??\s*:\s*string\b/.test(obj)) continue;
    const expr = valueExpr(text, at + m[0].length);
    const line = text.slice(0, at).split("\n").length;
    // A ternary's CONDITION literals (`kind === "resend" ? …`) are not names: only the branches are.
    const branches = (expr.includes("?") ? expr.slice(expr.indexOf("?") + 1) : expr).replace(/[!=]==?\s*(?:"[^"\\]*"|'[^'\\]*')|(?:"[^"\\]*"|'[^'\\]*')\s*[!=]==?/g, "");
    const literals = [...branches.matchAll(/"([^"\\]*)"|'([^'\\]*)'/g)].map((x) => x[1] ?? x[2]);
    const withoutLits = expr.replace(/"[^"\\]*"|'[^'\\]*'/g, '""');
    if (/^familyEvent\(/.test(expr)) out.push({ line, kind: "helper", expr });
    else if (/`/.test(expr)) out.push({ line, kind: "dynamic", expr });
    else if (literals.length && !/[A-Za-z_$][\w$]*\s*\(/.test(withoutLits) && /^[\s"?:|&!=.\w()]*$/.test(withoutLits) && !/^\s*[a-z]\w*(?:\.\w+)*\s*$/.test(withoutLits))
      out.push({ line, kind: "literal", names: literals, expr });
    else if (/^[A-Z][A-Z0-9_]*$/.test(expr)) out.push({ line, kind: "constant", constants: [expr], names: [], expr });
    else out.push({ line, kind: "dynamic", expr });
  }
  // Shorthand `{ source, event, … }`: the name is a variable → dynamic.
  for (const m of text.matchAll(/(?<![\w$.:'"])event(?=\s*[,}])/g)) {
    const at = m.index ?? 0;
    const open = enclosingOpen(text, at);
    if (open < 0) continue;
    const obj = text.slice(open, matchingClose(text, open) + 1);
    const keys = topKeys(obj);
    if (!keys.has("event") || !(keys.has("source") || keys.has("message"))) continue;
    if (/event\??\s*:\s*string\b/.test(obj)) continue;
    out.push({ line: text.slice(0, at).split("\n").length, kind: "dynamic", expr: "event (shorthand)" });
  }
  return out.sort((a, b) => a.line - b.line);
}

/** `(export )?const NAME = "value"` string constants in a file. */
export function stringConstants(source: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of source.matchAll(/\b(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*(?::\s*string\s*)?=\s*"([^"\\]+)"/g)) out.set(m[1], m[2]);
  return out;
}
