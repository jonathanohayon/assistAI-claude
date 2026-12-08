// THE word list for bytes a tenant receives ON THE WIRE (W1, "safe errors on
// the wire"): a JSON body, NDJSON / SSE chunks, a redirect Location. One
// module, so the wire harness (scripts/tests/wire-words.test.ts) and any
// future check import the same rules. Pure.
//
// It reuses the bundle list (scripts/tenant-bundle-match.mjs: suppliers,
// model ids, tool names, instruction / admin-only markers) and the tenant
// words that matter on the wire (scripts/tenant-words-match.mjs: OAuth,
// token), and adds the gaps the bundle list leaves out on purpose
// (google / resend / hyp are fine in COPY, never in an error body) plus the
// shapes of internal detail: env-var names, SQL, drizzle's "Failed query",
// stack frames, source paths, the French "manquant(e)" of our own throws.

import { hits as bundleHits } from "./tenant-bundle-match.mjs";

/** [label, regex] pairs; every regex global. Matched on the raw bytes AND on the decoded text. */
export const WIRE_GAP_RULES = [
  // Suppliers the bundle list excludes from COPY on purpose; never in an error body.
  ["google", /google/gi],
  ["resend", /\bresend\b/gi],
  ["hyp", /\bhyp\b/gi],
  // Tenant words (scripts/tenant-words-match.mjs COMMON) that an upstream error carries.
  ["OAuth", /\bOAuth\b/gi],
  ["token", /\btokens?\b/gi],
  ["invalid_grant", /\binvalid_grant\b/gi],
  // Env-var shapes: <NAME>_(API_KEY|SECRET|SID|TOKEN|KEY|URL|PASSP|TERMINAL), and the known prefixes.
  ["env var", /\b[A-Z][A-Z0-9]+_(?:[A-Z0-9]+_)*(?:API_KEY|SECRET|SID|TOKEN|KEY|URL|PASSP|TERMINAL)\b/g],
  ["DATABASE_URL", /DATABASE_URL/g],
  ["HYP_", /\bHYP_[A-Z0-9_]+/g],
  ["TWILIO_", /\bTWILIO_[A-Z0-9_]*/g],
  ["LIVEKIT_", /\bLIVEKIT_[A-Z0-9_]*/g],
  // Drizzle / SQL.
  ["Failed query", /Failed query/gi],
  ["sql select", /\bselect\b[^\n]{0,400}?\bfrom\b/gi],
  ["sql insert", /\binsert\s+into\b/gi],
  ["sql update", /\bupdate\s+"?[\w.]+"?\s+set\b/gi],
  ["sql delete", /\bdelete\s+from\b/gi],
  ["params:", /\bparams:/g],
  // Stack frames and source paths.
  ["stack frame", /(?:\n|\\n)\s{2,}at\s/g],
  ["stack frame", /\s{4}at\s+[\w.<>]+\s*\(/g],
  ["source path", /(?:\/|\\\\?)(?:app|lib|node_modules|src|dist)(?:\/|\\\\?)[\w./\\-]+\.(?:ts|tsx|js|mjs|cjs)\b/g],
  ["node_modules", /node_modules/g],
  // Our own French throws ("… manquant", "… manquante").
  ["manquant", /manquant/gi],
];

/** Every hit in `text`: Map<label, contexts[]> (bundle words keyed by the word). */
export function wireHits(text) {
  const out = new Map();
  const add = (key, index, length) => {
    const ctx = text.slice(Math.max(0, index - 30), index + length + 30).replace(/\s+/g, " ");
    if (!out.has(key)) out.set(key, []);
    if (out.get(key).length < 3) out.get(key).push(ctx);
  };
  for (const [k, ctxs] of bundleHits(text)) {
    if (!out.has(k)) out.set(k, []);
    for (const c of ctxs) if (out.get(k).length < 3) out.get(k).push(c);
  }
  for (const [label, re] of WIRE_GAP_RULES) {
    for (const m of text.matchAll(re)) add(label, m.index, m[0].length);
  }
  return out;
}

/**
 * OUR OWN fixed vocabulary that names a word of the list by design, removed
 * before matching. Exact shapes only, nothing built from an upstream text:
 *   - the OAuth callback's redirect status, `?google=error` (and its siblings),
 *     which the page turns into our sentence (components/GoogleConnectNotice.tsx).
 */
export const OWN_FIXED_TOKENS = [/([?&])google=(?:error|connected|denied|missing|bad_state|user_mismatch|no_refresh)(?=&|#|\s|$)/g];

const withoutOwnTokens = (text) => OWN_FIXED_TOKENS.reduce((t, re) => t.replace(re, "$1"), text);

/** The decoded forms of a wire payload: the raw bytes, percent-decoded, JSON-unescaped. */
export function wireTexts(rawInput) {
  const raw = withoutOwnTokens(rawInput);
  const texts = [raw];
  try {
    const dec = decodeURIComponent(raw.replace(/\+/g, " "));
    if (dec !== raw) texts.push(dec);
  } catch {
    /* not percent-encoded */
  }
  const strings = [];
  const walk = (v) => {
    if (typeof v === "string") strings.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        strings.push(k);
        walk(x);
      }
    }
  };
  for (const line of raw.split("\n")) {
    const l = line.replace(/^data:\s*/, "").trim();
    if (!l) continue;
    try {
      walk(JSON.parse(l));
    } catch {
      /* not JSON */
    }
  }
  if (strings.length) texts.push(strings.join("\n"));
  return texts;
}

/** Union of wireHits over every decoded form: the labels found (sorted). */
export function wireWords(raw) {
  const found = new Set();
  for (const t of wireTexts(raw)) for (const k of wireHits(t).keys()) found.add(k);
  return [...found].sort();
}
