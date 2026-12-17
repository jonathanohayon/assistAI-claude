// The supplier / tool words an OWNER must never read, at RUNTIME (the owner's
// event messages: lib/engine-visibility.ts eventsForViewer's fail-closed net).
// A copy of the build-time matcher's lists (scripts/tenant-bundle-match.mjs
// SUPPLIERS, SUPPLIER_GUARDS, SUPPLIER_DOMAINS, MODEL_IDS, TOOL_NAMES): lib/
// never imports from scripts/, and scripts/tests/supplier-words.test.ts pins
// every list EQUAL to its original, so the two cannot drift. Import-free.

export const SUPPLIER_WORDS = [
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
] as const;
/** Per-word lookahead guards ("cartesian" is not the supplier). */
export const SUPPLIER_WORD_GUARDS: Readonly<Record<string, string>> = { cartesia: "(?!n)" };
export const SUPPLIER_WORD_DOMAINS = ["x.ai"] as const;
export const SUPPLIER_MODEL_IDS = ["gpt-[0-9a-z]"] as const;
/** The agent's technical tool names (admin-only, like the build check's list). */
export const SUPPLIER_TOOL_NAMES = [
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
] as const;

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SUPPLIER_RE = new RegExp(
  [
    SUPPLIER_WORDS.map((w) => w + (SUPPLIER_WORD_GUARDS[w] ?? "")).join("|"),
    SUPPLIER_WORD_DOMAINS.map(escapeRe).join("|"),
    `\\b(?:${SUPPLIER_MODEL_IDS.join("|")})`,
    `\\b(?:${SUPPLIER_TOOL_NAMES.join("|")})\\b`,
  ].join("|"),
  "i",
);

/** True when `text` holds a supplier word, domain, model id or tool name (case-insensitive, anywhere). */
export function hasSupplierWord(text: string): boolean {
  return SUPPLIER_RE.test(text);
}

/** True when `text` is, as a whole, a snake_case code (an event name, a reason code). */
export function isSnakeCaseCode(text: string): boolean {
  return /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(text.trim());
}
