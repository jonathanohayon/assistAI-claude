// GET /api/onboarding/google/start, with its I/O injected (SITE4).
//
// The Google Calendar OAuth is RECEPTION-ONLY: vox has no calendar (VP's
// decision), and leads has none yet. An account of another site is refused
// with 403 calendar_not_available BEFORE any redirect to Google, so no
// per-site calendar redirect URI exists (the one registered in the Google
// Console stays today's, byte-identical).

import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";

import { resolveSite, type HeaderBag, type SiteEnv } from "@/lib/site-resolve";
import type { Site } from "@/lib/sites";

/** The sites whose accounts may connect a Google Calendar. */
export function calendarAvailableForSite(site: Site): boolean {
  return site === "reception";
}

/**
 * GET /api/onboarding/google/callback on a site without a calendar (vox,
 * leads): the request's site (resolveSite: the real Host or the vox relay)
 * is checked FIRST, before the session, any token exchange and any redirect
 * (the callback's redirects are built from the request host, which would
 * land a vox visitor on a reception page). → a bare 404; null on reception.
 */
export function calendarCallbackRefusal(headers: HeaderBag, env: SiteEnv = process.env): NextResponse | null {
  if (calendarAvailableForSite(resolveSite(headers, env).site)) return null;
  return NextResponse.json({ error: "not_found" }, { status: 404 });
}

export const GOOGLE_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
];

export type GoogleStartDeps = {
  /** The session (requireSession): a userId, or the response to return as is. */
  session(): Promise<{ ok: true; userId: string } | { ok: false; response: NextResponse }>;
  /** users.site of the account (null = no row). */
  siteOf(userId: string): Promise<Site | null>;
  /** The Google consent URL for `state` (lib/google.ts getOAuthClient().generateAuthUrl). */
  authUrl(state: string): string;
  nonce?: () => string;
};

// Safe return path: internal only (starts with "/" but not "//" nor "/\\"),
// so the returnTo param cannot be an open redirect.
function safeReturnTo(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return "/onboarding";
  }
  return raw;
}

export async function handleGoogleOAuthStart(returnToParam: string | null, deps: GoogleStartDeps): Promise<NextResponse> {
  const guard = await deps.session();
  if (!guard.ok) return guard.response;

  const site = await deps.siteOf(guard.userId);
  if (!site || !calendarAvailableForSite(site)) {
    return NextResponse.json({ error: "calendar_not_available" }, { status: 403 });
  }

  const returnTo = safeReturnTo(returnToParam);
  // Random state seeded with the user id. The callback verifies the seed
  // matches by base64-encoding the userId and comparing.
  const nonce = deps.nonce ? deps.nonce() : randomBytes(8).toString("hex");
  const state = Buffer.from(JSON.stringify({ uid: guard.userId, n: nonce, rt: returnTo })).toString("base64url");
  return NextResponse.redirect(deps.authUrl(state));
}
