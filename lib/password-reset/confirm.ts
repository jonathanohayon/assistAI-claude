// SITE7: POST /api/auth/password-reset/confirm { token, newPassword }, the
// handler, with every I/O injected (deps.ts wires the real ones).
//
//   200 { ok: true, signInRequired: true }   the password is set, the token used
//   400 { ok: false, error: "too_short" }    the same rule as set-password (lib/auth/password-rules.ts)
//   400 { ok: false, error: "invalid_token" } ONE generic error for: a malformed, unknown,
//                                            expired or already used token, and a token of
//                                            an account on ANOTHER site than this request's
//   429 { ok: false, error: "rate_limited" } + Retry-After  20 per hour per IP, 300 per hour in all
//
// The write (deps.claimAndSet) is ONE transaction: it marks the token used
// (only if unused, unexpired, and its account is on this site) and sets the
// account's password_hash from the same claimed row. Two concurrent confirms
// of one token: the second finds it used, so it is single-use.
//
// Writing password_hash ends EVERY session of the account issued before
// (#461, lib/auth/password-fingerprint.ts: the jwt callback compares the
// session's fingerprint with the current hash). The reset does NOT sign the
// caller in: the page sends the user to sign-in with the new password.
// A Google-only account (hash "") may set its first password this way: the
// link proves the inbox. For the same reason a completed reset marks the
// account VERIFIED (neutral sign-up, VP 04/12): an unverified account whose
// code was lost gets in through "forgot password", by the same step as at
// sign-up (lib/auth/signup-setup.ts verifyAccountInTx). On an already verified
// account it changes nothing but the password.

import { checkNewPassword } from "@/lib/auth/password-rules";
import type { LogEvent } from "@/lib/logger";
import { hashResetToken, isTokenShaped, RESET_CONFIRM_GLOBAL_BUCKET, RESET_CONFIRM_GLOBAL_PER_HOUR, RESET_CONFIRM_IP_BUCKET, RESET_CONFIRM_PER_IP_PER_HOUR } from "@/lib/password-reset/policy";
import type { ConsumeRateLimit, HandlerResponse } from "@/lib/password-reset/request";
import type { Site } from "@/lib/sites";
import { GLOBAL_ACCOUNT_ID, HOUR_MS, limiterKey } from "@/lib/verification-limits/policy";

export interface ResetConfirmDeps {
  consume: ConsumeRateLimit;
  site(): Promise<Site>;
  hashPassword(password: string): Promise<string>;
  /**
   * Atomically: the token (by hash) unused + unexpired + its account on
   * `site` → mark it used and set that account's password_hash. Returns the
   * account id, or null when no such token (nothing written).
   */
  claimAndSet(tokenHash: string, site: Site, passwordHash: string): Promise<string | null>;
  log(ev: LogEvent): Promise<void>;
}

const INVALID_TOKEN: HandlerResponse = { status: 400, body: { ok: false, error: "invalid_token" } };

export async function handleResetConfirm(body: unknown, ip: string, deps: ResetConfirmDeps): Promise<HandlerResponse> {
  const b = body && typeof body === "object" ? (body as { token?: unknown; newPassword?: unknown }) : {};
  try {
    const perIp = await deps.consume({
      bucket: RESET_CONFIRM_IP_BUCKET,
      accountId: limiterKey(ip),
      windowMs: HOUR_MS,
      perAccount: RESET_CONFIRM_PER_IP_PER_HOUR,
      global: RESET_CONFIRM_GLOBAL_PER_HOUR * 10,
    });
    if (!perIp.ok) return { status: 429, body: { ok: false, error: "rate_limited" }, retryAfterSec: perIp.retryAfterSec };
    const all = await deps.consume({
      bucket: RESET_CONFIRM_GLOBAL_BUCKET,
      accountId: GLOBAL_ACCOUNT_ID,
      windowMs: HOUR_MS,
      perAccount: RESET_CONFIRM_GLOBAL_PER_HOUR,
      global: RESET_CONFIRM_GLOBAL_PER_HOUR,
    });
    if (!all.ok) return { status: 429, body: { ok: false, error: "rate_limited" }, retryAfterSec: all.retryAfterSec };
  } catch {
    await deps.log({
      source: "auth",
      level: "error",
      event: "password_reset_limiter_failed",
      message: "Password reset confirm: rate limiter unavailable",
    });
    return { status: 429, body: { ok: false, error: "rate_limited" } };
  }

  const rule = checkNewPassword(b.newPassword);
  if (!rule.ok) return { status: 400, body: { ok: false, error: rule.error } };
  if (!isTokenShaped(b.token)) return INVALID_TOKEN;

  const site = await deps.site();
  const passwordHash = await deps.hashPassword(rule.password);
  const userId = await deps.claimAndSet(hashResetToken(b.token), site, passwordHash);
  if (!userId) {
    await deps.log({
      source: "auth",
      level: "warn",
      event: "password_reset_refused",
      message: "Password reset refused: invalid, expired, used or other-site token",
      metadata: { site },
    });
    return INVALID_TOKEN;
  }
  await deps.log({
    source: "auth",
    event: "password_reset_completed",
    message: "Password set through a reset link; older sessions ended",
    userId,
    metadata: { site },
  });
  return { status: 200, body: { ok: true, signInRequired: true } };
}
