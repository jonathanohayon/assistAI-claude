// Production wiring of the resend-verification and verify-email handlers and
// the signup action. Tests reuse it and replace only the sender (and the logger).
import bcrypt from "bcryptjs";
import { after } from "next/server";

import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import { provisionTenant } from "@/lib/auth/provision-tenant";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { sendVerificationEmail } from "@/lib/email";
import { logEvent } from "@/lib/logger";
import { TRIAL_PLAN_KEY } from "@/lib/plans";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import type { ResendDeps } from "@/lib/verification-limits/resend";
import type { SignupDeps } from "@/lib/verification-limits/signup";
import type { VerifyDeps } from "@/lib/verification-limits/verify";
import { burnCodeCompare, createEmailVerification, matchesLatestCode, verifyEmailCode } from "@/lib/verify-code";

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
  createCode: (userId) => createEmailVerification(userId),
  send: sendVerificationEmail,
  log: logEvent,
  // after() throws outside a request scope (scripts, the DB suite): report
  // false and the handler runs the delivery inline.
  defer: (task) => {
    try {
      after(task);
      return true;
    } catch {
      return false;
    }
  },
};

export const signupDeps: SignupDeps = {
  consume: consumeRateLimit,
  site: currentSite,
  findUser: async (email, site) => {
    const [u] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(siteEmailMatch(site, email))
      .limit(1);
    return u ?? null;
  },
  hashPassword: (password) => bcrypt.hash(password, 12),
  // emailVerified=false → the /verify-email gate. The trial gets every feature
  // (TRIAL_PLAN_KEY); the display name is collected at onboarding.
  provision: ({ email, locale, passwordHash, door, site }) =>
    provisionTenant({ email, displayName: "", plan: TRIAL_PLAN_KEY, locale, emailVerified: false, passwordHash, door, site }),
  createCode: (userId) => createEmailVerification(userId, { skipCooldown: true }),
  send: sendVerificationEmail,
  log: logEvent,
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
  verifyCode: verifyEmailCode,
  matchesLatestCode,
  burnCompare: burnCodeCompare,
  log: logEvent,
};
