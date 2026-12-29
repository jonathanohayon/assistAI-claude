// Safe errors on the wire (W1): the fixed codes a tenant-facing route sends
// instead of an exception or an upstream body, and the message keys the
// screens show for them. Import-free policy module: the client components
// (wizard, calendar table, Google notice) and the server (lib/api/safe-error.ts,
// the events route) read the same list.
//
// The sentences live in messages/{fr,en,he}.json under SAFE_ERRORS_NAMESPACE,
// one key per code (key = code). scripts/tests/safe-errors-copy.test.ts pins
// that every key exists in every locale and that no "[COPY PENDING]" ships.

/** Codes a route may put in `{ error: <code> }`. */
export const SAFE_ERROR_CODES = [
  // Generic fallback: any unexpected failure (also onboarding/profile, a DB failure).
  "internal",
  // Sign-up wizard, number step: the number could not be reserved (provision).
  "number_unavailable",
  // Sign-up wizard, number search: the list of numbers could not load (search).
  "number_search_failed",
  // Sign-up wizard, search and provision: no number can be bought in this country yet (409).
  "country_not_open",
  // Dashboard calendar table: Google Calendar did not answer (PUT / DELETE).
  "calendar_unavailable",
] as const;
export type SafeErrorCode = (typeof SAFE_ERROR_CODES)[number];

/**
 * Fixed codes some routes already sent before W1 and keep for their readers
 * (W2): each reader shows its OWN fixed text for any failure, so they carry
 * no SafeErrors sentence. Only the `detail` that used to travel beside them
 * is gone from the wire.
 *   dial_failed  → campaigns/[id]/test-call (campaign-launch.tsx: testCallError)
 *   parse_failed → campaigns/[id]/import (contacts-import-step.tsx: createError)
 *   scan_error   → campaigns/learn (KnowledgeBrick.tsx: its error flag)
 *   deletion_undone → an account's deletion the database undid: nothing was
 *                     deleted (delete-account-section.tsx, vox delete-account-client.ts)
 */
export const ROUTE_ERROR_CODES = ["dial_failed", "parse_failed", "scan_error", "deletion_undone"] as const;
export type RouteErrorCode = (typeof ROUTE_ERROR_CODES)[number];

/** Any fixed code a route may put in `{ error: <code> }` through lib/api/safe-error.ts. */
export type WireErrorCode = SafeErrorCode | RouteErrorCode;

/** Screen-only keys (no wire code): the console line and the Google notice. */
export const CONSOLE_INTERNAL_KEY = "console_internal";
export const GOOGLE_CONNECT_FAILED_KEY = "google_connect_failed";

export const SAFE_ERRORS_NAMESPACE = "SafeErrors";

/** Every key the namespace must hold, in every locale. */
export const SAFE_ERROR_MESSAGE_KEYS = [...SAFE_ERROR_CODES, CONSOLE_INTERNAL_KEY, GOOGLE_CONNECT_FAILED_KEY] as const;

/** The French console sentence: the events route's fallback when translations fail. */
export const CONSOLE_INTERNAL_FR = "Erreur interne (détail réservé à l'administration)";

export function isSafeErrorCode(v: unknown): v is SafeErrorCode {
  return typeof v === "string" && (SAFE_ERROR_CODES as readonly string[]).includes(v);
}

/**
 * The message key a screen shows for a failed response body: its `error`
 * when that is one of our codes, else `fallback`. Never returns anything
 * built from the body's text, so a raw upstream message can't reach a screen.
 */
export function safeErrorKey(body: unknown, fallback: SafeErrorCode = "internal"): SafeErrorCode {
  const code = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  return isSafeErrorCode(code) ? code : fallback;
}
