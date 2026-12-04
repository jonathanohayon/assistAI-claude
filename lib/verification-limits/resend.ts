// POST /api/auth/resend-code — the handler, with every I/O injected
// (deps.ts wires the real ones; tests inject a fake sender, so no test ever
// sends an e-mail). No session: the address comes from the body, the site
// from the request (lib/auth/account-lookup.ts currentSite), NEVER the body.
//
// NEUTRAL (VP, 04/12): the answer never tells whether the address has an
// account, whether it is verified, or whether a code went out:
//   200 { ok: true }                                     EVERY outcome but one
//   429 { ok: false, error: "rate_limited" } + Retry-After  a per-IP flood
//                                                        (RESEND_PER_IP_PER_HOUR),
//                                                        or the limiter is down
// Behind the 200, a code is issued ONLY for an existing UNVERIFIED account of
// this site, and only within: a 60 s per-address cooldown (atomic), the
// route-wide hourly ceiling, the 60 s DB cooldown and the per-address daily cap on codes ISSUED (5, shared with the
// sign-up; lib/verification-limits/issue.ts). Over any of them: nothing sent.
// A site that cannot send its e-mails (vox / leads without their sender) →
// 200 before anything else, one admin alert per site per day.
//
// Timing: the work for an existing unverified account (code hash + send)
// runs OFF the response path (deps.defer, next/server after()); on the path,
// every address costs the same: the per-IP limit and one indexed lookup.

import type { LogEvent } from "@/lib/logger";
import { clientIp } from "@/lib/rate-limit";
import { alertSignupSenderMissing, siteSignupSenderReady } from "@/lib/site-email";
import type { Site } from "@/lib/sites";
import { issueSignupCode, type IssueCodeDeps } from "@/lib/verification-limits/issue";
import {
  GLOBAL_ACCOUNT_ID,
  HOUR_MS,
  isPlausibleEmail,
  limiterKey,
  normaliseEmail,
  RESEND_COOLDOWN_BUCKET,
  RESEND_COOLDOWN_MS,
  RESEND_GLOBAL_BUCKET,
  RESEND_GLOBAL_PER_HOUR,
  RESEND_IP_BUCKET,
  RESEND_PER_IP_PER_HOUR,
  signupAddressKey,
  type VerificationError,
} from "@/lib/verification-limits/policy";

export type { VerificationSendResult } from "@/lib/verification-limits/issue";

export interface ResendDeps extends IssueCodeDeps {
  /** The site of this request (lib/auth/account-lookup.ts currentSite). */
  site(): Promise<Site>;
  /** The account of `email` on `site` only. */
  findUser(email: string, site: Site): Promise<{ id: string; emailVerified: boolean; locale: string | null } | null>;
  log(ev: LogEvent): Promise<void>;
  /** Can `site` send its e-mails? Default lib/site-email.ts siteSignupSenderReady (process.env). */
  senderReady?(site: Site): boolean;
  /**
   * Runs `task` after the response is sent. Returns false when it could not be
   * scheduled (outside a request scope); the handler then runs it inline.
   * The task never throws.
   */
  defer(task: () => Promise<void>): boolean;
}

export interface HandlerResponse {
  status: number;
  body: Record<string, unknown>;
  retryAfterSec?: number;
}

const fail = (error: VerificationError, status: number, retryAfterSec?: number): HandlerResponse => ({
  status,
  body: { ok: false, error },
  retryAfterSec,
});
const ACCEPTED: HandlerResponse = { status: 200, body: { ok: true } };

export async function handleResendCode(input: { body: unknown; headers: Headers }, deps: ResendDeps): Promise<HandlerResponse> {
  const b = input.body && typeof input.body === "object" ? (input.body as { email?: unknown }) : {};
  const email = normaliseEmail(b.email);
  if (!isPlausibleEmail(email)) return ACCEPTED;
  const site = await deps.site();
  if (site !== "reception" && !(deps.senderReady ?? siteSignupSenderReady)(site)) {
    await alertSignupSenderMissing(site, "verification code resend");
    return ACCEPTED;
  }

  // The one refusal the visitor sees: a per-IP flood. Fail closed.
  try {
    const perIp = await deps.consume({
      bucket: RESEND_IP_BUCKET,
      accountId: limiterKey(clientIp(input.headers)),
      windowMs: HOUR_MS,
      perAccount: RESEND_PER_IP_PER_HOUR,
      global: RESEND_GLOBAL_PER_HOUR * 10,
    });
    if (!perIp.ok) return fail("rate_limited", 429, perIp.retryAfterSec);
  } catch {
    await deps.log({
      source: "auth",
      level: "error",
      event: "verification_resend_limiter_failed",
      message: "Verification resend: rate limiter unavailable",
    });
    return fail("rate_limited", 429, 60);
  }

  const user = await deps.findUser(email, site);
  if (!user || user.emailVerified) return ACCEPTED;

  const userId = user.id;
  const locale = user.locale;
  const task = async () => {
    try {
      // 1 per 60 s per address, atomically (no key → issueSignupCode refuses below).
      const key = signupAddressKey(site, email, deps.env ?? process.env);
      if (key) {
        const cd = await deps.consume({
          bucket: RESEND_COOLDOWN_BUCKET,
          accountId: key,
          windowMs: RESEND_COOLDOWN_MS,
          perAccount: 1,
          global: RESEND_GLOBAL_PER_HOUR,
        });
        if (!cd.ok) return;
      }
      const all = await deps.consume({
        bucket: RESEND_GLOBAL_BUCKET,
        accountId: GLOBAL_ACCOUNT_ID,
        windowMs: HOUR_MS,
        perAccount: RESEND_GLOBAL_PER_HOUR,
        global: RESEND_GLOBAL_PER_HOUR,
      });
      if (!all.ok) {
        await deps.log({
          source: "auth",
          level: "warn",
          event: "verification_resend_ceiling",
          message: "Verification resend: route-wide hourly ceiling reached, nothing sent",
          userId,
        });
        return;
      }
    } catch {
      await deps
        .log({ source: "auth", level: "error", event: "verification_resend_limiter_failed", message: "Verification resend: rate limiter unavailable", userId })
        .catch(() => {});
      return;
    }
    await issueSignupCode({ email, userId, locale, site, kind: "resend" }, deps);
  };
  if (!deps.defer(task)) await task();
  return ACCEPTED;
}
