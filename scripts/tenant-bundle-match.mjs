// What a tenant's browser must never receive (scripts/check-tenant-bundle.mjs):
//   - supplier names (Voice brick rule);
//   - the technical names of the agent's tools (Tools brick rule: tenants
//     see capabilities in plain words; the names are admin-only, in the
//     admin response only);
//   - the agent's instructions (marker phrases), e.g. the landing demo's
//     prompt, which the server sets on the session (lib/demo-session.ts).
// Also run on the public pages by scripts/check-public-bundle.mjs.
// Pure, so scripts/tests/tenant-bundle-match.test.ts can probe it.
import fs from "node:fs";
import path from "node:path";
import SUPPLIER_VOICES from "../lib/voice/supplier-voices.json" with { type: "json" };

// Every company behind the product (package.json dependencies, env var
// prefixes in lib/): voice engines, telephony, media, hosting, scraping.
// Deliberately NOT here:
//   - "google": Google Calendar / Sheets / sign-in is a tenant-facing
//     integration by design. Google's MODEL names (gemini…) are listed.
//   - "whatsapp" / "meta": a channel the tenant chooses and sees.
//   - "claude": a common French first name (Jean-Claude in a tenant's own
//     contacts or call logs); the company name "anthropic" is listed.
//   - "resend": an English word in copy ("Resend code").
//   - "hyp": the payment page the tenant is sent to names it; as a bare
//     substring it would also hit "hyphen".
export const SUPPLIERS = [
  "openai",
  "grok",
  "gemini",
  "xai",
  "realtime",
  "twilio",
  "livekit",
  "elevenlabs",
  "anthropic",
  "deepgram",
  "cartesia",
  "railway",
  "ai-coustics",
  "aicoustics",
  "krisp",
  "jina",
];
export const TOOL_NAMES = [
  "list_available_dates",
  "check_availability",
  "book_appointment",
  "save_contact",
  "find_appointment",
  "cancel_appointment",
  "reschedule_appointment",
  "transfer_call",
  "record_order",
  "end_call",
  "list_services",
  "list_centres",
  "get_opening_hours",
  "get_centre_info",
];
// Marker phrases of the agent's instructions (lib/realtime.ts
// REALTIME_INSTRUCTIONS, lib/demo-instructions.ts, lib/demo-register.ts): a
// browser bundle carrying one carries the prompt. ASCII-only, no quotes, so a
// minifier's escaping can't hide them; matched case-insensitively, anywhere.
export const INSTRUCTION_MARKERS = [
  "intelligent et chaleureux",
  "Sois concis, professionnel",
  "accueille proactivement",
  "greet the caller first",
  "very first sentence must be in",
  "ne le tutoie jamais",
];
// Admin-only markers (the style switch, lib/voice/style-opened.ts +
// app/admin/voice-style-opened-form.tsx): its setting / event / route names
// and the admin form's copy, where the last flip shows the admin's e-mail.
// Only /admin may load them. ASCII-only, matched case-insensitively, anywhere.
export const ADMIN_ONLY_MARKERS = [
  "voice_style_opened",
  "voice-style-opened",
  "ouvert aux clients",
  "Dernier changement",
];
// TEST-ONLY code that no real build may carry: the mic test's fake transport
// (components/voice-module-adapters/test-fake-transport.ts FAKE_MARKER; behind
// test-fake-gate.ts's false constant, so absent from every real build). Any
// page, payload or loaded chunk carrying it is RED here; the whole build
// (on-demand chunks included) is scanned by scripts/check-voice-fake-absent.mjs.
export const TEST_ONLY_MARKERS = ["VM_FAKE_TEST_TRANSPORT"];
// The engines' REAL voice names (OpenAI / Gemini / Grok), read from the
// catalogue's one list (lib/voice/supplier-voices.json), not typed: a page that
// ships "marin" ships the supplier. Many are ordinary words (echo, sage, verse,
// ash, eve, leo, rex, sal…), so they match ONLY as a JS STRING LITERAL, exact
// case, the whole literal: "marin" / 'marin' / `marin` — never loose in prose.
// Applies to every scan that uses hits(): tenant, public and vox.
export const SUPPLIER_VOICE_NAMES = [...new Set(Object.entries(SUPPLIER_VOICES).filter(([k]) => !k.startsWith("_")).flatMap(([, rows]) => rows.map((r) => r[0])))];
// NAMED exemptions to the voice-name rule: NONE. The temporary ones of issue
// #666 (https://github.com/jonathanohayon/assistAI-claude/issues/666: three
// minified chunk snippets, four server-payload spots) are gone: the browser
// gets every voice by its name slug, end to end. PINNED at zero: the list
// can't grow (scripts/tests/tenant-bundle-match.test.ts counts it, and its
// mutants check what an entry would have to be). Kinds, should one ever be
// argued for again:
//   - "chunk": a minified JS chunk carries EXACTLY `literal` (the whole
//     snippet, its context included, never a bare name); a voice-name hit
//     strictly inside that snippet is not reported. Any other literal of the
//     same name still is.
//   - "payload": a supplier voice name in a page's server payload (inline or
//     fetched); while one is listed, voice names there are let through
//     (payloadVoiceNamesExempt). No `literal`.
/** @type {Array<{ kind: string; source: string; literal?: string; at?: string; reason: string; issue: string }>} */
export const VOICE_NAME_EXEMPTIONS = [];

/**
 * An exemption list's problems (empty = fine): each entry has a reason and
 * names #666; a "chunk" entry's literal is a snippet WITH context (never a
 * bare quoted name) that holds at least one supplier voice literal; a
 * "payload" entry exempts nothing (no literal).
 */
export function exemptionProblems(list, names = SUPPLIER_VOICE_NAMES) {
  const out = [];
  const voiceLit = new RegExp(`(["'\`])(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\1`);
  for (const [i, e] of list.entries()) {
    const at = `entry ${i} (${e.source ?? "?"})`;
    if (!e.reason || !String(e.reason).trim()) out.push(`${at}: no reason`);
    if (!/#666\b/.test(String(e.issue ?? ""))) out.push(`${at}: does not name #666`);
    if (e.kind === "chunk") {
      const lit = String(e.literal ?? "");
      if (/^\s*(["'`])[^"'`]*\1\s*$/.test(lit) || /^[A-Za-z]+$/.test(lit)) out.push(`${at}: widened to a bare name (${lit})`);
      else if (!voiceLit.test(lit)) out.push(`${at}: its literal holds no supplier voice name`);
    } else if (e.kind === "payload") {
      if ("literal" in e) out.push(`${at}: a payload entry exempts nothing (no literal)`);
      if ("at" in e && (!/[{:]/.test(String(e.at)) || voiceLit.test(String(e.at)) || new RegExp(`\\b(?:${names.join("|")})\\b`).test(String(e.at)))) out.push(`${at}: its location is not a JSON key path (${e.at})`);
    } else out.push(`${at}: unknown kind ${e.kind}`);
  }
  return out;
}

/** Whether [index, index + length) sits inside an occurrence of an exempted chunk literal. */
const exempted = (text, index, length) =>
  VOICE_NAME_EXEMPTIONS.some((e) => {
    if (e.kind !== "chunk") return false;
    for (let p = text.indexOf(e.literal); p >= 0; p = text.indexOf(e.literal, p + 1)) {
      if (p <= index && index + length <= p + e.literal.length) return true;
    }
    return false;
  });

// Supplier names that are the start of an ordinary word get a guard:
// recharts ships "cartesian" in every chart chunk.
export const SUPPLIER_GUARDS = { cartesia: "(?!n)" };
const supplierAlternatives = SUPPLIERS.map((s) => s + (SUPPLIER_GUARDS[s] ?? ""));
// Model ids that name no supplier word on their own (gpt-4o, gpt-5…).
export const MODEL_IDS = ["gpt-[0-9a-z]"];
// Tool names and model ids are whole words; supplier names and instruction
// markers match anywhere.
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Supplier DOMAINS, matched literally (escaped), kept apart from SUPPLIERS, which other tests read as plain words.
export const SUPPLIER_DOMAINS = ["x.ai"];
export const PATTERN = new RegExp(
  `${[...INSTRUCTION_MARKERS, ...ADMIN_ONLY_MARKERS, ...TEST_ONLY_MARKERS].map(escapeRe).join("|")}|${supplierAlternatives.join("|")}|${SUPPLIER_DOMAINS.map(escapeRe).join("|")}|\\b(?:${MODEL_IDS.join("|")})|\\b(?:${TOOL_NAMES.join("|")})\\b`,
  "gi",
);

// A match inside a long base64 run (per-request encoded bytes, e.g. a
// serialized payload) is random letters, not a word: "…/UqxaiMcjn…" flaked
// once. Identifiers and copy never contain "+" or "/", so such a run is
// skipped only when it does.
export const inBase64Run = (text, index, length) => {
  let s = index, e = index + length;
  while (s > 0 && /[A-Za-z0-9+/]/.test(text[s - 1])) s--;
  while (e < text.length && /[A-Za-z0-9+/]/.test(text[e])) e++;
  const run = text.slice(s, e);
  // Also mixed case with digits, so a long lowercase URL path that names a
  // supplier (e.g. /api/realtime/…) is never skipped.
  return (
    run.length >= 40 &&
    /[+/]/.test(run) &&
    !/\/_next\//.test(run) &&
    (run.match(/[A-Z]/g) ?? []).length >= 3 &&
    (run.match(/[0-9]/g) ?? []).length >= 2
  );
};
// A React element's random KEY in a serialized RSC tuple `["$",TYPE,"KEY",{…}]`: React / Next generate
// 20–24-character ids (letters, digits, "-", "_"), and one began with "XAI" (#750's CI, 15/12:
// …["$","$L11","XAIpIkCe12vaYnh-Fte4iv",{…). Skipped ONLY when the match is inside that exact key slot AND
// the key looks random: 16–32 token characters, at least 2 upper, 2 lower and 2 digits, and no
// separator-joined word (so a real key such as "engine-xai" or "xai_agent" is still caught).
export const inRscElementKey = (text, index, length) => {
  let s = index, e = index + length;
  while (s > 0 && /[A-Za-z0-9_-]/.test(text[s - 1])) s--;
  while (e < text.length && /[A-Za-z0-9_-]/.test(text[e])) e++;
  const key = text.slice(s, e);
  if (text[s - 1] !== '"' || text[e] !== '"') return false;
  // The tuple's shape right before the key: ["$","<type>","
  const before = text.slice(Math.max(0, s - 80), s);
  if (!/\["\$","[^"]{1,60}",\s*"$/.test(before)) return false;
  // …and a props object (or null) right after it.
  if (!/^"\s*,\s*(?:\{|null)/.test(text.slice(e, e + 8))) return false;
  return (
    key.length >= 16 &&
    key.length <= 32 &&
    // Lowercase words joined by "-" / "_" (engine-xai, xai_agent) make a real key; a random id's mixed-case
    // runs around a "-" (…vaYnh-Fte…) do not.
    !/[a-z]{3,}[_-][a-z]{3,}/.test(key) &&
    (key.match(/[A-Z]/g) ?? []).length >= 2 &&
    (key.match(/[a-z]/g) ?? []).length >= 2 &&
    (key.match(/[0-9]/g) ?? []).length >= 2
  );
};
// The same for base64url tokens (per-request ids, nonces: "-" and "_" instead
// of "+" and "/"): "…3xTeA6OxAiOLnwd7L79P0…" flaked on a settings page. A run
// of 40+ token characters with no separator word in it is random, not copy.
export const inBase64UrlRun = (text, index, length) => {
  let s = index, e = index + length;
  while (s > 0 && /[A-Za-z0-9_-]/.test(text[s - 1])) s--;
  while (e < text.length && /[A-Za-z0-9_-]/.test(text[e])) e++;
  const run = text.slice(s, e);
  return (
    run.length >= 40 &&
    // No identifier-like segment: a word-separated name (xai_api_key…) is never skipped.
    !/[a-z]{3,}[_-][a-z]{3,}/i.test(run) &&
    (run.match(/[A-Z]/g) ?? []).length >= 5 &&
    (run.match(/[a-z]/g) ?? []).length >= 5 &&
    (run.match(/[0-9]/g) ?? []).length >= 3
  );
};
const VOICE_LITERAL = new RegExp(`(["'\`])(${SUPPLIER_VOICE_NAMES.map(escapeRe).join("|")})\\1`, "g");

// ── The page's RSC payload (issue #666) ───────────────────────────────────
// A page's HTML carries its server payload INLINE, as JS string literals:
// self.__next_f.push([1,"…"]). Inside them every quote is escaped (\"marin\")
// and any character may be (\u0065), so a match on the raw HTML misses a
// voice-name literal, or a word spelled with an escape. inlinePayload()
// decodes those strings (JSON.parse of each literal) and hits() also matches
// the decoded text, reported under "payload <key>". A client navigation
// fetches the same payload as text/x-component (a request with the RSC
// header): the scans fetch it once per page and match it with rscHits().
const PUSH = /self\.__next_f\.push\(\[\s*\d+\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\)/g;
/** The decoded strings of every inline payload push in `html`, joined by "\n" ("" when none). */
export function inlinePayload(html) {
  if (!html.includes("__next_f")) return "";
  const out = [];
  for (const m of html.matchAll(PUSH)) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      // A literal JSON cannot read: kept raw, so its words are still matched.
      out.push(m[1]);
    }
  }
  return out.join("\n");
}
/**
 * Whether a supplier VOICE NAME inside a server payload (inline or fetched)
 * is let through: only while VOICE_NAME_EXEMPTIONS still holds a "payload"
 * entry (issue #666, temporary). Every other rule (supplier words, model ids,
 * tool names, instruction markers) always applies to the payload. With no
 * payload entry left, a voice name there is a hit like anywhere else.
 */
export const payloadVoiceNamesExempt = (list = VOICE_NAME_EXEMPTIONS) => list.some((e) => e.kind === "payload");
const payloadOnly = (h, prefix, exempt) => {
  const out = new Map();
  for (const [k, ctx] of h) {
    if (exempt && k.startsWith("voice name ")) continue;
    out.set(`${prefix}${k}`, ctx);
  }
  return out;
};
/** hits() of a fetched RSC payload (text/x-component), keys prefixed "rsc "; voice names per payloadVoiceNamesExempt. */
// ── Values the BUILD itself generates, excluded by their EXACT string ──────
// The match stays as broad as it is (a supplier word inside a camelCase key, « openaiTurnMode »,
// is a real leak). What is excluded is only a GENERATED value the build names, read from the build
// directory, never a « looks random » pattern, never a source name:
//   - Next's build id (.next/BUILD_ID), serialized into every page's RSC payload, e.g.
//     "b":"gsjX9bZiHmVrR5XAI7Aey" (main's red on 0c92564e);
//   - NOTHING else. #812 also excluded the hash segments of static file names; that class took
//     Next's font PRELOAD marker « p » (« <fonthash>-s.p.<hash>.woff2 ») as a hash and blanked every
//     « p » on every page (the inline payload stopped parsing; « deepgram » stopped matching). VP 17/12:
//     one exclusion per PROVEN false positive, never a class in advance; buildValueRails refuses to run
//     on any value < 12 characters or not verbatim the BUILD_ID, and re-checks every supplier word
//     (HTML + inline payload) AFTER blanking. Pages and canaries share ONE matcher: buildBound().
// Each occurrence is blanked with "#" of the same length. No build directory / no BUILD_ID →
// nothing excluded (the scan is as strict as before, never weaker).
export function readBuildValues(nextDir = path.join(process.cwd(), ".next")) {
  let buildId = null;
  try {
    buildId = fs.readFileSync(path.join(nextDir, "BUILD_ID"), "utf8").trim() || null;
  } catch {
    buildId = null;
  }
  return { buildId, nextDir };
}
/** The exact strings to blank: the build id only (VP 17/12: one exclusion per PROVEN false positive;
 *  the file-name hash class of #812 excluded Next's font marker « p » and blanked every « p »). */
export const buildValueList = (v) => (v?.buildId ? [v.buildId] : []);
/** @param {string} text @param {string[]} [values] @returns {string} */
export const stripBuildValues = (text, values = []) => {
  let out = text;
  for (const v of values) if (out.includes(v)) out = out.split(v).join("#".repeat(v.length));
  return out;
};
/** @param {string} text @param {{ exempt?: boolean, buildValues?: string[] }} [opts] */
export const rscHits = (text, { exempt = payloadVoiceNamesExempt(), buildValues = /** @type {string[]} */ ([]) } = {}) =>
  payloadOnly(baseHits(stripBuildValues(text, buildValues)), "rsc ", exempt);
/** hits() of the decoded inline payload of `html`, keys prefixed "payload ". */
export const inlinePayloadHits = (html, { exempt = payloadVoiceNamesExempt() } = {}) => {
  const decoded = inlinePayload(html);
  return decoded ? payloadOnly(baseHits(decoded), "payload ", exempt) : new Map();
};

/**
 * Every match in `text`; a page's HTML is ALSO matched through its decoded
 * inline payload (inlinePayloadHits), so every scan that calls hits() on a
 * page (tenant, public, the gate's public-pages-check) reads it.
 */
/** @param {string} rawText @param {{ buildValues?: string[] }} [opts] */
export const hits = (rawText, { buildValues = /** @type {string[]} */ ([]) } = {}) => {
  const text = stripBuildValues(rawText, buildValues);
  const out = baseHits(text);
  for (const [k, ctx] of inlinePayloadHits(text)) out.set(k, ctx);
  return out;
};
// The same names used as an OBJECT KEY (issue #666: a client table keyed by
// supplier voice names, `{marin:"f",cedar:"m"}`, minifies to unquoted keys the
// literal rule never sees): exact case, the whole name, right after `{` or `,`
// and right before `:`. A quoted key ("marin":) is the literal rule's. Prose
// ("marin: a breeze") has neither `{` nor `,` before it: never a hit.
// One exception (VP 14/12): a key whose VALUE is a 0x hex literal is a COLOUR, not a voice table:
// d3-color's CSS named-colour table (node_modules/d3-color/src/color.js `named`, shipped through
// recharts → victory-vendor/d3-color: `…chocolate:0xd2691e,coral:0xff7f50,cornflowerblue:…`).
// A voice table's values are never 0x literals ({coral:"f"} stays a hit).
const VOICE_KEY = new RegExp(`[{,]\\s*(${SUPPLIER_VOICE_NAMES.map(escapeRe).join("|")})\\s*:(?!\\s*0x[0-9a-fA-F]+\\b)`, "g");
const baseHits = (text) => {
  const out = new Map();
  for (const m of text.matchAll(VOICE_KEY)) {
    const ctx = text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, " ");
    const key = `voice name key ${m[1]}`;
    if (!out.has(key)) out.set(key, []);
    if (out.get(key).length < 3) out.get(key).push(ctx);
  }
  for (const m of text.matchAll(VOICE_LITERAL)) {
    if (exempted(text, m.index, m[0].length)) continue;
    const ctx = text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, " ");
    const key = `voice name ${m[0]}`;
    if (!out.has(key)) out.set(key, []);
    if (out.get(key).length < 3) out.get(key).push(ctx);
  }
  for (const m of text.matchAll(PATTERN)) {
    if (inBase64Run(text, m.index, m[0].length)) continue;
    if (inBase64UrlRun(text, m.index, m[0].length)) continue;
    if (inRscElementKey(text, m.index, m[0].length)) continue;
    const ctx = text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, " ");
    const key = m[0].toLowerCase();
    if (!out.has(key)) out.set(key, []);
    if (out.get(key).length < 3) out.get(key).push(ctx);
  }
  return out;
};

// ── M3: THE ONE allow-list for supplier / model words (vox only) ──────────
// On vox, the developer sees the REAL supplier and model of an agent's
// engine (VP 08/12). Those words may appear ONLY:
//   - in the vox engine select component (ENGINE_DISPLAY_COMPONENT; its
//     rendered root carries ENGINE_DISPLAY_ROOT_ATTR), and, since VP 16/12, in
//     the ONE voice module's engine <select> (ENGINE_DISPLAY_MODULE_ATTR) and
//     its engine-status lines under it (ENGINE_DISPLAY_MODULE_STATUS_ATTR), and
//   - only in these view fields (the « Voix et style » view, lib/voice/
//     connector-voice-view.ts toBrowserView, vox only, VOX_ENGINE_CHOICE=on):
//       engineChoice.options[].{supplier,name,version,raw}
//       byOption.<key>.byLanguage.<lang>.served.{supplier,name,version,raw}
//       engineChoice.storedMismatch.served.{supplier,name,version,raw}
//     (a 409 body nests the view under "view.": the same fields there).
// Matched by component AND by field path: no blanket exemption. A JS chunk
// never gets one (the names are data, never code); reception, leads, every
// public page and every other vox page / payload still give words = [].
export const ENGINE_DISPLAY_COMPONENT = "components/vox/EngineSelect.tsx";
export const ENGINE_DISPLAY_ROOT_ATTR = "data-vx-engine-select";
/** The voice module's engine <select> (components/voice-module/VoiceModule.tsx): its subtree is cut out the same way. */
export const ENGINE_DISPLAY_MODULE_ATTR = "data-voice-engine";
/** The voice module's engine-status lines under that select (« Avec cette langue… », the stored-language line). */
export const ENGINE_DISPLAY_MODULE_STATUS_ATTR = "data-voice-engine-status";
const ENGINE_DISPLAY_ATTRS = `(?:${ENGINE_DISPLAY_ROOT_ATTR}|${ENGINE_DISPLAY_MODULE_ATTR}|${ENGINE_DISPLAY_MODULE_STATUS_ATTR})`;
export const ENGINE_DISPLAY_FIELDS = ["supplier", "name", "version", "raw"];
const F = `(?:${ENGINE_DISPLAY_FIELDS.join("|")})`;
export const ENGINE_DISPLAY_PATHS = [
  new RegExp(`^(?:view\\.)?engineChoice\\.options\\[\\d+\\]\\.${F}$`),
  new RegExp(`^(?:view\\.)?byOption\\.[^.\\[\\]]+\\.byLanguage\\.[^.\\[\\]]+\\.served\\.${F}$`),
  new RegExp(`^(?:view\\.)?engineChoice\\.storedMismatch\\.served\\.${F}$`),
];

/** Is `path` (dots, [i] for arrays) one of the allowed fields for `component`? */
/** @type {(component: string | null | undefined, path: string) => boolean} */
export const engineDisplayAllowed = (component, path) =>
  component === ENGINE_DISPLAY_COMPONENT && ENGINE_DISPLAY_PATHS.some((re) => re.test(path));

/**
 * hits() over a JSON payload, field by field: every key and string is
 * matched, except the strings at an allowed field when `component` is the
 * engine select. Same Map shape as hits(); the context names the path.
 */
/** @type {(value: unknown, opts?: { component?: string | null }) => Map<string, string[]>} */
export const payloadHits = (value, { component = null } = {}) => {
  const out = new Map();
  const add = (text, where) => {
    for (const [k, ctx] of hits(text)) {
      if (!out.has(k)) out.set(k, []);
      for (const c of ctx) if (out.get(k).length < 3) out.get(k).push(`${where}: ${c}`);
    }
  };
  const walk = (v, path) => {
    if (typeof v === "string") {
      if (!engineDisplayAllowed(component, path)) add(v, path);
      return;
    }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        add(k, `${path}{key}`);
        walk(x, path ? `${path}.${k}` : k);
      }
    }
  };
  walk(value, "");
  return out;
};

/**
 * Rendered HTML minus the engine select's own subtree(s) (each element that
 * carries ENGINE_DISPLAY_ROOT_ATTR, ENGINE_DISPLAY_MODULE_ATTR or ENGINE_DISPLAY_MODULE_STATUS_ATTR, to its
 * matching close tag), when
 * `component` is the engine select; else the HTML unchanged. Run hits() on it.
 */
/** @type {(html: string, opts?: { component?: string | null }) => string} */
export const outsideEngineSelect = (html, { component = null } = {}) => {
  if (component !== ENGINE_DISPLAY_COMPONENT) return html;
  let rest = html;
  let out = "";
  for (;;) {
    const at = rest.search(new RegExp(`<([a-zA-Z][a-zA-Z0-9-]*)\\b[^>]*\\s${ENGINE_DISPLAY_ATTRS}(?:=|[\\s>/])`));
    if (at < 0) return out + rest;
    const tag = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(rest.slice(at))[1];
    out += rest.slice(0, at);
    const re = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, "gi");
    re.lastIndex = at;
    let depth = 0;
    let end = rest.length;
    for (let m; (m = re.exec(rest)); ) {
      if (m[1]) depth--;
      else if (!m[2]) depth++;
      if (depth === 0) {
        end = m.index + m[0].length;
        break;
      }
    }
    rest = rest.slice(end);
  }
};

// ── The build-bound matcher: the ONE matcher pages AND canaries use, with its rails ──────────────
/** No excluded value may be shorter than this (a short value blanks letters of real words). */
export const MIN_EXCLUDED_LENGTH = 12;
/** Every scanned supplier word must survive the blanking (VP 17/12). */
export const RAIL_WORDS = ["openai", "xai", "gemini", "grok", "deepgram", "elevenlabs", "livekit"];
const escapeOne = (w) => `${w[0]}\\u${w.charCodeAt(1).toString(16).padStart(4, "0")}${w.slice(2)}`;
/** The rails over a set of excluded values. Returns null when sound, else the reason (the caller REFUSES TO RUN).
 *  1. each value ≥ MIN_EXCLUDED_LENGTH and verbatim the build's BUILD_ID (re-read from its file);
 *  2. after blanking, every RAIL_WORD is still caught in HTML, and inside an inline RSC payload
 *     (spelled with an escape, so only the decoded `self.__next_f.push` string can catch it). */
export function buildValueRails(values, nextDir) {
  let fileId = null;
  try {
    fileId = fs.readFileSync(path.join(nextDir, "BUILD_ID"), "utf8").trim() || null;
  } catch {
    fileId = null;
  }
  for (const v of values) {
    if (typeof v !== "string" || v.length < MIN_EXCLUDED_LENGTH) return `excluded value ${JSON.stringify(v)} is shorter than ${MIN_EXCLUDED_LENGTH} characters`;
    if (v !== fileId) return `excluded value ${JSON.stringify(v)} is not verbatim the build's BUILD_ID (${nextDir}/BUILD_ID)`;
  }
  const id = values[0] ?? "";
  for (const w of RAIL_WORDS) {
    if (hits(`<p>${id} canary ${w} ${id}</p>`, { buildValues: values }).size === 0) return `after blanking, the word « ${w} » is no longer caught in HTML`;
    const inline = `<p>${id}</p><script>self.__next_f.push([1,"5:{\\"b\\":\\"${id}\\",\\"w\\":\\"${escapeOne(w)}\\"}"])</script>`;
    if (![...hits(inline, { buildValues: values }).keys()].some((k) => k.startsWith("payload "))) return `after blanking, the inline RSC payload no longer yields « ${w} » (the self.__next_f.push parse is broken)`;
  }
  return null;
}
/** The build-bound matcher for a build directory: its values, its rails, and hits / rscHits bound to them. */
export function buildBound(nextDir = path.join(process.cwd(), ".next")) {
  const bv = readBuildValues(nextDir);
  const values = buildValueList(bv);
  return {
    buildId: bv.buildId,
    values,
    rail: buildValueRails(values, nextDir),
    hits: (t, o = {}) => hits(t, { ...o, buildValues: values }),
    rscHits: (t, o = {}) => rscHits(t, { ...o, buildValues: values }),
    line: `build values excluded: ${bv.buildId ? `BUILD_ID ${bv.buildId} (only)` : "none (no BUILD_ID)"}`,
  };
}
