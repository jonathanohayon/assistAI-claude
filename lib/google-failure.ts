// A Google API failure, classified AT THE SOURCE into a fixed `outcome` (W2 c).
// Import-free: the writers (calls/end, orders/record, the sync cron, the
// reminders cron, lib/sync-tenant.ts) store it in the event's metadata, and
// the tenant console (lib/console-theirs-events.ts) allow-lists it.
//
// "theirs" (the customer's own setup; the tenant console shows the outcome):
//   sheet_not_found     their sheet was deleted / the id points nowhere
//   calendar_not_found  their calendar was deleted / the id points nowhere
//   permission_denied   their sheet / calendar is not shared with the account
// "ours" (the tenant sees the fixed internal sentence, the admin the raw row):
//   quota               a rate / quota limit (our project's)
//   token               our access to the account: refresh token dead / 401
//   network             no answer (reset, timeout, DNS)
//   unknown             everything else, incl. any non-Google error and the
//                       API being disabled in OUR project
//
// Read ONLY from the error's structure: the HTTP status, the JSON error
// `status` / `errors[].reason` / `details[].reason`, the token endpoint's
// `error` code, the socket error `code`. NEVER from the message text (it is
// free text and may say anything).

export const GOOGLE_THEIRS_OUTCOMES = ["sheet_not_found", "calendar_not_found", "permission_denied"] as const;
export const GOOGLE_OURS_OUTCOMES = ["quota", "token", "network", "unknown"] as const;
export type GoogleOutcome = (typeof GOOGLE_THEIRS_OUTCOMES)[number] | (typeof GOOGLE_OURS_OUTCOMES)[number];

/** What the failing call was reading / writing: decides which "not found" it is. */
export type GoogleResource = "sheet" | "calendar";

const NETWORK_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ESOCKETTIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"]);
const QUOTA_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded", "RATE_LIMIT_EXCEEDED", "RESOURCE_EXHAUSTED"]);
/** The API is off / misconfigured in OUR Google Cloud project: ours. */
const OUR_PROJECT_REASONS = new Set(["accessNotConfigured", "SERVICE_DISABLED", "API_KEY_INVALID", "CONSUMER_INVALID", "projectNotLinked"]);
const PERMISSION_REASONS = new Set(["forbidden", "insufficientPermissions", "requiredAccessLevel", "ACCESS_TOKEN_SCOPE_INSUFFICIENT", "PERMISSION_DENIED"]);
const NOT_FOUND_REASONS = new Set(["notFound", "NOT_FOUND"]);

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" ? (v as Obj) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Every structured reason / status code the error carries (never its message). */
function reasonsOf(data: Obj | undefined): { status?: string; reasons: string[]; tokenError?: string } {
  const reasons: string[] = [];
  // Token endpoint shape: { error: "invalid_grant", error_description: "…" }.
  const tokenError = str(data?.error);
  const err = obj(data?.error);
  const status = str(err?.status);
  if (Array.isArray(err?.errors)) for (const e of err.errors) { const r = str(obj(e)?.reason); if (r) reasons.push(r); }
  if (Array.isArray(err?.details)) for (const d of err.details) { const r = str(obj(d)?.reason); if (r) reasons.push(r); }
  return { status, reasons, tokenError };
}

/**
 * The outcome of a failed Google call. `resource` says what was addressed
 * (a 404 on a sheet is sheet_not_found, on a calendar calendar_not_found).
 * Anything that is not a recognisable Google API error is "unknown" (ours).
 */
export function classifyGoogleFailure(error: unknown, resource: GoogleResource): GoogleOutcome {
  const e = obj(error);
  if (!e) return "unknown";
  const code = str(e.code);
  if (code && NETWORK_CODES.has(code)) return "network";
  const cause = obj(e.cause);
  const causeCode = str(cause?.code);
  if (causeCode && NETWORK_CODES.has(causeCode)) return "network";

  const response = obj(e.response);
  const httpStatus = typeof response?.status === "number" ? response.status : undefined;
  if (httpStatus === undefined) return "unknown";
  const { status, reasons, tokenError } = reasonsOf(obj(response?.data));
  const all = new Set([...(status ? [status] : []), ...reasons]);
  const any = (set: Set<string>) => [...all].some((r) => set.has(r));

  if (tokenError === "invalid_grant" || tokenError === "invalid_client" || tokenError === "unauthorized_client") return "token";
  if (httpStatus === 401 || all.has("UNAUTHENTICATED") || all.has("authError")) return "token";
  if (httpStatus === 429 || any(QUOTA_REASONS)) return "quota";
  if (any(OUR_PROJECT_REASONS)) return "unknown";
  if (httpStatus === 404 || any(NOT_FOUND_REASONS)) return resource === "sheet" ? "sheet_not_found" : "calendar_not_found";
  if (httpStatus === 403 || any(PERMISSION_REASONS)) return "permission_denied";
  return "unknown";
}

/**
 * Google's reason words an admin may read beside the outcome: a FIXED list. A
 * word that is not here is stored as "other", never as it came.
 */
export const KNOWN_GOOGLE_REASONS: ReadonlySet<string> = new Set([
  ...NETWORK_CODES,
  ...QUOTA_REASONS,
  ...OUR_PROJECT_REASONS,
  ...PERMISSION_REASONS,
  ...NOT_FOUND_REASONS,
  ...["invalid_grant", "invalid_client", "unauthorized_client", "UNAUTHENTICATED", "authError"],
  ...["badRequest", "invalid", "required", "INVALID_ARGUMENT", "failedPrecondition", "FAILED_PRECONDITION", "conflict", "deleted", "ABORTED"],
  ...["backendError", "internalError", "INTERNAL", "UNAVAILABLE", "DEADLINE_EXCEEDED"],
]);

/** The error classes an admin may read when the failure is not Google's. */
const KNOWN_ERROR_CLASSES = new Set(["TypeError", "RangeError", "SyntaxError", "ReferenceError"]);
/** A Postgres code: five characters, the first two one of its error classes. */
const DATABASE_CODE = /^(?:0[01238ABFLPZ9]|10|2[0-8BDF]|3[489BDF]|4[024]|5[34578]|72|F0|HV|P0|XX)[A-Z0-9]{3}$/;

/**
 * What a failure that says nothing of Google's is: the database's code or the
 * error's class, on the error or its cause, only as listed above; else "other".
 */
function errorKind(error: unknown): string {
  const levels = [obj(error), obj(obj(error)?.cause)];
  const code = levels.map((l) => str(l?.code)).find((c) => c !== undefined && DATABASE_CODE.test(c));
  return code ?? levels.map((l) => str(l?.name)).find((n) => n !== undefined && KNOWN_ERROR_CLASSES.has(n)) ?? "other";
}

export type GoogleFailureFacts = { outcome: GoogleOutcome; googleStatus?: number; googleReason?: string; errorKind?: string };

/**
 * What an event keeps of a failed Google call: the outcome, the HTTP status
 * (a number) and Google's reason word when it is a known one ("other" when it
 * is not; absent when there is none). The most precise known word wins: a
 * listed reason, then the token endpoint's, then the general status. With
 * neither a status nor a word (a bug of ours, the database): `errorKind`.
 */
export function googleFailureFacts(error: unknown, resource: GoogleResource): GoogleFailureFacts {
  const e = obj(error);
  const response = obj(e?.response);
  const httpStatus = response?.status;
  const { status, reasons, tokenError } = reasonsOf(obj(response?.data));
  const words = [str(e?.code), str(obj(e?.cause)?.code)].filter((w) => w !== undefined && NETWORK_CODES.has(w));
  words.push(...reasons, tokenError, status);
  const said = words.filter((w): w is string => Boolean(w));
  const known = said.find((w) => KNOWN_GOOGLE_REASONS.has(w));
  const isStatus = typeof httpStatus === "number" && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599;
  return {
    outcome: classifyGoogleFailure(error, resource),
    ...(isStatus ? { googleStatus: httpStatus } : {}),
    ...(!isStatus && said.length === 0 ? { errorKind: errorKind(error) } : {}),
    ...(said.length > 0 ? { googleReason: known ?? "other" } : {}),
  };
}

/** The same facts in one line: "unknown (403 accessNotConfigured)". */
export function googleFailureLine({ outcome, googleStatus, googleReason, errorKind: kind }: GoogleFailureFacts): string {
  const more = [googleStatus, googleReason, kind].filter((v) => v !== undefined).join(" ");
  return more ? `${outcome} (${more})` : outcome;
}

/** The outcomes the tenant console shows (the customer's side). */
export function isTheirsGoogleOutcome(v: unknown): v is (typeof GOOGLE_THEIRS_OUTCOMES)[number] {
  return typeof v === "string" && (GOOGLE_THEIRS_OUTCOMES as readonly string[]).includes(v);
}
