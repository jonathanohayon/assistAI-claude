// E-mail sign-up (the server actions of reception's /signup and vox's
// /inscription), with every I/O injected so tests run it against a
// throwaway database and fake senders.
//
// NEUTRAL SIGN-UP (VP, 04/12), PASSWORD AT VERIFICATION (VP, #536 changes):
// the sign-up takes an ADDRESS only. Every sign-up that passes the checks
// below returns the SAME outcome, { ok: true, next: "check_inbox", email },
// signs nobody in and holds no password. The password is chosen by the inbox
// owner after the code (POST /api/auth/verify-code → setup →
// POST /api/auth/set-password, lib/auth/activate-account.ts), which is where
// the account is verified and its life starts.
//
// Same timing class: the answer is given before the address is even looked
// up. The lookup and its branch run off the response path (deps.defer):
//   - NEW address → an UNVERIFIED account with NO password (password_hash "",
//     which credentials authorize never compares against) + ONE 6-digit code;
//   - existing VERIFIED account → no row, no code; the OWNER notice
//     (« Quelqu'un a essayé de créer un compte avec votre adresse … »,
//     "connectez-vous avec Google" for a Google-only account), at most one
//     per address per day, from the site's sender;
//   - existing UNVERIFIED account → the row is REUSED with a FRESH code (the
//     earlier code is voided), within the 60 s cooldown and the cap of 5
//     codes per address per day (past them: nothing sent). A LEGACY row (made
//     by the old flow, unverified but holding a password chosen at sign-up,
//     possibly a stranger's) has that password WIPED in the code's
//     transaction: every session bound to it ends (#461 fingerprint).
//
// Errors that never look the address up stay errors (the form shows them):
//   "invalid"            no plausible address
//   "rate_limited"       5 per hour per client IP, 100 per hour in total
//   "site_closed"        the site takes no sign-up (lib/sites-live.ts)
//   "signup_unavailable" the site cannot send its e-mails (vox / leads
//                        without their sender): every address alike
//   door_moved           SITE11: a reception sign-up through a door whose site is live

import type { Door } from "@/lib/door-values";
import type { LogEvent } from "@/lib/logger";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import { alertSignupSenderMissing, siteSignupSenderReady } from "@/lib/site-email";
import type { Site } from "@/lib/sites";
import { movedDoorSignupUrl, siteOpen } from "@/lib/sites-live";
import { issueSignupCode, type IssueCodeDeps, type VerificationSendResult } from "@/lib/verification-limits/issue";
import {
  DAY_MS,
  HOUR_MS,
  isPlausibleEmail,
  limiterKey,
  normaliseEmail,
  OWNER_NOTICE_BUCKET,
  OWNER_NOTICE_GLOBAL_PER_DAY,
  OWNER_NOTICE_PER_ADDRESS_PER_DAY,
  SIGNUP_BUCKET,
  SIGNUP_GLOBAL_PER_HOUR,
  SIGNUP_PER_IP_PER_HOUR,
  signupAddressKey,
} from "@/lib/verification-limits/policy";

export type SignupError = "invalid" | "rate_limited" | "site_closed" | "signup_unavailable";
export type SignupOutcome =
  | { ok: true; next: "check_inbox"; email: string }
  | { ok: false; error: SignupError }
  | { ok: false; error: "door_moved"; redirect: string };

/** The account found for the address on this site, as the sign-up needs it. */
export interface SignupExisting {
  id: string;
  /** "" = no password (Google-only when verified; not chosen yet when unverified). */
  passwordHash: string;
  emailVerified: boolean;
  /** users.locale: the owner notice's language. */
  locale: string | null;
}

export interface SignupDeps extends Pick<IssueCodeDeps, "createCode" | "send" | "wipeUnverifiedPassword"> {
  consume(opts: { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number }): Promise<RateLimitResult>;
  /** The site of this sign-up (lib/auth/account-lookup.ts currentSite). */
  site(): Promise<Site>;
  /** The account of `email` on `site` only. */
  findUser(email: string, site: Site): Promise<SignupExisting | null>;
  /** A new UNVERIFIED account with NO password. `door`: stored at creation only. */
  provision(input: { email: string; locale: string; door: Door; site: Site }): Promise<{ id: string }>;
  /** The owner notice (lib/email.ts sendSignupAttemptEmail). */
  sendOwnerNotice(to: string, locale: string | null, site: Site, googleOnly: boolean): Promise<VerificationSendResult>;
  log(ev: LogEvent): Promise<void>;
  /** Can `site` send its e-mails? Default lib/site-email.ts siteSignupSenderReady (process.env). */
  senderReady?(site: Site): boolean;
  /**
   * Runs `task` after the response is sent. Returns false when it could not
   * be scheduled (outside a request scope); the handler then runs it inline.
   * The task never throws.
   */
  defer(task: () => Promise<void>): boolean;
  /** The environment of signupAddressKey (default: the process's). */
  env?: Record<string, string | undefined>;
}

/** A unique-index violation (a concurrent sign-up of the same address won the race). */
function isUniqueViolation(e: unknown): boolean {
  for (let x: unknown = e, i = 0; x && typeof x === "object" && i < 4; x = (x as { cause?: unknown }).cause, i++) {
    if ((x as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

export async function signupWithEmail(
  input: {
    email: unknown;
    /**
     * IGNORED: the password is chosen at verification. Accepted (and dropped)
     * only so tamaraHenry's form seams keep compiling until his screens change.
     */
    password?: unknown;
    locale: string;
    ip: string;
    door?: Door;
  },
  deps: SignupDeps,
): Promise<SignupOutcome> {
  const email = normaliseEmail(input.email);
  if (!isPlausibleEmail(email)) return { ok: false, error: "invalid" };

  // Counted before anything else.
  let verdict: RateLimitResult;
  try {
    verdict = await deps.consume({
      bucket: SIGNUP_BUCKET,
      accountId: limiterKey(input.ip),
      windowMs: HOUR_MS,
      perAccount: SIGNUP_PER_IP_PER_HOUR,
      global: SIGNUP_GLOBAL_PER_HOUR,
    });
  } catch {
    await deps.log({ source: "auth", level: "error", event: "signup_limiter_failed", message: "Signup: rate limiter unavailable" });
    return { ok: false, error: "rate_limited" };
  }
  if (!verdict.ok) {
    await deps.log({
      source: "auth",
      level: "warn",
      event: "signup_rate_limited",
      message: `Signup refused: ${verdict.scope} limit`,
      metadata: { scope: verdict.scope },
    });
    return { ok: false, error: "rate_limited" };
  }

  const site = await deps.site();
  if (!siteOpen(site)) return { ok: false, error: "site_closed" };
  // SITE11: never an account on reception through a moved door.
  const moved = site === "reception" ? movedDoorSignupUrl(input.door, input.locale, input.door ? `?door=${input.door}` : "") : null;
  if (moved) return { ok: false, error: "door_moved", redirect: moved };

  // BEFORE the account lookup: a site that cannot send its e-mails answers
  // every address alike, and creates no account (no ghost trial).
  if (site !== "reception" && !(deps.senderReady ?? siteSignupSenderReady)(site)) {
    await alertSignupSenderMissing(site, "sign-up");
    await deps.log({
      source: "auth",
      level: "error",
      event: "signup_sender_missing",
      message: `Signup refused: no e-mail sender configured for site ${site}`,
      metadata: { site },
    });
    return { ok: false, error: "signup_unavailable" };
  }

  // The answer is the same for every address; the work happens after it.
  const task = () => signupBranch({ email, site, locale: input.locale, door: input.door ?? "reception" }, deps);
  if (!deps.defer(task)) await task();
  return { ok: true, next: "check_inbox", email };
}

/** The lookup and its branch, off the response path. Never throws. */
async function signupBranch(input: { email: string; site: Site; locale: string; door: Door }, deps: SignupDeps): Promise<void> {
  const { email, site } = input;
  try {
    const existing = await deps.findUser(email, site);
    if (!existing) {
      let created: { id: string };
      try {
        created = await deps.provision({ email, locale: input.locale, door: input.door, site });
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        // A concurrent sign-up of the same address created it first: its code is on the way.
        await deps.log({ source: "auth", level: "warn", event: "signup_concurrent", message: "Signup: the address was created concurrently" });
        return;
      }
      await issueSignupCode({ email, userId: created.id, locale: input.locale, site, kind: "signup" }, deps);
      return;
    }
    if (existing.emailVerified) {
      await sendOwnerNotice({ email, userId: existing.id, locale: existing.locale, site, googleOnly: existing.passwordHash === "" }, deps);
      return;
    }
    // Unverified: the same row, a FRESH code; a legacy password is wiped.
    const legacy = existing.passwordHash !== "";
    await deps.log({
      source: "auth",
      event: "signup_unverified_reused",
      message: legacy ? "Signup: an unverified account is reused; its legacy password is wiped" : "Signup: an unverified account is reused",
      userId: existing.id,
      metadata: { legacyPassword: legacy },
    });
    await issueSignupCode({ email, userId: existing.id, locale: existing.locale, site, kind: "reuse", wipePassword: legacy }, deps);
  } catch {
    await deps.log({ source: "auth", level: "error", event: "signup_failed", message: "Signup: the deferred work failed" }).catch(() => {});
  }
}

/** The owner notice, at most one per address per day. Never throws. */
async function sendOwnerNotice(
  input: { email: string; userId: string; locale: string | null; site: Site; googleOnly: boolean },
  deps: SignupDeps,
): Promise<void> {
  const { email, userId, locale, site, googleOnly } = input;
  try {
    const key = signupAddressKey(site, email, deps.env);
    if (!key) {
      await deps.log({
        source: "auth",
        level: "error",
        event: "signup_owner_notice_no_key",
        message: "Owner notice not sent: the auth secret is unset (no address key)",
        userId,
      });
      return;
    }
    const r = await deps.consume({
      bucket: OWNER_NOTICE_BUCKET,
      accountId: key,
      windowMs: DAY_MS,
      perAccount: OWNER_NOTICE_PER_ADDRESS_PER_DAY,
      global: OWNER_NOTICE_GLOBAL_PER_DAY,
    });
    if (!r.ok) {
      await deps.log({ source: "auth", event: "signup_owner_notice_capped", message: "Owner notice not sent: one already sent today", userId });
      return;
    }
    let sent: VerificationSendResult;
    try {
      sent = await deps.sendOwnerNotice(email, locale, site, googleOnly);
    } catch {
      sent = { ok: false, error: "exception" };
    }
    await deps.log({
      source: "auth",
      level: sent.ok ? "info" : "error",
      event: sent.ok ? "signup_owner_notice_sent" : "signup_owner_notice_failed",
      message: sent.ok ? "Owner notice sent (sign-up attempt on an existing account)" : "Owner notice: send failed",
      userId,
      metadata: { googleOnly, fallback: sent.fallback, error: sent.error },
    });
  } catch {
    await deps
      .log({ source: "auth", level: "error", event: "signup_owner_notice_failed", message: "Owner notice: failed", userId })
      .catch(() => {});
  }
}
