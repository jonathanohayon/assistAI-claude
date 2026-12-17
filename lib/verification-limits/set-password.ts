// POST /api/auth/set-password { setup, password, timeZone? } — the sign-up's PASSWORD
// STEP, the handler with every I/O injected (deps.ts wires the real ones).
// No session needed; the site is the request's (currentSite), never the body.
//
//   200 { ok: true, next }                    the setup of an unverified account
//                                             of this site: in ONE transaction
//                                             the setup is consumed, the password
//                                             set, the account VERIFIED and reset
//                                             to its sign-up seed (trial clock from
//                                             now; lib/auth/signup-setup.ts); then
//                                             the session cookie (the internal 60 s
//                                             token, lib/auth/signup-session.ts).
//                                             `next`: a same-origin PATH chosen by
//                                             the server (signupNextPath).
//   400 { ok: false, error: "too_short" }     under MIN_PASSWORD_LENGTH
//   400 { ok: false, error: "invalid_setup" } ONE generic error: malformed,
//                                             unknown, used, expired, another
//                                             site's, an account already verified
//   429 { ok: false, error: "rate_limited" } + Retry-After
//                                             20/h per client IP, 300/h in total,
//                                             or the limiter is down (fail closed)

import { voxHref } from "@/components/vox/routes";
import { checkNewPassword } from "@/lib/auth/password-rules";
import { voxSignInLocale } from "@/lib/auth/sign-in-path";
import type { LogEvent } from "@/lib/logger";
import { LEADS_ONBOARDING_NEXT } from "@/lib/onboarding-site";
import { clientIp } from "@/lib/rate-limit";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import type { Site } from "@/lib/sites";
import {
  GLOBAL_ACCOUNT_ID,
  HOUR_MS,
  limiterKey,
  SET_PASSWORD_GLOBAL_PER_HOUR,
  SET_PASSWORD_IP_BUCKET,
  SET_PASSWORD_PER_IP_PER_HOUR,
  type VerificationError,
} from "@/lib/verification-limits/policy";
import type { HandlerResponse } from "@/lib/verification-limits/resend";

/** Where a newly verified account goes: a same-origin path, per site. */
export function signupNextPath(site: Site, locale: string | null): string {
  if (site === "vox") return voxHref(voxSignInLocale(locale), "agents");
  if (site === "leads") return LEADS_ONBOARDING_NEXT;
  return "/onboarding";
}

export interface SetPasswordDeps {
  consume(opts: { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number }): Promise<RateLimitResult>;
  site(): Promise<Site>;
  hashPassword(password: string): Promise<string>;
  /**
   * activateWithSetup (lib/auth/signup-setup.ts): null = the generic refusal,
   * nothing written. `timeZone`: the body's raw value (F4), stored in the same
   * transaction on a VOX account only (invalid → NULL, never a refusal).
   */
  activate(setup: unknown, site: Site, passwordHash: string, timeZone: unknown): Promise<{ id: string; locale: string } | null>;
  /** startSignupSession: the session cookie for this verified account. */
  startSession(userId: string, site: Site): Promise<boolean>;
  log(ev: LogEvent): Promise<void>;
}

const fail = (error: VerificationError, status: number, retryAfterSec?: number): HandlerResponse => ({
  status,
  body: { ok: false, error },
  retryAfterSec,
});

export async function handleSetPassword(input: { body: unknown; headers: Headers }, deps: SetPasswordDeps): Promise<HandlerResponse> {
  const b = input.body && typeof input.body === "object" ? (input.body as { setup?: unknown; password?: unknown; timeZone?: unknown }) : {};
  try {
    const perIp = await deps.consume({
      bucket: SET_PASSWORD_IP_BUCKET,
      accountId: limiterKey(clientIp(input.headers)),
      windowMs: HOUR_MS,
      perAccount: SET_PASSWORD_PER_IP_PER_HOUR,
      global: SET_PASSWORD_GLOBAL_PER_HOUR * 10,
    });
    if (!perIp.ok) return fail("rate_limited", 429, perIp.retryAfterSec);
    const all = await deps.consume({
      bucket: `${SET_PASSWORD_IP_BUCKET}_global`,
      accountId: GLOBAL_ACCOUNT_ID,
      windowMs: HOUR_MS,
      perAccount: SET_PASSWORD_GLOBAL_PER_HOUR,
      global: SET_PASSWORD_GLOBAL_PER_HOUR,
    });
    if (!all.ok) return fail("rate_limited", 429, all.retryAfterSec);
  } catch {
    await deps.log({ source: "auth", level: "error", event: "set_password_limiter_failed", message: "Set-password: rate limiter unavailable" });
    return fail("rate_limited", 429, 60);
  }

  const rule = checkNewPassword(b.password);
  if (!rule.ok) return fail("too_short", 400);

  const site = await deps.site();
  const passwordHash = await deps.hashPassword(rule.password);
  const account = await deps.activate(b.setup, site, passwordHash, b.timeZone);
  if (!account) {
    await deps.log({ source: "auth", level: "warn", event: "set_password_refused", message: "Set-password refused: invalid, used, expired or other-site setup", metadata: { site } });
    return fail("invalid_setup", 400);
  }

  let session = false;
  try {
    session = await deps.startSession(account.id, site);
  } catch {
    session = false;
  }
  await deps.log({
    source: "auth",
    event: "signup_verified",
    message: session ? "Account verified, password set, signed in" : "Account verified, password set; the session could not be started",
    level: session ? "info" : "error",
    userId: account.id,
  });
  // The account IS verified with its password now: `next` either way (a page
  // without a session sends to sign-in, where the new password works).
  return { status: 200, body: { ok: true, next: signupNextPath(site, account.locale) } };
}
