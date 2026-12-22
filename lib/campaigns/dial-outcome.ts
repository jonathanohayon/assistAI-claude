// What a FAILED attempt to place a call tells us: was the call certainly not
// placed, or do we not know? Pure (no SDK import), so the dispatcher and the
// tests share the rule.
//
// The call is placed by ONE network request (createSipParticipant,
// lib/campaigns/dial.ts). The LiveKit client (livekit-server-sdk 2.15.3,
// dist/TwirpRPC.js) can fail in two ways:
//   - the server ANSWERED with an error: `if (!response.ok) { … throw new
//     TwirpError(response.statusText, errorMessage, response.status,
//     errorCode, metadata) }`: an Error carrying a numeric `status`;
//   - no usable answer: `init.signal = AbortSignal.timeout(timeout * 1e3)`
//     then `await fetch(url, init)`: the timeout, a dropped connection or an
//     unreadable body reject with a plain error, with no `status`.
// Only the first kind can be a clear refusal, and not all of it: the Twirp
// spec maps `deadline_exceeded` and `canceled` to HTTP 408 and says of the
// former "this error may be returned even if the operation has completed
// successfully (timeout)" (https://twitchtv.github.io/twirp/docs/spec_v7.html),
// and a 5xx says nothing about how far the request went.
//
// So: a 4xx answer other than 408, with no SIP status attached, is a clear
// refusal (the request was rejected: bad argument, unknown trunk, no
// permission, quota). EVERYTHING else is unknown: the phone may be ringing.

const UNKNOWN = "unknown" as const;

/** The request that places the call was sent and its outcome is not known. */
export class DialOutcomeUnknownError extends Error {
  readonly dialOutcome = UNKNOWN;
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "dial outcome unknown", { cause });
    this.name = "DialOutcomeUnknownError";
  }
}

/** Structural on purpose: an error marked `dialOutcome: "unknown"`, whoever threw it. */
export function isDialOutcomeUnknown(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { dialOutcome?: unknown }).dialOutcome === UNKNOWN;
}

const TIMEOUT_CODES = new Set(["deadline_exceeded", "canceled"]);
const SIP_STATUS_KEYS = ["sip_status_code", "sipStatusCode", "sip_status", "sipStatus"];

/**
 * Pure: true only when the error thrown by the request that places the call
 * proves the call was NOT placed. When in doubt, false.
 */
export function isClearDialRefusal(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const { status, code, metadata } = e as { status?: unknown; code?: unknown; metadata?: unknown };
  if (typeof status !== "number" || !Number.isInteger(status)) return false;
  if (status < 400 || status > 499 || status === 408) return false;
  if (typeof code === "string" && TIMEOUT_CODES.has(code)) return false;
  // A SIP status means the call attempt reached the carrier.
  if (typeof metadata === "object" && metadata !== null && SIP_STATUS_KEYS.some((k) => k in metadata)) return false;
  return true;
}
