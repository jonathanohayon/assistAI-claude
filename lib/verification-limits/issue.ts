// Issues and sends ONE sign-up code, for the sign-up (new account) and for
// resend, under the per-address daily cap on codes ISSUED
// (CODES_ISSUED_PER_ADDRESS_PER_DAY, keyed by signupAddressKey). The cap is
// asked AFTER the 60 s cooldown and BEFORE anything is written, so a refused
// issue never voids the code the visitor already holds.
// Never throws: it runs off the response path (after()), nobody awaits it.

import type { LogEvent } from "@/lib/logger";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import type { Site } from "@/lib/sites";
import {
  CODES_ISSUED_BUCKET,
  CODES_ISSUED_GLOBAL_PER_DAY,
  CODES_ISSUED_PER_ADDRESS_PER_DAY,
  DAY_MS,
  signupAddressKey,
} from "@/lib/verification-limits/policy";

export interface VerificationSendResult {
  ok: boolean;
  error?: string;
  fallback?: string;
}

export type ConsumeRateLimit = (opts: {
  bucket: string;
  accountId: string;
  windowMs: number;
  perAccount: number;
  global: number;
}) => Promise<RateLimitResult>;

export interface IssueCodeDeps {
  consume: ConsumeRateLimit;
  /** createEmailVerification: `gate` runs after the cooldown, before any write. */
  createCode(
    userId: string,
    options: { skipCooldown?: boolean; gate?: () => Promise<boolean> },
  ): Promise<{ ok: boolean; code?: string; reason?: string }>;
  /** sendVerificationEmail; `site`: the account's site (sender + brand). */
  send(to: string, code: string, locale: string | null, site: Site): Promise<VerificationSendResult>;
  log(ev: LogEvent): Promise<void>;
  /** Default process.env (AUTH_SECRET for signupAddressKey). */
  env?: Record<string, string | undefined>;
}

export type IssueOutcome = "sent" | "send_failed" | "capped" | "cooldown" | "no_key" | "failed";

export async function issueSignupCode(
  input: { email: string; userId: string; locale: string | null; site: Site; kind: "signup" | "resend" },
  deps: IssueCodeDeps,
): Promise<IssueOutcome> {
  const { email, userId, locale, site, kind } = input;
  try {
    const key = signupAddressKey(site, email, deps.env ?? process.env);
    if (!key) {
      await deps.log({
        source: "auth",
        level: "error",
        event: "verification_code_no_key",
        message: "Verification code not issued: AUTH_SECRET is unset (no address key)",
        userId,
      });
      return "no_key";
    }
    let capped = false;
    const verif = await deps.createCode(userId, {
      skipCooldown: kind === "signup",
      gate: async () => {
        const r = await deps.consume({
          bucket: CODES_ISSUED_BUCKET,
          accountId: key,
          windowMs: DAY_MS,
          perAccount: CODES_ISSUED_PER_ADDRESS_PER_DAY,
          global: CODES_ISSUED_GLOBAL_PER_DAY,
        });
        capped = !r.ok;
        return r.ok;
      },
    });
    if (!verif.ok || !verif.code) {
      if (capped) {
        await deps.log({
          source: "auth",
          level: "warn",
          event: "verification_code_capped",
          message: "Verification code not issued: the address reached its daily cap",
          userId,
        });
        return "capped";
      }
      if (verif.reason === "cooldown") return "cooldown";
      await deps.log({
        source: "auth",
        level: "error",
        event: "verification_code_failed",
        message: "Verification code: creation failed",
        userId,
      });
      return "failed";
    }

    let sent: VerificationSendResult;
    try {
      sent = await deps.send(email, verif.code, locale, site);
    } catch {
      sent = { ok: false, error: "exception" };
    }
    // Dev escape hatch: with no e-mail provider configured the code is logged
    // in clear (visible in /dashboard/logs, Auth filter). In production
    // sent.fallback is undefined, so the code is never logged.
    const isDevFallback = sent.fallback === "console_log";
    await deps.log({
      source: "auth",
      event: sent.ok ? (kind === "signup" ? "verification_email_sent" : "verification_resent") : "verification_email_failed",
      message: sent.ok
        ? isDevFallback
          ? `[DEV] Code envoyé à ${email} : ${verif.code} (no email sender configured, no real email sent)`
          : `Code envoyé à ${email}`
        : "Verification code: send failed",
      level: sent.ok ? (isDevFallback ? "warn" : "info") : "error",
      userId,
      metadata: {
        fallback: sent.fallback,
        // Server-side log only; never in a response.
        error: sent.error,
        devCode: isDevFallback ? verif.code : undefined,
      },
    });
    return sent.ok ? "sent" : "send_failed";
  } catch {
    await deps
      .log({
        source: "auth",
        level: "error",
        event: "verification_code_failed",
        message: "Verification code: issue failed",
        userId,
      })
      .catch(() => {});
    return "failed";
  }
}
