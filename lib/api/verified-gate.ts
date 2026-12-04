// The verified gate's refusal (pure: no session, no database, safe to import
// from injected-deps handlers and from the client).
//
// An account whose e-mail is not verified yet (a credentials sign-up before
// its code) may sign in, read its pages' data and verify itself, but no API
// route WRITES on its behalf (no number bought, no connector, no payment, no
// campaign, no setting saved). ONE refusal, the same everywhere:
// 403 { error: "email_unverified" }; the client sends the user to
// /verify-email on it (lib/email-unverified-client.ts).
//
// Where the check runs: lib/api/auth-guards.ts requireSession(req) and
// resolveTargetUserId(req) on every write method (a new write route behind
// those gates inherits it), and verifiedWriteGate() for the few routes with
// their own session read. lib/api/write-route-table.ts lists every write
// route as gated or allow-listed; scripts/tests/verified-gate-routes.test.ts
// proves it route by route.
import { NextResponse } from "next/server";

import { EMAIL_UNVERIFIED } from "@/lib/api/unverified-code";

export { EMAIL_UNVERIFIED };

/** The one refusal: 403 { error: "email_unverified" }. */
export function emailUnverifiedResponse(): NextResponse {
  return NextResponse.json({ error: EMAIL_UNVERIFIED }, { status: 403 });
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** POST / PUT / PATCH / DELETE (anything but a read). */
export function isWriteMethod(method: string): boolean {
  return !READ_METHODS.has(method.toUpperCase());
}
