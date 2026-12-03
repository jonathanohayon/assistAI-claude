// V4: the real dependencies of the vox account pages (auth-render.tsx).
// SERVER ONLY. Loaded on first use, like compte/account-source.ts.
import { perHostAuth } from "@/lib/auth/site-auth";
import { MINUTE_MS } from "@/lib/verification-limits/policy";

import type { VoxAuthPageDeps } from "./auth-render";
import { voxSessionUserId } from "./session-source";

export async function defaultVoxAuthPageDeps(): Promise<VoxAuthPageDeps> {
  const [{ voxSignInAction, voxSignUpAction }, { RESET_TOKEN_TTL_MINUTES }, { CODE_LENGTH, CODE_TTL_MS }, { db }, { users }, { userIdOnSite }] =
    await Promise.all([
      import("./auth-actions"),
      import("@/lib/password-reset/policy"),
      import("@/lib/verify-code"),
      import("@/lib/db"),
      import("@/lib/db/schema"),
      import("@/lib/auth/account-lookup"),
    ]);
  return {
    userId: () => voxSessionUserId(),
    signInAction: (l) => voxSignInAction.bind(null, l),
    signUpAction: (l) => voxSignUpAction.bind(null, l),
    // The account of the session, on the vox site only (SITE2).
    readAccount: async (id) => {
      const [u] = await db
        .select({ email: users.email, emailVerified: users.emailVerified })
        .from(users)
        .where(userIdOnSite("vox", id))
        .limit(1);
      return u ? { email: u.email, emailVerified: u.emailVerified === true } : null;
    },
    resetLinkMinutes: RESET_TOKEN_TTL_MINUTES,
    code: { digits: CODE_LENGTH, minutes: Math.round(CODE_TTL_MS / MINUTE_MS) },
    // Google only when Auth.js runs per host (its callback on THIS vox host).
    googleOnThisSite: perHostAuth(),
  };
}
