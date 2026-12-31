// The answers every route of the internal call-centres API shares.
// All of them are no-store.

import { NextResponse } from "next/server";

const NO_STORE = { "Cache-Control": "no-store" };
/** Retry-After of a 429 whose handler gives no delay. */
const DEFAULT_RETRY_AFTER_SEC = 60;

export function answer(body: Record<string, unknown>, status = 200, headers: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/** The caller is not known: an empty 404, whatever the reason. */
export const notFound = () => new NextResponse(null, { status: 404, headers: NO_STORE });
/** The caller is known, what it asks for is not there. */
export const nothingThere = () => answer({ error: "not_found" }, 404);
export const invalidRequest = () => answer({ error: "invalid_request" }, 400);
export const invalidCredentials = () => answer({ error: "invalid_credentials" }, 401);
export const signedOut = () => answer({ error: "signed_out" }, 401);
export const accountChangedAnswer = () => answer({ error: "account_changed" }, 409);
export const rateLimited = (retryAfterSec = DEFAULT_RETRY_AFTER_SEC) =>
  answer({ error: "rate_limited" }, 429, { "Retry-After": String(retryAfterSec) });
export const unavailable = () => answer({ error: "unavailable" }, 503);

/** The answer to a shared handler's refusal, or null when it accepted. */
export function refusalOf(r: { status: number; body: Record<string, unknown>; retryAfterSec?: number }): NextResponse | null {
  if (r.status === 200) return null;
  return r.status === 429 ? rateLimited(r.retryAfterSec) : answer({ error: r.body.error }, r.status);
}
