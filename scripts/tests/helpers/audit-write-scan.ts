// Static scan of every AUDIT event write (lib/events/audit-events.ts, VP
// 17/12): an audit row carries proof only, never personal data. Pure: text
// in, findings out. Used by scripts/tests/audit-events.test.ts.
//
// An event object = an object literal holding `event:` and `source:` or
// `message:` (the same shape scripts/tests/helpers/event-name-scan.ts
// reads). For each one whose name (a literal, a ternary of literals, or an
// UPPER_CASE string constant) is an audit name, the problems are:
//   - "mixed": a name of the same write is NOT an audit name;
//   - "key:<k>": a top-level key other than source / event / message / level / userId / metadata;
//   - "message": the message is not the code (a literal equal to the one
//     name, or the very same expression as `event:`);
//   - "metadata-shape": metadata is not an inline object literal, or holds a spread;
//   - "metadata-key:<k>": a metadata key outside the spec (of EVERY name of the write);
//   - "personal:<match>": the message or metadata text reads a personal
//     source (an e-mail / phone helper or field, a name, a raw provider
//     payload, an error text, a card, an address, a description).

import { enclosingOpen, matchingClose, stripComments, topKeys, valueExpr } from "./event-name-scan";

/**
 * The entries of an object literal's text, split at depth-0 commas (strings,
 * templates and brackets respected): each entry's key ("..." for a spread,
 * "?" for anything that is not `key: value` / shorthand).
 */
export function entryKeys(obj: string): string[] {
  const inner = obj.trim().slice(1, -1);
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === "\\") cur += inner[++i] ?? "";
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      if (p.startsWith("...")) return "...";
      const kv = p.match(/^([A-Za-z_$][\w$]*)\s*:/) ?? p.match(/^"([^"]+)"\s*:/);
      if (kv) return kv[1];
      return /^[A-Za-z_$][\w$]*$/.test(p) ? p : "?";
    });
}

export type AuditWrite = { line: number; names: string[]; problems: string[] };

const ALLOWED_TOP = new Set(["source", "event", "message", "level", "userId", "metadata"]);

/** Reads of personal data in a message / metadata expression. */
export const PERSONAL_READ_RE =
  /\b(?:emailFields|phoneFields|callerFields|maskPii|piiHash)\b|\bemail\b|\.email\b|phone|e164|msisdn|displayName|\.name\b|\bname\b|\braw\b|\berrors?\b|\.message\b|last4|\bcard|\biban\b|address|description|\bnotes?\b/i;

/** The value expression of a TOP-level key of an object literal's text, or null (absent / shorthand → "shorthand"). */
function topValue(obj: string, key: string): string | null {
  for (const m of obj.matchAll(new RegExp(`(?<![\\w$.])${key}(\\s*:|(?=\\s*[,}]))`, "g"))) {
    const at = m.index ?? 0;
    if (enclosingOpen(obj, at) !== 0) continue;
    if (!m[1]) return "shorthand";
    return valueExpr(obj, at + m[0].length);
  }
  return null;
}

const literalsOf = (expr: string) => [...expr.matchAll(/"([^"\\]*)"|'([^'\\]*)'/g)].map((x) => x[1] ?? x[2]);

export function auditWrites(
  source: string,
  constants: ReadonlyMap<string, string>,
  spec: (name: string) => readonly string[] | undefined,
): AuditWrite[] {
  const text = stripComments(source);
  const out: AuditWrite[] = [];
  for (const m of text.matchAll(/(?<![\w$.])event\s*:/g)) {
    const at = m.index ?? 0;
    const open = enclosingOpen(text, at);
    if (open < 0) continue;
    const obj = text.slice(open, matchingClose(text, open) + 1);
    const keys = topKeys(obj);
    if (!keys.has("event") || !(keys.has("source") || keys.has("message"))) continue;
    if (/event\??\s*:\s*string\b/.test(obj)) continue;
    const eventExpr = valueExpr(text, at + m[0].length);
    // The names: the ternary's branches (a condition literal is not a name), or a constant.
    const branches = eventExpr.includes("?") ? eventExpr.slice(eventExpr.indexOf("?") + 1) : eventExpr;
    const names = /^[A-Z][A-Z0-9_]*$/.test(eventExpr) ? (constants.has(eventExpr) ? [constants.get(eventExpr)!] : []) : literalsOf(branches);
    if (!names.some((n) => spec(n))) continue;
    const problems: string[] = [];
    if (!names.every((n) => spec(n))) problems.push("mixed");
    for (const k of entryKeys(obj)) if (!ALLOWED_TOP.has(k)) problems.push(`key:${k}`);
    const message = topValue(obj, "message");
    const messageIsCode = message !== null && (message === eventExpr || (names.length === 1 && literalsOf(message).length === 1 && message === JSON.stringify(names[0])));
    if (!messageIsCode) problems.push("message");
    const metadata = topValue(obj, "metadata");
    if (metadata !== null) {
      if (!/^\{[\s\S]*\}$/.test(metadata) || metadata.includes("...")) problems.push("metadata-shape");
      else {
        const allowed = names.map((n) => new Set(spec(n) ?? []));
        for (const k of entryKeys(metadata)) if (!allowed.every((s) => s.has(k))) problems.push(`metadata-key:${k}`);
      }
    }
    for (const part of [message ?? "", metadata ?? ""]) {
      const p = part.replace(/"[^"\\]*"|'[^'\\]*'/g, '""').match(PERSONAL_READ_RE);
      if (p) problems.push(`personal:${p[0]}`);
    }
    out.push({ line: text.slice(0, at).split("\n").length, names, problems });
  }
  return out;
}
