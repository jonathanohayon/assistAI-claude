// Email/password sign-up (the server actions of reception's /signup and
// vox's /inscription), with every I/O injected so tests run it against a
// throwaway database and a fake sender.
//
// NEUTRAL SIGN-UP (VP, 04/12): the answer never tells whether the address
// already has an account. Every sign-up that reaches the account lookup
// returns the SAME outcome, { ok: true, next: "check_inbox", email }, and
// signs NOBODY in (no session cookie, on any site). The visitor then types
// the e-mailed code on the code page (POST /api/auth/verify-code), which is
// the only place a session starts. Same timing class: the password is hashed
// (bcrypt, cost 12) on every path, and the slow mail work (code hash + send,
// the owner notice) runs off the response path (deps.defer).
//
// Behind the one answer:
//   - NEW address → a trial account (emailVerified=false) + ONE 6-digit code
//     e-mail stating its TTL (lib/verification-limits/issue.ts, under the
//     per-address daily cap on codes issued);
//   - existing VERIFIED account → NO row, NO code; the OWNER notice (« Quelqu'un
//     a essayé de créer un compte avec votre adresse … », "connectez-vous avec
//     Google" for a Google-only account), at most one per address per day,
//     from the site's sender;
//   - existing UNVERIFIED account:
//       younger than the code TTL → left alone (no new code);
//       older, owning nothing that costs or matters (no number, no connector,
//       no paid order, no call) → deleted (lib/release-user.ts
//       fullyDeleteUser) and replaced by this sign-up (new password, new code);
//       older but owning something → NOT deleted, ONE admin alert.
//
// Errors that never look the address up stay errors (the form shows them):
//   "invalid"            no "@" or a password under 8 characters
//   "rate_limited"       5 per hour per client IP, 100 per hour in total
//   "site_closed"        the site takes no sign-up (lib/sites-live.ts)
//   "signup_unavailable" the site cannot send its e-mails (vox with
//                        EMAIL_FROM_VOX unset, leads with EMAIL_FROM_LEADS
//                        unset): checked BEFORE the account lookup, so a new
//                        and an existing address get this same answer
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
  /** "" = a Google-only account (no password). */
  passwordHash: string;
  emailVerified: boolean;
  /** users.locale: the owner notice's language. */
  locale: string | null;
  /** created_at older than the code TTL (lib/verify-code.ts CODE_TTL_MINUTES), database clock. */
  olderThanCodeTtl: boolean;
}

export interface SignupDeps extends Pick<IssueCodeDeps, "createCode" | "send"> {
  consume(opts: { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number }): Promise<RateLimitResult>;
  /** The site of this sign-up (lib/auth/account-lookup.ts currentSite). */
  site(): Promise<Site>;
  /** The account of `email` on `site` only. */
  findUser(email: string, site: Site): Promise<SignupExisting | null>;
  hashPassword(password: string): Promise<string>;
  /** `door`: the landing page's door, stored at account creation only. `site`: the account's site. */
  provision(input: { email: string; locale: string; passwordHash: string; door: Door; site: Site }): Promise<{ id: string }>;
  /** Does the account own a phone number, a connector, a PAID order or a call? */
  ownsSomething(userId: string): Promise<boolean>;
  /** lib/release-user.ts fullyDeleteUser. */
  deleteUser(userId: string): Promise<void>;
  /** The owner notice (lib/email.ts sendSignupAttemptEmail). */
  sendOwnerNotice(to: string, locale: string | null, site: Site, googleOnly: boolean): Promise<VerificationSendResult>;
  /** lib/alerts.ts alertAdmins. Must not throw. */
  alert(args: { key: string; subject: string; body: string; dedupMs: number; severity?: "critical" | "warning" }): Promise<unknown>;
  log(ev: LogEvent): Promise<void>;
  /** Can `site` send its e-mails? Default lib/site-email.ts siteSignupSenderReady (process.env). */
  senderReady?(site: Site): boolean;
  /**
   * Runs `task` after the response is sent. Returns false when it could not
   * be scheduled (outside a request scope); the handler then runs it inline.
   * The task never throws.
   */
  defer(task: () => Promise<void>): boolean;
  /** Default process.env (AUTH_SECRET, for signupAddressKey). */
  env?: Record<string, string | undefined>;
}

/** The admin alert of an unverified account that owns something and was not replaced. */
export function unverifiedOwnerAlert(userId: string) {
  return {
    key: `signup_unverified_owner:${userId}`,
    subject: "Compte non vérifié avec des ressources : nouvelle inscription refusée",
    body:
      `Le compte ${userId} n'a jamais vérifié son adresse mais possède un numéro, un connecteur, ` +
      `une commande payée ou un appel. Une nouvelle inscription sur la même adresse ne l'a PAS ` +
      `supprimé (réponse neutre au visiteur). À examiner : un compte non vérifié ne devrait rien posséder.`,
    dedupMs: 30 * DAY_MS,
    severity: "warning" as const,
  };
}

/** A unique-index violation (a concurrent sign-up of the same address won the race). */
function isUniqueViolation(e: unknown): boolean {
  for (let x: unknown = e, i = 0; x && typeof x === "object" && i < 4; x = (x as { cause?: unknown }).cause, i++) {
    if ((x as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

export async function signupWithEmail(
  input: { email: unknown; password: unknown; locale: string; ip: string; door?: Door },
  deps: SignupDeps,
): Promise<SignupOutcome> {
  const email = normaliseEmail(input.email);
  const password = typeof input.password === "string" ? input.password : "";
  if (!email.includes("@") || password.length < 8) return { ok: false, error: "invalid" };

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

  // Same timing class: the password is hashed whatever the address.
  const passwordHash = await deps.hashPassword(password);
  const NEUTRAL: SignupOutcome = { ok: true, next: "check_inbox", email };
  const later = (task: () => Promise<void>) => (deps.defer(task) ? Promise.resolve() : task());

  const createAndSendCode = async (): Promise<SignupOutcome> => {
    let created: { id: string };
    try {
      created = await deps.provision({ email, locale: input.locale, passwordHash, door: input.door ?? "reception", site });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      // A concurrent sign-up of the same address created it first.
      await deps.log({ source: "auth", level: "warn", event: "signup_concurrent", message: "Signup: the address was created concurrently" });
      return NEUTRAL;
    }
    const userId = created.id;
    await later(async () => {
      await issueSignupCode({ email, userId, locale: input.locale, site, kind: "signup" }, deps);
    });
    return NEUTRAL;
  };

  const existing = await deps.findUser(email, site);
  if (!existing) return createAndSendCode();

  if (existing.emailVerified) {
    const googleOnly = existing.passwordHash === "";
    const userId = existing.id;
    const locale = existing.locale;
    await later(() => sendOwnerNotice({ email, userId, locale, site, googleOnly }, deps));
    return NEUTRAL;
  }

  // Unverified.
  if (!existing.olderThanCodeTtl) {
    await deps.log({
      source: "auth",
      event: "signup_unverified_recent",
      message: "Signup: an unverified account younger than the code TTL holds the address; left alone",
      userId: existing.id,
    });
    return NEUTRAL;
  }
  if (await deps.ownsSomething(existing.id)) {
    await deps.alert(unverifiedOwnerAlert(existing.id));
    await deps.log({
      source: "auth",
      level: "warn",
      event: "signup_unverified_owner_kept",
      message: "Signup: an old unverified account owns resources; not replaced",
      userId: existing.id,
    });
    return NEUTRAL;
  }
  await deps.deleteUser(existing.id);
  await deps.log({
    source: "auth",
    event: "signup_unverified_replaced",
    message: "Signup: an old unverified account was deleted and replaced",
    metadata: { replacedUserId: existing.id },
  });
  return createAndSendCode();
}

/** The owner notice, at most one per address per day. Never throws. */
async function sendOwnerNotice(
  input: { email: string; userId: string; locale: string | null; site: Site; googleOnly: boolean },
  deps: SignupDeps,
): Promise<void> {
  const { email, userId, locale, site, googleOnly } = input;
  try {
    const key = signupAddressKey(site, email, deps.env ?? process.env);
    if (!key) {
      await deps.log({
        source: "auth",
        level: "error",
        event: "signup_owner_notice_no_key",
        message: "Owner notice not sent: AUTH_SECRET is unset (no address key)",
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
      await deps.log({
        source: "auth",
        event: "signup_owner_notice_capped",
        message: "Owner notice not sent: one already sent today",
        userId,
      });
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
