// SITE7: POST /api/auth/password-reset/request { email }, the handler, with
// every I/O injected (deps.ts wires the real ones; tests inject a fake
// sender, so no test ever sends an e-mail).
//
// Public route: the address comes from the body. The answer never tells
// whether an account exists:
//   200 { ok: true }                                  every accepted request: an account
//                                                     on THIS site or not, a Google-only
//                                                     account, a send failure, a refused
//                                                     sender, and the 60 s per-address
//                                                     cooldown (nothing is sent then; the
//                                                     previous link is still valid)
//   400 { ok: false, error: "invalid_email" }          not an address (no lookup made)
//   429 { ok: false, error: "rate_limited" } + Retry-After
//                                                     5 per hour per (site, address),
//                                                     10 per hour per IP, 200 per hour in all
// Every limit runs BEFORE the lookup, so a 429 / 400 does not depend on the
// account either.
//
// Timing: the slow work for an existing account (the token write and the
// e-mail send) runs OFF the response path (deps.defer = next/server after()).
// What stays on the path is the same for every address: the limits, then one
// indexed lookup (site, lower(email)). defer unavailable (no request scope) →
// inline: correct, not constant-time.
//
// The account is looked up on the CURRENT site only (deps.site()): the same
// address on another site gets nothing, and the link is on the account's
// site, from that site's sender (lib/site-email.ts: a vox reset with
// EMAIL_FROM_VOX unset is refused, never sent from reception's sender).
// Such a site (lib/site-email.ts siteSignupSenderReady false) is answered the
// same 200 { ok: true } BEFORE anything else: no limiter slot, no lookup, NO
// token written, nothing sent; one admin alert per site per day (the
// sign-up's key).

import type { LogEvent } from "@/lib/logger";
import { hashResetToken, newResetToken, passwordResetLink, RESET_REQUEST_ADDRESS_BUCKET, RESET_REQUEST_COOLDOWN_BUCKET, RESET_REQUEST_COOLDOWN_MS, RESET_REQUEST_GLOBAL_BUCKET, RESET_REQUEST_GLOBAL_PER_HOUR, RESET_REQUEST_IP_BUCKET, RESET_REQUEST_PER_ADDRESS_PER_HOUR, RESET_REQUEST_PER_IP_PER_HOUR } from "@/lib/password-reset/policy";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import { alertSignupSenderMissing, siteSignupSenderReady } from "@/lib/site-email";
import type { Site } from "@/lib/sites";
import { addressLimiterKey, GLOBAL_ACCOUNT_ID, HOUR_MS, isPlausibleEmail, limiterKey, normaliseEmail } from "@/lib/verification-limits/policy";

export type ConsumeRateLimit = (opts: {
  bucket: string;
  accountId: string;
  windowMs: number;
  perAccount: number;
  global: number;
}) => Promise<RateLimitResult>;

export interface ResetSendResult {
  ok: boolean;
  error?: string;
  fallback?: string;
}

export interface ResetRequestDeps {
  consume: ConsumeRateLimit;
  /** The site of this request (lib/auth/account-lookup.ts currentSite). */
  site(): Promise<Site>;
  /** The account of `email` on `site` only. */
  findUser(email: string, site: Site): Promise<{ id: string; locale: string | null } | null>;
  /** Stores the token's HASH as the user's one active token (replaces the previous one). */
  issueToken(userId: string, tokenHash: string): Promise<void>;
  /** `site`: the account's site (its sender and brand). */
  send(to: string, link: string, locale: string | null, site: Site): Promise<ResetSendResult>;
  log(ev: LogEvent): Promise<void>;
  /** Can `site` send its e-mails? Default lib/site-email.ts siteSignupSenderReady (process.env). */
  senderReady?(site: Site): boolean;
  /** Runs `task` after the response; false when it cannot be scheduled (the handler runs it inline). */
  defer(task: () => Promise<void>): boolean;
  /** The token source (tests may pin it); default lib/password-reset/policy.ts newResetToken. */
  newToken?: () => string;
}

export interface HandlerResponse {
  status: number;
  body: Record<string, unknown>;
  retryAfterSec?: number;
}

export const RESET_ACCEPTED: HandlerResponse = { status: 200, body: { ok: true } };
const limited = (retryAfterSec?: number): HandlerResponse => ({
  status: 429,
  body: { ok: false, error: "rate_limited" },
  retryAfterSec,
});

export async function handleResetRequest(body: unknown, ip: string, deps: ResetRequestDeps): Promise<HandlerResponse> {
  const email = normaliseEmail(body && typeof body === "object" ? (body as { email?: unknown }).email : undefined);
  if (!isPlausibleEmail(email)) return { status: 400, body: { ok: false, error: "invalid_email" } };
  const site = await deps.site();
  if (site !== "reception" && !(deps.senderReady ?? siteSignupSenderReady)(site)) {
    await alertSignupSenderMissing(site, "password reset request");
    return RESET_ACCEPTED;
  }
  const key = addressLimiterKey(site, email);

  try {
    // Per IP first: one client spraying addresses is stopped here.
    const perIp = await deps.consume({
      bucket: RESET_REQUEST_IP_BUCKET,
      accountId: limiterKey(ip),
      windowMs: HOUR_MS,
      perAccount: RESET_REQUEST_PER_IP_PER_HOUR,
      global: RESET_REQUEST_GLOBAL_PER_HOUR * 10,
    });
    if (!perIp.ok) return limited(perIp.retryAfterSec);
    // A double tap: accepted, nothing sent (the e-mail of the first tap holds a valid link).
    const cd = await deps.consume({
      bucket: RESET_REQUEST_COOLDOWN_BUCKET,
      accountId: key,
      windowMs: RESET_REQUEST_COOLDOWN_MS,
      perAccount: 1,
      global: RESET_REQUEST_GLOBAL_PER_HOUR,
    });
    if (!cd.ok) return cd.scope === "account" ? RESET_ACCEPTED : limited(cd.retryAfterSec);
    const perAddress = await deps.consume({
      bucket: RESET_REQUEST_ADDRESS_BUCKET,
      accountId: key,
      windowMs: HOUR_MS,
      perAccount: RESET_REQUEST_PER_ADDRESS_PER_HOUR,
      // Only bounds the ledger size; the global bucket below is the ceiling.
      global: RESET_REQUEST_GLOBAL_PER_HOUR * 10,
    });
    if (!perAddress.ok) return limited(perAddress.retryAfterSec);
    const all = await deps.consume({
      bucket: RESET_REQUEST_GLOBAL_BUCKET,
      accountId: GLOBAL_ACCOUNT_ID,
      windowMs: HOUR_MS,
      perAccount: RESET_REQUEST_GLOBAL_PER_HOUR,
      global: RESET_REQUEST_GLOBAL_PER_HOUR,
    });
    if (!all.ok) return limited(all.retryAfterSec);
  } catch {
    // Limiter unavailable: fail closed, the same neutral answer.
    await deps.log({
      source: "auth",
      level: "error",
      event: "password_reset_limiter_failed",
      message: "Password reset request: rate limiter unavailable",
    });
    return limited();
  }

  const user = await deps.findUser(email, site);
  if (!user) return RESET_ACCEPTED;

  const { id: userId, locale } = user;
  const task = () => deliverReset(email, userId, locale, site, deps);
  if (!deps.defer(task)) await task();
  return RESET_ACCEPTED;
}

/** Token + send + log for an existing account. Never throws; never logs the token, the link or the address. */
async function deliverReset(email: string, userId: string, locale: string | null, site: Site, deps: ResetRequestDeps): Promise<void> {
  try {
    const token = (deps.newToken ?? newResetToken)();
    await deps.issueToken(userId, hashResetToken(token));
    let sent: ResetSendResult;
    try {
      sent = await deps.send(email, passwordResetLink(site, locale, token), locale, site);
    } catch {
      sent = { ok: false, error: "exception" };
    }
    await deps.log({
      source: "auth",
      event: sent.ok ? "password_reset_sent" : "password_reset_send_failed",
      message: sent.ok ? "Password reset link sent" : "Password reset: send failed",
      level: sent.ok ? (sent.fallback ? "warn" : "info") : "error",
      userId,
      // Server-side only; never in the response. Never the token or the link.
      metadata: { site, fallback: sent.fallback, error: sent.error?.replaceAll(email, "[email]") },
    });
  } catch {
    await deps
      .log({
        source: "auth",
        level: "error",
        event: "password_reset_send_failed",
        message: "Password reset: deferred delivery failed",
        userId,
      })
      .catch(() => {});
  }
}
