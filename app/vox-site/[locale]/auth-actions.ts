"use server";

// V4: the vox account server actions (sign-in, sign-up, sign-out), the real
// wiring of auth-core.ts. Each is bound to the page's locale; the locale is
// re-validated (it travels through the browser).
import { AuthError } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { signIn, signOut } from "@/auth";
import type { VoxSignInState, VoxSignUpState } from "@/components/vox/auth-state";
import { clientIp } from "@/lib/rate-limit";
import { currentSite } from "@/lib/site-from-headers";
import { signupDeps } from "@/lib/verification-limits/deps";
import { signupWithEmail } from "@/lib/verification-limits/signup";

import { voxSignIn, voxSignOut, voxSignUp, type VoxAuthDeps } from "./auth-core";

const authDeps: VoxAuthDeps = {
  site: currentSite,
  signIn: (email, password) => signIn("credentials", { email, password, redirect: false }),
  authErrorType: (e) => (e instanceof AuthError ? e.type : null),
  redirect,
};

export async function voxSignInAction(locale: string, _state: VoxSignInState, formData: FormData): Promise<VoxSignInState> {
  return voxSignIn(locale, formData, authDeps);
}

export async function voxSignUpAction(locale: string, _state: VoxSignUpState, formData: FormData): Promise<VoxSignUpState> {
  return voxSignUp(locale, formData, {
    site: currentSite,
    redirect,
    // No door on vox: the account's site is its product (lib/auth/provision-tenant.ts).
    // SEAM(tamaraVlad): signupWithEmail still reads a password today; the
    // agreed API takes { email } only. Drop this `password` key with his BE.
    signup: (input) => signupWithEmail({ ...input, password: undefined }, signupDeps),
    // lib/rate-limit.ts clientIp, the reception sign-up's per-IP cap key.
    ip: async () => clientIp(await headers()),
  });
}

export async function voxSignOutAction(locale: string): Promise<void> {
  await voxSignOut(locale, { signOut: () => signOut({ redirect: false }), redirect });
}
