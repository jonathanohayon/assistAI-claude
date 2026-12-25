// SITE7: production wiring of the password-reset handlers. SERVER-ONLY.
// Tests reuse it and replace only the sender (and the logger).
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { after } from "next/server";

import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import { alertActivated, verifyAccountInTx, type Activated } from "@/lib/auth/signup-setup";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { sendPasswordResetEmail } from "@/lib/email";
import { logEvent } from "@/lib/logger";
import type { ResetConfirmDeps } from "@/lib/password-reset/confirm";
import { RESET_TOKEN_TTL_MINUTES } from "@/lib/password-reset/policy";
import type { ResetRequestDeps } from "@/lib/password-reset/request";
import { consumeRateLimit } from "@/lib/rate-limit-db";

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

export const resetRequestDeps: ResetRequestDeps = {
  consume: consumeRateLimit,
  site: currentSite,
  findUser: async (email, site) => {
    const [u] = await db.select({ id: users.id, locale: users.locale }).from(users).where(siteEmailMatch(site, email)).limit(1);
    return u ?? null;
  },
  // One active token per user (partial unique index on user_id WHERE used_at
  // IS NULL): a new request REPLACES the unused one, so the previous link
  // stops working. Expiry from the database clock.
  issueToken: async (userId, tokenHash) => {
    await db.execute(sql`
      INSERT INTO password_resets (user_id, token_hash, expires_at)
      VALUES (${userId}, ${tokenHash}, now() + make_interval(mins => ${RESET_TOKEN_TTL_MINUTES}))
      ON CONFLICT (user_id) WHERE used_at IS NULL
      DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = now()
    `);
  },
  send: sendPasswordResetEmail,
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

export const resetConfirmDeps: ResetConfirmDeps = {
  consume: consumeRateLimit,
  site: currentSite,
  hashPassword: (password) => bcrypt.hash(password, 12),
  // ONE transaction: the claim (unused, unexpired, account on this site), then
  // the password. A concurrent second claim waits on the row lock, re-checks
  // used_at IS NULL, and matches nothing. The link proves the inbox, so an
  // account not verified yet goes through THE verification, as at sign-up
  // (verifyAccountInTx); on a verified one only the password changes. An
  // error writes nothing: the link can be used again.
  claimAndSet: async (tokenHash, site, passwordHash) => {
    let activated: Activated | null = null;
    const userId = await db.transaction(async (tx) => {
      const [claimed] = rowsOf(
        (await tx.execute(sql`
          UPDATE password_resets pr SET used_at = now()
           WHERE pr.token_hash = ${tokenHash}
             AND pr.used_at IS NULL
             AND pr.expires_at > now()
             AND pr.user_id IN (SELECT u.id FROM users u WHERE u.site = ${site})
          RETURNING pr.user_id
        `)) as Rows,
      ) as { user_id: string }[];
      if (!claimed) return null;
      activated = await verifyAccountInTx(tx, claimed.user_id, site, passwordHash);
      if (!activated) await tx.update(users).set({ passwordHash }).where(eq(users.id, claimed.user_id));
      return claimed.user_id;
    });
    const a = activated as Activated | null;
    if (a) await alertActivated(a);
    return userId;
  },
  log: logEvent,
};
