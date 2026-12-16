// Pure rules for the dashboard live-test token (POST /api/live-test/token and
// its deprecated alias). No I/O.
//
// Each live test costs model minutes and its post-call recap feeds the owner's
// WhatsApp, so minting is rate-limited with the shared DB limiter
// (lib/rate-limit-db.ts, bucket LIVE_TEST_BUCKET), counted before the token is
// signed:
//   - per account = the tenant the token is FOR (the ?asUserId target when an
//     admin tests a tenant's agent). Admin mints count in that tenant's bucket
//     with the same limit: no admin branch, and even an admin session cannot
//     mint unbounded live tests.
//   - a global ceiling across all accounts.

/** Shared limiter bucket (lib/rate-limit-db.ts). */
export const LIVE_TEST_BUCKET = "live_test";
/** Max tokens per account in a rolling hour (the 21st gets 429 scope "account"). */
export const LIVE_TEST_PER_ACCOUNT_LIMIT = 20;
/** Max tokens across ALL accounts in a rolling hour (429 scope "global"). */
export const LIVE_TEST_GLOBAL_LIMIT = 200;
/** Rolling window for both limits. */
export const LIVE_TEST_WINDOW_MS = 60 * 60_000;

/**
 * Every error string this route may return. "Unauthorized" / "Forbidden" are
 * kept byte-for-byte from before the limit (the browser only shows the status).
 */
export const LIVE_TEST_ERRORS = ["Unauthorized", "Forbidden", "not_configured", "rate_limited", "unavailable"] as const;
/**
 * The reception draft test's refusals (#765): neutral codes only, and their
 * `fields` reduced to schema PATHS (no message text), so no response can
 * carry a supplier word or a free-text message.
 */
export const LIVE_TEST_DRAFT_ERRORS = ["invalid_voice_config", "admin_only", "not_testable"] as const;
export type LiveTestDraftError = (typeof LIVE_TEST_DRAFT_ERRORS)[number];
/** A field path: our schema keys only (e.g. "voice.voiceId", "profile"). */
const FIELD_PATH = /^(voice|profile)(\.[A-Za-z][A-Za-z0-9_]*)*$/;
/** « voice.voiceId: not supported by this model » → "voice.voiceId"; anything not a path → dropped. */
export function draftFieldPaths(fields: unknown): string[] {
  if (!Array.isArray(fields)) return [];
  const paths = fields
    .filter((f): f is string => typeof f === "string")
    .map((f) => f.split(":")[0].trim())
    .filter((f) => FIELD_PATH.test(f));
  return [...new Set(paths)];
}
/** A refusal body from the save gate → a listed code (else invalid_voice_config) + paths only. */
export function draftRefusal(body: unknown): { error: LiveTestDraftError; fields: string[] } {
  const b = (body && typeof body === "object" ? body : {}) as { error?: unknown; fields?: unknown };
  const error = (LIVE_TEST_DRAFT_ERRORS as readonly unknown[]).includes(b.error) ? (b.error as LiveTestDraftError) : "invalid_voice_config";
  return { error, fields: draftFieldPaths(b.fields) };
}
export type LiveTestError = (typeof LIVE_TEST_ERRORS)[number];

// ── The vox microphone test (POST /api/vox/mic-session, voice module M4) ──
// One session = up to 2 minutes of a real call on the account's model
// minutes. Same shared DB limiter (rolling windows), its own buckets. The
// VP's numbers (07/12, constants here, no env): 5 per account per hour,
// 10 per account per day, 100 across all accounts per hour. A global cap
// hit writes an event (voice_test_global_cap), no alert e-mail.

/** Hourly bucket of the microphone test. */
export const VOICE_TEST_BUCKET = "voice_test";
export const VOICE_TEST_PER_ACCOUNT_LIMIT = 5;
export const VOICE_TEST_GLOBAL_LIMIT = 100;
export const VOICE_TEST_WINDOW_MS = 60 * 60_000;
/** Daily bucket of the microphone test (the design's "10 sessions per account per day"). */
export const VOICE_TEST_DAY_BUCKET = "voice_test_day";
export const VOICE_TEST_DAY_PER_ACCOUNT_LIMIT = 10;
/** Bounds the daily ledger's size only; the real ceiling is the hourly global. */
export const VOICE_TEST_DAY_GLOBAL_LIMIT = 2400;
export const VOICE_TEST_DAY_WINDOW_MS = 24 * 60 * 60_000;

/** The session ends by itself at 2:00 (the worker's timer, the design). */
export const VOICE_TEST_MAX_SECONDS = 120;
/** The margin to JOIN a voice_test room, on top of the session's cap. */
export const VOICE_TEST_JOIN_MARGIN_SEC = 30;
/** The room token's life: the session plus a small margin to join (reception's is 15 min). */
export const VOICE_TEST_TOKEN_TTL_SEC = VOICE_TEST_MAX_SECONDS + VOICE_TEST_JOIN_MARGIN_SEC;

/**
 * The voice_test metadata's `scope` for the receptionist's DRAFT voice test
 * (lib/live-test/reception-draft.ts). A CLOSED enum shared with the worker:
 * it forwards it inside the `voiceTest` param and applies the account's cap.
 */
export const RECEPTION_DRAFT_SCOPE = "reception";

/** The metadata source (inside the signed LiveKit token) the worker honours: a calls row marked is_test (minutes and cost counted; out of lists, recaps, transcripts). */
export const VOICE_TEST_SOURCE = "voice_test";

/** Every error string POST /api/vox/mic-session may return (neutral, no supplier name). */
export const VOICE_TEST_ERRORS = [
  "Unauthorized",
  "not_found",
  "invalid_body",
  "invalid_profile",
  "connector_off",
  "not_testable",
  "not_configured",
  "rate_limited",
  "unavailable",
] as const;
export type VoiceTestError = (typeof VOICE_TEST_ERRORS)[number];
