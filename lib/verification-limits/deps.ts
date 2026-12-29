// Production wiring of the neutral sign-up: the sign-up action, POST
// /api/auth/verify-code and POST /api/auth/resend-code. Tests reuse it and
// replace only the senders, the session start, the alert and the logger.
import bcrypt from "bcryptjs";
import { and, eq } from "drizzle-orm";
import { after } from "next/server";

import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import { provisionTenant } from "@/lib/auth/provision-tenant";
import { activateWithSetup, issueSetupToken } from "@/lib/auth/signup-setup";
import { startSignupSession } from "@/lib/auth/signup-session";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { sendSignupAttemptEmail, sendVerificationEmail } from "@/lib/email";
import { logEvent } from "@/lib/logger";
import { TRIAL_PLAN_KEY } from "@/lib/plans";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import type { ResendDeps } from "@/lib/verification-limits/resend";
import type { SetPasswordDeps } from "@/lib/verification-limits/set-password";
import type { SignupDeps } from "@/lib/verification-limits/signup";
import type { VerifyDeps } from "@/lib/verification-limits/verify";
import { createEmailVerification, verifyEmailCode } from "@/lib/verify-code";


// after() throws outside a request scope (scripts, the DB suites): report
// false and the handler runs the work inline.
const defer = (task: () => Promise<void>): boolean => {
  try {
    after(task);
    return true;
  } catch {
    return false;
  }
};

export const resendDeps: ResendDeps = {
  consume: consumeRateLimit,
  site: currentSite,
  findUser: async (email, site) => {
    const [u] = await db
      .select({ id: users.id, emailVerified: users.emailVerified, locale: users.locale })
      .from(users)
      .where(siteEmailMatch(site, email))
      .limit(1);
    return u ?? null;
  },
  createCode: (userId, options) => createEmailVerification(userId, options as Parameters<typeof createEmailVerification>[1]),
  send: sendVerificationEmail,
  log: logEvent,
  defer,
};

export const signupDeps: SignupDeps = {
  consume: consumeRateLimit,
  site: currentSite,
  findUser: async (email, site) => {
    const [u] = await db
      .select({
        id: users.id,
        emailVerified: users.emailVerified,
        passwordHash: users.passwordHash, // read only: "" = no password (Google-only, or not chosen yet)
        locale: users.locale,
      })
      .from(users)
      .where(siteEmailMatch(site, email))
      .limit(1);
    return u ?? null;
  },
  // An UNVERIFIED account with NO password ("" sentinel: credentials
  // authorize never compares against it). The trial gets every feature
  // (TRIAL_PLAN_KEY); its clock, config and the signup alert restart at
  // verification (lib/auth/signup-setup.ts).
  provision: ({ email, locale, door, site }) =>
    provisionTenant({ email, displayName: "", plan: TRIAL_PLAN_KEY, locale, emailVerified: false, passwordHash: "", door, site }),
  createCode: (userId, options) => createEmailVerification(userId, options as Parameters<typeof createEmailVerification>[1]),
  // The legacy-password wipe of a reused unverified row (only ever an unverified one).
  wipeUnverifiedPassword: async (userId, tx) => {
    const exec = (tx ?? db) as typeof db;
    await exec.update(users).set({ passwordHash: "" }).where(and(eq(users.id, userId), eq(users.emailVerified, false)));
  },
  send: sendVerificationEmail,
  sendOwnerNotice: sendSignupAttemptEmail,
  log: logEvent,
  defer,
};

export const verifyDeps: VerifyDeps = {
  consume: consumeRateLimit,
  site: currentSite,
  findUser: async (email, site) => {
    const [u] = await db
      .select({ id: users.id, emailVerified: users.emailVerified })
      .from(users)
      .where(siteEmailMatch(site, email))
      .limit(1);
    return u ?? null;
  },
  verifyCode: (userId, code) =>
    verifyEmailCode(userId, code, async (task) => {
      if (!defer(task)) await task();
    }),
  issueSetup: issueSetupToken,
  log: logEvent,
  defer,
};

export const setPasswordDeps: SetPasswordDeps = {
  consume: consumeRateLimit,
  site: currentSite,
  hashPassword: (password) => bcrypt.hash(password, 12),
  activate: (setup, site, passwordHash, timeZone) => activateWithSetup(setup, site, passwordHash, process.env, { timeZone }),
  startSession: async (userId, site) => {
    // Lazy: auth.ts (Auth.js) loads only when a setup is right.
    const { signIn } = await import("@/auth");
    return startSignupSession(userId, site, (provider, options) => signIn(provider, options));
  },
  log: logEvent,
};
