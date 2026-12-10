// What a tenant's browser must never receive (scripts/check-tenant-bundle.mjs):
//   - supplier names (Voice brick rule);
//   - the technical names of the agent's tools (Tools brick rule: tenants
//     see capabilities in plain words; the names are admin-only, in the
//     admin response only);
//   - the agent's instructions (marker phrases), e.g. the landing demo's
//     prompt, which the server sets on the session (lib/demo-session.ts).
// Also run on the public pages by scripts/check-public-bundle.mjs.
// Pure, so scripts/tests/tenant-bundle-match.test.ts can probe it.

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
// The legal notices' hosting statement (content/site-hosting.ts, vox's draft
// verbatim; VP decision 10/12: the aitamara.com legal notice states its host
// as vox's does). A legal notice must name the host, so these EXACT phrases
// (no apostrophe or quote in them, so HTML and RSC escaping leave them
// intact) are the one exception for a supplier word on a public page: a
// match inside one of them is skipped; the same word anywhere else is still
// a hit. scripts/tests/legal-publisher.test.ts keeps each phrase inside the
// hosting sentence it exempts.
export const ALLOWED_HOSTING_PHRASES = [
  "sont hébergés par Railway Corporation, sur des serveurs situés dans",
  "are hosted by Railway Corporation, on servers located in the European Union",
];
/** Is the match at [index, index + length) inside an allowed hosting phrase? */
export const inAllowedHostingPhrase = (text, index, length) =>
  ALLOWED_HOSTING_PHRASES.some((phrase) => {
    for (let at = text.indexOf(phrase, Math.max(0, index - phrase.length)); at !== -1 && at <= index; at = text.indexOf(phrase, at + 1))
      if (index + length <= at + phrase.length) return true;
    return false;
  });
export const hits = (text) => {
  const out = new Map();
  for (const m of text.matchAll(PATTERN)) {
    if (inAllowedHostingPhrase(text, m.index, m[0].length)) continue;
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
