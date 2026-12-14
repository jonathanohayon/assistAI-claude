// What a tenant's browser must never receive (scripts/check-tenant-bundle.mjs):
//   - supplier names (Voice brick rule);
//   - the technical names of the agent's tools (Tools brick rule: tenants
//     see capabilities in plain words; the names are admin-only, in the
//     admin response only);
//   - the agent's instructions (marker phrases), e.g. the landing demo's
//     prompt, which the server sets on the session (lib/demo-session.ts).
// Also run on the public pages by scripts/check-public-bundle.mjs.
// Pure, so scripts/tests/tenant-bundle-match.test.ts can probe it.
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
// The engines' REAL voice names (OpenAI / Gemini / Grok), read from the
// catalogue's one list (lib/voice/supplier-voices.json), not typed: a page that
// ships "marin" ships the supplier. Many are ordinary words (echo, sage, verse,
// ash, eve, leo, rex, sal…), so they match ONLY as a JS STRING LITERAL, exact
// case, the whole literal: "marin" / 'marin' / `marin` — never loose in prose.
// Applies to every scan that uses hits(): tenant, public and vox.
export const SUPPLIER_VOICE_NAMES = [...new Set(Object.entries(SUPPLIER_VOICES).filter(([k]) => !k.startsWith("_")).flatMap(([, rows]) => rows.map((r) => r[0])))];
// TEMPORARY, NAMED exemptions to the voice-name rule (VP 14/12: the
// reception names PR stays a DISPLAY rename; the stored voice values become
// slugs end to end in issue #666,
// https://github.com/jonathanohayon/assistAI-claude/issues/666). PINNED: the
// list can't grow (scripts/tests/tenant-bundle-match.test.ts counts it and
// checks every entry). Two kinds:
//   - "chunk": a minified JS chunk carries EXACTLY `literal` (the whole
//     snippet, its context included, never a bare name); a voice-name hit
//     strictly inside that snippet is not reported. Any other literal of the
//     same name still is.
//   - "payload": a supplier voice name / our catalogue id that travels in a
//     page's server payload (RSC props). The scan does NOT read it as a
//     match: in the page HTML the payload is a JSON-escaped string (\"marin\"),
//     which the literal rule (an unescaped quote on each side) does not
//     match, and a client navigation's RSC fetch is not scanned. Documented
//     here so it is not forgotten; no `literal`, it exempts nothing.
const ISSUE_666 = "issue #666 (slugs end to end): https://github.com/jonathanohayon/assistAI-claude/issues/666";
export const VOICE_NAME_EXEMPTIONS = [
  {
    kind: "chunk",
    source: "lib/voice/public.ts RECOMMENDED_VOICE_IDS (the samples' and the picker's recommended OpenAI voices)",
    literal: '["marin","cedar","coral","ballad","sage","ash"]',
    reason: "the stored OpenAI voice values the tenant dashboard compares against; a slug list replaces it",
    issue: ISSUE_666,
  },
  {
    kind: "chunk",
    source: "components/bricks/voice/voice-client.ts CLIENT_DEFAULT_VOICE (version 1 profile; lib/voice/public.ts DEFAULT_VOICE_ID)",
    literal: 'version:1,voiceId:"marin"',
    reason: "the default voice profile's stored value (an OpenAI voice), sent back on save",
    issue: ISSUE_666,
  },
  {
    kind: "chunk",
    source: "lib/outbound-agents/types.ts emptyAgentDraft (the new outbound agent's default)",
    literal: 'agentName:"Sarah",voice:"marin"',
    reason: "the outbound agent's stored default voice (an OpenAI voice), saved as is",
    issue: ISSUE_666,
  },
  {
    kind: "payload",
    source: "the reception dashboard's props: the stored voice id (config voice.voiceId, the outbound agents' voice)",
    reason: "the stored value is an OpenAI voice name until the slugs land",
    issue: ISSUE_666,
  },
  {
    kind: "payload",
    source: "the vox pages' props: voiceChoice options' catalogue ids (app/vox-site/[locale]/compte/render.tsx:119 / :220)",
    reason: "our ids (voice-1xx/2xx/3xx) name the engine family; the pickers' HTML carries the name slug only (scripts/tests/reception-voice-names.test.ts)",
    issue: ISSUE_666,
  },
  {
    kind: "payload",
    source: "the vox pages' props and the voice-save API bodies: the stored voiceId in the voice profile",
    // Where the stored name sits in a JSON body: a server-side test of what
    // the browser receives (scripts/tests/connector-voice-save-db.test.ts
    // section 10) may mask a voice name found EXACTLY here (maskPayloadExemption).
    at: '"profile":{"voiceId":',
    reason: "an OpenAI account's stored value is the OpenAI voice name",
    issue: ISSUE_666,
  },
  {
    kind: "payload",
    source: "lib/voice/samples.ts:54 sample URLs, OpenAI keyed by the voice name (/api/voice/samples/marin/…)",
    reason: "exempt by source, not by a measured hit: a name inside a longer literal is not matched",
    issue: ISSUE_666,
  },
];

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

/**
 * A body with the supplier voice name masked ONLY where a payload entry's
 * `at` location holds it (`<at>"<name>"` → `<at>"(#666)"`): every other
 * voice-name literal, and every other supplier word, stays for hits().
 */
export function maskPayloadExemption(text, entry) {
  if (entry?.kind !== "payload" || !entry.at) throw new Error("maskPayloadExemption: a payload entry with a location");
  const names = SUPPLIER_VOICE_NAMES.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const at = entry.at.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`${at}"(?:${names})"`, "g"), `${entry.at}"(#666)"`);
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
export const PATTERN = new RegExp(
  `${[...INSTRUCTION_MARKERS, ...ADMIN_ONLY_MARKERS].map(escapeRe).join("|")}|${supplierAlternatives.join("|")}|\\b(?:${MODEL_IDS.join("|")})|\\b(?:${TOOL_NAMES.join("|")})\\b`,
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
export const rscHits = (text, { exempt = payloadVoiceNamesExempt() } = {}) => payloadOnly(baseHits(text), "rsc ", exempt);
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
export const hits = (text) => {
  const out = baseHits(text);
  for (const [k, ctx] of inlinePayloadHits(text)) out.set(k, ctx);
  return out;
};
const baseHits = (text) => {
  const out = new Map();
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
//     rendered root carries ENGINE_DISPLAY_ROOT_ATTR), and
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
 * Rendered HTML minus the engine select's own subtree(s) (the element that
 * carries ENGINE_DISPLAY_ROOT_ATTR, to its matching close tag), when
 * `component` is the engine select; else the HTML unchanged. Run hits() on it.
 */
/** @type {(html: string, opts?: { component?: string | null }) => string} */
export const outsideEngineSelect = (html, { component = null } = {}) => {
  if (component !== ENGINE_DISPLAY_COMPONENT) return html;
  let rest = html;
  let out = "";
  for (;;) {
    const at = rest.search(new RegExp(`<([a-zA-Z][a-zA-Z0-9-]*)\\b[^>]*\\s${ENGINE_DISPLAY_ROOT_ATTR}(?:=|[\\s>/])`));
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
