// Source scan for the caller-event guard (scripts/tests/caller-events-user-id.test.ts).
// Pure: text in, findings out.
//
// A logEvent({ … }) call whose message or metadata references a CALLER field
// (a name, a phone number, an e-mail address, or the hash / last-4 helpers'
// outputs of one) must pass a top-level `userId`: an events row with
// user_id NULL is reached by neither scrub (#706 at the account's deletion,
// #708 orphan scrub: created after its cutoff), so the caller's data would
// stay forever.

/** Raw caller values: a bare identifier (variable or object key / shorthand). */
export const RAW_CALLER_IDENT =
  /(?<![.\w$])(name|callerName|clientName|customerName|contactName|leadName|fullName|firstName|lastName|phone|phoneNumber|fromNumber|callerNumber|callerPhone|email|callerEmail)(?![\w$])/g;
/** Raw caller values read off an object (`body.callerName`, `lead.name`, …). */
export const RAW_CALLER_MEMBER =
  /\.(callerName|clientName|customerName|contactName|leadName|fullName|firstName|lastName|fromNumber|callerNumber|callerPhone|phone|phoneNumber|email|callerEmail)(?![\w$])|\b(?:lead|contact|client|customer|caller)\.name(?![\w$])/g;
/** The safe helpers: their OUTPUT is still caller data (hash / last 4). */
export const HASH_HELPER_CALL = /\b(?:phoneFields|callerFields|emailFields|piiHash|last4)\((?:[^()]|\([^()]*\))*\)/g;
/** A key that holds a helper's output written by hand (`phoneHash:`, `fromLast4:`). */
export const HASH_KEY = /(?<![.\w$])\w*(?:Hash|Last4)\s*:/g;

/**
 * The source without its comments, strings and templates kept (a `//` inside a
 * string is text). Same rules as scripts/tests/events-no-pii.test.ts.
 */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  const interp: number[] = [];
  while (i < src.length) {
    const c = src[i];
    if (quote) {
      out += c;
      if (c === "\\") {
        out += src[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      else if (quote === "`" && c === "$" && src[i + 1] === "{") {
        out += "{";
        interp.push(0);
        quote = null;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      // Keep the newlines: a finding's line number is the file's.
      out += src.slice(i, stop).replace(/[^\n]/g, "");
      i = stop;
      continue;
    }
    if (interp.length) {
      if (c === "{") interp[interp.length - 1]++;
      else if (c === "}") {
        if (interp[interp.length - 1] === 0) {
          interp.pop();
          quote = "`";
        } else interp[interp.length - 1]--;
      }
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
    i++;
  }
  return out;
}

/**
 * The code with the TEXT of its strings blanked (spaces; newlines kept), template
 * `${…}` code kept. Same length as the input: an offset in it is an offset in
 * the source.
 */
export function codeOnly(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  const interp: number[] = [];
  const blank = (t: string) => t.replace(/[^\n]/g, " ");
  while (i < src.length) {
    const c = src[i];
    if (quote) {
      if (c === "\\") {
        out += blank(src.slice(i, i + 2));
        i += 2;
        continue;
      }
      if (c === quote) {
        out += c;
        quote = null;
      } else if (quote === "`" && c === "$" && src[i + 1] === "{") {
        out += "  ";
        interp.push(0);
        quote = null;
        i += 2;
        continue;
      } else out += blank(c);
      i++;
      continue;
    }
    if (interp.length) {
      if (c === "{") interp[interp.length - 1]++;
      else if (c === "}") {
        if (interp[interp.length - 1] === 0) {
          interp.pop();
          quote = "`";
          out += " ";
          i++;
          continue;
        }
        interp[interp.length - 1]--;
      }
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
    i++;
  }
  return out;
}

function enclosingOpen(code: string, at: number): number {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const ch = code[i];
    if (ch === "}") depth++;
    else if (ch === "{") {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}
function matchingClose(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return code.length - 1;
}

/** The depth-0 entries of an object literal's (string-blanked) text: `{ a, b: 1, ...c }` → ["a", "b: 1", "...c"]. */
export function topEntries(obj: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 1; i < obj.length - 1; i++) {
    const ch = obj[i];
    if (depth === 0 && ch === ",") {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** True when the event object passes `userId` at its top level (key, shorthand, or a spread holding it). */
export function passesUserId(entries: string[]): boolean {
  return entries.some((e) => /^userId\s*(?::|$)/.test(e) || (e.startsWith("...") && /(?<![\w$])userId\s*:/.test(e)));
}

/**
 * The tenant's OWN line is not caller data (lib/pii-mask.ts KEPT_KEY_PATHS):
 * a `toNumber: x` / `tenantLine: x` entry's value is not read as a reference.
 */
const KEPT_ENTRY = /(?<![\w$.])(?:toNumber|tenantLine|calledNumber)\s*:\s*[\w$.?]+/g;

/** Raw (unhashed) caller references of an event object's code: what an account-less event may NEVER carry. */
export function rawCallerRefs(code: string): string[] {
  const c = code.replace(KEPT_ENTRY, "kept").replace(HASH_HELPER_CALL, "safe()");
  const refs: string[] = [];
  for (const m of c.matchAll(RAW_CALLER_IDENT)) refs.push(m[1]);
  for (const m of c.matchAll(RAW_CALLER_MEMBER)) refs.push(m[0]);
  return refs;
}

/** Every caller reference of an event object's code: raw values AND the helpers' outputs (hash / last 4). */
export function callerRefs(code: string): string[] {
  const c = code.replace(KEPT_ENTRY, "kept");
  const refs: string[] = [];
  for (const m of c.matchAll(HASH_HELPER_CALL)) refs.push(m[0].replace(/\([\s\S]*$/, "()"));
  for (const m of c.replace(HASH_HELPER_CALL, "safe()").matchAll(HASH_KEY)) refs.push(m[0].replace(/\s*:$/, ""));
  return [...refs, ...rawCallerRefs(code)];
}

/** The value text of a top-level entry in the ORIGINAL source (strings kept). */
function entryValue(src: string, code: string, open: number, close: number, key: string): string {
  const objCode = code.slice(open, close + 1);
  let depth = 0;
  for (let i = 1; i < objCode.length - 1; i++) {
    const ch = objCode[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (depth === 0) {
      const m = new RegExp(`^(?<![\\w$])${key}\\s*:\\s*`).exec(objCode.slice(i));
      if (m && !/[\w$.]/.test(objCode[i - 1])) {
        const from = i + m[0].length;
        let d = 0;
        for (let j = from; j < objCode.length - 1; j++) {
          const cj = objCode[j];
          if (cj === "(" || cj === "[" || cj === "{") d++;
          else if (cj === ")" || cj === "]" || cj === "}") d--;
          else if (cj === "," && d === 0) return src.slice(open + from, open + j).trim();
        }
        return src.slice(open + from, close).trim();
      }
    }
  }
  return "(no event key)";
}

export type Finding = {
  file: string;
  line: number;
  event: string;
  refs: string[];
  raw: string[];
  userId: boolean;
  /** The userId comes only through a conditional spread (`...(x ? { userId } : {})`): absent on some paths. */
  userIdConditional: boolean;
};

/**
 * Every EVENT OBJECT of a file (an object literal holding `source:` AND
 * `event:` at its top level: the LogEvent shape passed to logEvent, deps.log,
 * fx.logEvent, …) and what it references. `all` keeps the ones without a
 * caller reference too (the scan's own count).
 */
export function eventObjects(file: string, source: string): Finding[] {
  const src = stripComments(source);
  const code = codeOnly(src);
  const seen = new Set<number>();
  const out: Finding[] = [];
  for (const m of code.matchAll(/(?<![\w$.])event\s*:/g)) {
    const open = enclosingOpen(code, m.index ?? 0);
    if (open < 0 || seen.has(open)) continue;
    const close = matchingClose(code, open);
    const obj = code.slice(open, close + 1);
    const entries = topEntries(obj);
    if (!entries.some((e) => /^event\s*:/.test(e)) || !entries.some((e) => /^source(?:\s*:|$)/.test(e))) continue;
    seen.add(open);
    out.push({
      file,
      line: src.slice(0, open).split("\n").length,
      event: entryValue(src, code, open, close, "event"),
      refs: callerRefs(obj),
      raw: rawCallerRefs(obj),
      userId: passesUserId(entries),
      userIdConditional: passesUserId(entries) && !entries.some((e) => /^userId\s*(?::|$)/.test(e)),
    });
  }
  return out;
}

/** The event objects that reference a caller field. */
export function callerEventSites(file: string, source: string): Finding[] {
  return eventObjects(file, source).filter((f) => f.refs.length > 0);
}
