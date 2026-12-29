// POST /api/auth/verify-code — the handler, with every I/O injected
// (deps.ts wires the real ones; tests inject fakes).
//
// No session needed: the address and the code come from the body, the site
// from the request (lib/auth/account-lookup.ts currentSite), NEVER the body.
//   200 { ok: true, setup }                   the right code of the UNVERIFIED
//                                             account it was issued for: the
//                                             code is consumed and a SETUP is
//                                             handed out (lib/auth/signup-setup.ts:
//                                             single use, this account + site,
//                                             SETUP_TTL_MINUTES). The account is
//                                             NOT verified and NOBODY is signed
//                                             in: that is POST /api/auth/set-password.
//   400 { ok: false, error: "invalid_code" }  EVERY other outcome: wrong code,
//                                             expired, voided (5 wrong tries),
//                                             no code, unknown address, an
//                                             ALREADY VERIFIED account (a code
//                                             never opens one), a malformed
//                                             address or code
//   429 { ok: false, error: "rate_limited" } + Retry-After
//                                             10/h per client IP, 10/h per
//                                             address, the hourly ceiling, or
//                                             the limiter is down
//
// Every refused code past the limits takes the same steps: the account lookup,
// then the code check (lib/verify-code.ts verifyEmailCode: one write, one
// bcrypt compare). The log of a refusal is written after the answer
// (deps.defer). Logs carry a user id at most, never the address.

import type { LogEvent } from "@/lib/logger";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import type { Site } from "@/lib/sites";
import { clientIp } from "@/lib/rate-limit";
import {
  addressLimiterKey,
  GLOBAL_ACCOUNT_ID,
  HOUR_MS,
  isPlausibleEmail,
  limiterKey,
  normaliseEmail,
  VERIFY_ADDRESS_BUCKET,
  VERIFY_GLOBAL_BUCKET,
  VERIFY_GLOBAL_PER_HOUR,
  VERIFY_IP_BUCKET,
  VERIFY_PER_ADDRESS_PER_HOUR,
  VERIFY_PER_IP_PER_HOUR,
  type VerificationError,
} from "@/lib/verification-limits/policy";
import type { HandlerResponse } from "@/lib/verification-limits/resend";
import type { VerifyResult } from "@/lib/verify-code";

type ConsumeRateLimit = (opts: {
  bucket: string;
  accountId: string;
  windowMs: number;
  perAccount: number;
  global: number;
}) => Promise<RateLimitResult>;

export interface VerifyDeps {
  consume: ConsumeRateLimit;
  /** The site of this request (lib/auth/account-lookup.ts currentSite). */
  site(): Promise<Site>;
  /** The account of `email` on `site` only. */
  findUser(email: string, site: Site): Promise<{ id: string; emailVerified: boolean } | null>;
  /** verifyEmailCode: the same steps on every refusal. null = no account that a code could open. */
  verifyCode(userId: string | null, code: string): Promise<VerifyResult>;
  /** issueSetupToken (lib/auth/signup-setup.ts): the password step's one-time setup. */
  issueSetup(userId: string, site: Site): Promise<string>;
  /** Runs `task` after the response; false when it cannot be scheduled (the handler runs it inline). */
  defer(task: () => Promise<void>): boolean;
  log(ev: LogEvent): Promise<void>;
}

const fail = (error: VerificationError, status: number, retryAfterSec?: number): HandlerResponse => ({
  status,
  body: { ok: false, error },
  retryAfterSec,
});
const INVALID = (): HandlerResponse => fail("invalid_code", 400);

export async function handleVerifyCode(input: { body: unknown; headers: Headers }, deps: VerifyDeps): Promise<HandlerResponse> {
  const b = input.body && typeof input.body === "object" ? (input.body as { email?: unknown; code?: unknown }) : {};
  const email = normaliseEmail(b.email);
  const code = typeof b.code === "string" ? b.code.trim() : "";
  const site = await deps.site();
  const plausible = isPlausibleEmail(email);

  // Limits, in this order: per client IP, per address, route-wide. All run
  // before the account lookup, so a refusal looks the same for any address.
  try {
    const rules = [
      { bucket: VERIFY_IP_BUCKET, accountId: limiterKey(clientIp(input.headers)), perAccount: VERIFY_PER_IP_PER_HOUR },
      ...(plausible ? [{ bucket: VERIFY_ADDRESS_BUCKET, accountId: addressLimiterKey(site, email), perAccount: VERIFY_PER_ADDRESS_PER_HOUR }] : []),
      { bucket: VERIFY_GLOBAL_BUCKET, accountId: GLOBAL_ACCOUNT_ID, perAccount: VERIFY_GLOBAL_PER_HOUR },
    ];
    for (const rule of rules) {
      const r = await deps.consume({ ...rule, windowMs: HOUR_MS, global: VERIFY_GLOBAL_PER_HOUR });
      if (!r.ok) return fail("rate_limited", 429, r.retryAfterSec);
    }
  } catch {
    await deps.log({
      source: "auth",
      level: "error",
      event: "verify_limiter_failed",
      message: "Email verification: rate limiter unavailable",
    });
    return fail("rate_limited", 429, 60);
  }

  const user = plausible ? await deps.findUser(email, site) : null;
  // Unknown address, or an ALREADY VERIFIED account: a code never signs it in.
  const userId = user && !user.emailVerified ? user.id : null;

  const result = await deps.verifyCode(userId, code);
  if (!userId) return INVALID();
  if (!result.ok) {
    const { reason, attemptsLeft } = result;
    const task = () =>
      deps.log({
        source: "auth",
        event: "verify_failed",
        message: `Email verification failed: ${reason}`,
        level: "warn",
        userId,
        metadata: { reason, attemptsLeft },
      });
    if (!deps.defer(task)) await task();
    return INVALID();
  }

  const setup = await deps.issueSetup(userId, site);
  await deps.log({
    source: "auth",
    event: "verify_success",
    message: "Code verified; the password step is open",
    userId: userId,
  });
  return { status: 200, body: { ok: true, setup } };
}
