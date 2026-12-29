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

import { ownerRefusal } from "@/lib/api/refusal";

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
export const LIVE_TEST_ERRORS = ["Unauthorized", "Forbidden", "not_configured", "rate_limited", "unavailable", "managed_in_app", "opening_unavailable"] as const;
/**
 * The reception draft test's refusals (#765): neutral codes only, and their
 * `fields` reduced to NEUTRAL field ids by the shared builder
 * (lib/api/refusal.ts): no message text, no supplier-named path.
 */
export const LIVE_TEST_DRAFT_ERRORS = ["invalid_voice_config", "admin_only", "not_testable"] as const;
export type LiveTestDraftError = (typeof LIVE_TEST_DRAFT_ERRORS)[number];
/** A refusal body from the save gate → a listed neutral code + neutral field ids (the shared builder, tenant audience). */
export function draftRefusal(body: unknown): { error: LiveTestDraftError; fields: string[] } {
  const b = (body && typeof body === "object" ? body : {}) as { error?: unknown; fields?: unknown };
  const error = (LIVE_TEST_DRAFT_ERRORS as readonly unknown[]).includes(b.error) ? (b.error as LiveTestDraftError) : "invalid_voice_config";
  return { ...ownerRefusal(error, b.fields, "tenant"), error };
}
export type LiveTestError = (typeof LIVE_TEST_ERRORS)[number];

/**
 * Both browser tests' 403 when the account's calls are refused
 * (lib/live-test/account-gate.ts): fixed codes, nothing counted or signed.
 */
export const TEST_ACCOUNT_ERRORS = ["trial_ended", "trial_not_started", "subscription_expired"] as const;
export type TestAccountError = (typeof TEST_ACCOUNT_ERRORS)[number];

// ── The vox microphone test (POST /api/vox/mic-session, voice module M4) ──
// One session = up to 2 minutes of a real call on the account's model
// minutes. Same shared DB limiter (rolling windows), its own buckets. The
// VP's numbers (22/12, constants here, no env): 15 per account per hour,
// 40 per account per day, 100 across all accounts per hour. A refusal writes
// an event with the limit reached (an account's: voice_test_limit_reached;
// a global cap: voice_test_global_cap), no alert e-mail.

/** Hourly bucket of the microphone test. */
export const VOICE_TEST_BUCKET = "voice_test";
export const VOICE_TEST_PER_ACCOUNT_LIMIT = 15;
export const VOICE_TEST_GLOBAL_LIMIT = 100;
export const VOICE_TEST_WINDOW_MS = 60 * 60_000;
/** Daily bucket of the microphone test: a rolling 24 h, not midnight to midnight. */
export const VOICE_TEST_DAY_BUCKET = "voice_test_day";
export const VOICE_TEST_DAY_PER_ACCOUNT_LIMIT = 40;
/** Bounds the daily ledger's size only; the real ceiling is the hourly global. */
export const VOICE_TEST_DAY_GLOBAL_LIMIT = 2400;
export const VOICE_TEST_DAY_WINDOW_MS = 24 * 60 * 60_000;

/** Which limit refused a microphone test: the 429's `limit` and the refusal event's. */
export type VoiceTestLimitName = "hour" | "day" | "agent" | "global";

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
  ...TEST_ACCOUNT_ERRORS,
] as const;
export type VoiceTestError = (typeof VOICE_TEST_ERRORS)[number];
