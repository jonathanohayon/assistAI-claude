// V8: the server side of "/compte/parametres" (the account's own settings).
// SERVER ONLY.
//
// What the page reads, on the server, for the SESSION's account only (the
// same facts GET /api/dashboard/me returns, read here directly so the page
// makes no request from the browser):
//   email        read-only: no e-mail-change flow exists on the server;
//   displayName  shown only when set (users.display_name, "" by default);
//   hasPassword  a boolean computed in SQL (password_hash <> ''): the hash
//                never leaves the database. false = a Google-only account,
//                which POST /api/dashboard/set-password does not ask for a
//                current password, so the page shows NO form for it (VP).
// Auth: no vox session → the vox sign-in page (requireVoxAccount); a session
// whose account is gone (or not on this site) → the same.
import { redirect } from "next/navigation";

import type { VoxLocale } from "@/components/vox/locales";
import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";

import { requireVoxAccount } from "./account-source";

export type VoxProfile = {
  email: string;
  displayName: string;
  hasPassword: boolean;
  /** F4: users.time_zone as stored (null / omitted = none: the vox default applies). */
  timeZone?: string | null;
  /** VP 06/12: an admin account; the delete route refuses admins (403), so the page shows no delete block. Omitted = false. */
  isAdmin?: boolean;
  /** The end of the paid subscription while it is still ahead (lib/paid-time-left.ts), an ISO instant. Omitted = none. */
  paidUntil?: string | null;
};

export type VoxSettingsDeps = {
  /** The signed-in user's id on THIS site, or null. */
  userId: () => Promise<string | null>;
  /** The account's profile (explicit pick, no secret column), or null when it is gone. */
  loadProfile: (userId: string) => Promise<VoxProfile | null>;
};

/** The real dependencies, loaded on first use (tests inject their own). */
export async function defaultVoxSettingsDeps(): Promise<VoxSettingsDeps> {
  const [{ auth }, { db }, { users }, { eq, sql }, { paidTimeLeft }] = await Promise.all([
    import("@/auth"),
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("drizzle-orm"),
    import("@/lib/paid-time-left"),
  ]);
  return {
    userId: async () => (await auth())?.user?.id ?? null,
    loadProfile: async (userId) => {
      // By id only, like GET /api/dashboard/me: the session's id is already
      // an account of THIS site (lib/auth/session-jwt.ts reads `id AND
      // site` on every request; account-lookup.ts is the site reader).
      const [u] = await db
        .select({
          email: users.email,
          displayName: users.displayName,
          hasPassword: sql<boolean>`${users.passwordHash} <> ''`,
          timeZone: users.timeZone,
          role: users.role,
          subscriptionStatus: users.subscriptionStatus,
          paidUntil: users.paidUntil,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      return u ? { email: u.email, displayName: u.displayName, hasPassword: u.hasPassword === true, timeZone: u.timeZone ?? null, isAdmin: u.role === "admin", paidUntil: paidTimeLeft(u, new Date())?.toISOString() ?? null } : null;
    },
  };
}

/** Session → its id and profile. A vanished account: back to sign-in. */
export async function loadVoxSettings(locale: VoxLocale, deps: VoxSettingsDeps): Promise<{ accountId: string; profile: VoxProfile }> {
  const userId = await requireVoxAccount(locale, deps);
  const profile = await deps.loadProfile(userId);
  if (!profile) redirect(SIGN_IN_PATH.vox(locale));
  return { accountId: userId, profile };
}
