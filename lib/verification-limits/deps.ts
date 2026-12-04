// Production wiring of the neutral sign-up: the sign-up action, POST
// /api/auth/verify-code and POST /api/auth/resend-code. Tests reuse it and
// replace only the senders, the session start, the alert and the logger.
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import { after } from "next/server";

import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import { provisionTenant } from "@/lib/auth/provision-tenant";
import { startSignupSession } from "@/lib/auth/signup-session";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { sendSignupAttemptEmail, sendVerificationEmail } from "@/lib/email";
import { logEvent } from "@/lib/logger";
import { TRIAL_PLAN_KEY } from "@/lib/plans";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import { fullyDeleteUser } from "@/lib/release-user";
import type { ResendDeps } from "@/lib/verification-limits/resend";
import type { SignupDeps } from "@/lib/verification-limits/signup";
import type { VerifyDeps } from "@/lib/verification-limits/verify";
import { burnCodeCompare, CODE_TTL_MINUTES, createEmailVerification, verifyEmailCode } from "@/lib/verify-code";

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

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

/**
 * Does the account own anything that costs or matters? A phone number, a
 * connector, a PAID order, a call. Such an unverified account is never
 * deleted by a sign-up (lib/verification-limits/signup.ts).
 */
export async function accountOwnsSomething(userId: string): Promise<boolean> {
  const [row] = rowsOf(
    (await db.execute(sql`
      SELECT (
        EXISTS (SELECT 1 FROM phone_numbers WHERE user_id = ${userId})
        OR EXISTS (SELECT 1 FROM connectors WHERE user_id = ${userId})
        OR EXISTS (SELECT 1 FROM payment_orders WHERE user_id = ${userId} AND status = 'paid')
        OR EXISTS (SELECT 1 FROM calls WHERE user_id = ${userId})
      ) AS owns
    `)) as Rows,
  ) as { owns: boolean }[];
  return row?.owns === true;
}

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
  createCode: (userId, options) => createEmailVerification(userId, options),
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
        passwordHash: users.passwordHash, // read only: "" = a Google-only account (the owner notice's wording)
        locale: users.locale,
        // Database clock, so the age does not depend on the process zone.
        olderThanCodeTtl: sql<boolean>`${users.createdAt} < now() - make_interval(mins => ${CODE_TTL_MINUTES})`,
      })
      .from(users)
      .where(siteEmailMatch(site, email))
      .limit(1);
    return u ? { ...u, olderThanCodeTtl: u.olderThanCodeTtl === true } : null;
  },
  hashPassword: (password) => bcrypt.hash(password, 12),
  // emailVerified=false: the code page verifies it. The trial gets every
  // feature (TRIAL_PLAN_KEY); the display name is collected at onboarding.
  provision: ({ email, locale, passwordHash, door, site }) =>
    provisionTenant({ email, displayName: "", plan: TRIAL_PLAN_KEY, locale, emailVerified: false, passwordHash, door, site }),
  ownsSomething: accountOwnsSomething,
  deleteUser: async (userId) => {
    await fullyDeleteUser(userId);
  },
  createCode: (userId, options) => createEmailVerification(userId, options),
  send: sendVerificationEmail,
  sendOwnerNotice: sendSignupAttemptEmail,
  alert: async (args) => {
    // Lazy: lib/alerts.ts loads the senders only when an alert fires.
    const { alertAdmins } = await import("@/lib/alerts");
    return alertAdmins(args);
  },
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
  verifyCode: verifyEmailCode,
  burnCompare: burnCodeCompare,
  startSession: async (userId, site) => {
    // Lazy: auth.ts (Auth.js) loads only when a code is right.
    const { signIn } = await import("@/auth");
    return startSignupSession(userId, site, (provider, options) => signIn(provider, options));
  },
  log: logEvent,
};
