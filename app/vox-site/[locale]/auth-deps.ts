// V4: the real dependencies of the vox account pages (auth-render.tsx).
// SERVER ONLY. Loaded on first use, like compte/account-source.ts.
import { perHostAuth } from "@/lib/auth/site-auth";

import type { VoxAuthPageDeps } from "./auth-render";
import { voxSessionUserId } from "./session-source";

export async function defaultVoxAuthPageDeps(): Promise<VoxAuthPageDeps> {
  const [{ voxSignInAction, voxSignUpAction }, { RESET_TOKEN_TTL_MINUTES }] = await Promise.all([
    import("./auth-actions"),
    import("@/lib/password-reset/policy"),
  ]);
  return {
    userId: () => voxSessionUserId(),
    signInAction: (l) => voxSignInAction.bind(null, l),
    signUpAction: (l) => voxSignUpAction.bind(null, l),
    resetLinkMinutes: RESET_TOKEN_TTL_MINUTES,
    // Google only when Auth.js runs per host (its callback on THIS vox host).
    googleOnThisSite: perHostAuth(),
  };
}
