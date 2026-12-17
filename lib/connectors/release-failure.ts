// A number-release failure (Twilio release / LiveKit trunk removal),
// classified AT THE SOURCE into a fixed `outcome`. Import-free: the release
// paths of lib/connectors/number-claims.ts store it in the
// connector_number_release_failed event instead of the provider's text.
//
//   not_found       the provider answered 404 / Twirp "not_found"
//   permission      401 / 403 / Twirp "unauthenticated" / "permission_denied"
//   rate_limited    429 / Twirp "resource_exhausted"
//   network         no answer: a socket code (reset, timeout, DNS), an
//                   aborted / timed-out fetch, Twirp "unavailable" /
//                   "deadline_exceeded"
//   provider_error  everything else (incl. a non-provider error)
//
// Read ONLY from the error's structure: its numeric `status` (Twilio:
// lib/twilio-numbers.ts releaseNumber attaches it; LiveKit: TwirpError), the
// Twirp `code`, the socket `code` / `cause.code`, the error `name`. NEVER from
// the message text (it is free text and may quote anything).

export const RELEASE_FAILURE_OUTCOMES = ["not_found", "permission", "rate_limited", "network", "provider_error"] as const;
export type ReleaseFailureOutcome = (typeof RELEASE_FAILURE_OUTCOMES)[number];

const NETWORK_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ESOCKETTIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT"]);
const NETWORK_NAMES = new Set(["AbortError", "TimeoutError"]);

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" ? (v as Obj) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export function classifyReleaseFailure(error: unknown): ReleaseFailureOutcome {
  const e = obj(error);
  if (!e) return "provider_error";
  const code = str(e.code);
  const causeCode = str(obj(e.cause)?.code);
  if ((code && NETWORK_CODES.has(code)) || (causeCode && NETWORK_CODES.has(causeCode))) return "network";
  const name = str(e.name);
  if (name && NETWORK_NAMES.has(name)) return "network";
  if (code === "unavailable" || code === "deadline_exceeded") return "network";

  const status = typeof e.status === "number" ? e.status : undefined;
  if (status === 404 || code === "not_found") return "not_found";
  if (status === 401 || status === 403 || code === "unauthenticated" || code === "permission_denied") return "permission";
  if (status === 429 || code === "resource_exhausted") return "rate_limited";
  return "provider_error";
}

/**
 * An error's CLASS name for a server log line ("TypeError", "DrizzleQueryError"),
 * never its message or stack (free text: it may quote a number, an address,
 * a URL or the supplier). Anything that is not an Error, or a name that is
 * not a plain identifier, is "unknown".
 */
export function errorClassName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(error.name) ? error.name : "unknown";
}
