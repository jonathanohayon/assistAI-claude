// V4: the vox sign-in / sign-up / sign-out actions, over injected I/O so the
// unit suite drives every branch (auth-actions.ts wires the real ones).
// SERVER ONLY.
//
// Per-site accounts: every step runs within the request's site, and these
// actions refuse to run anywhere but on the vox site, so a vox form never
// signs anyone in on another site's account (lib/auth/credentials-authorize.ts
// looks the address up on currentSite() only).
//
// Redirects are vox PATHS (relative), never an Auth.js URL: Auth.js is called
// with redirect: false, so the browser lands on the page it was on's origin.
import { AUTH_UNAVAILABLE, safeVoxCallback, SIGNUP_UNAVAILABLE, type VoxSignInState, type VoxSignUpState } from "@/components/vox/auth-state";
import { isAuthUnavailable } from "@/lib/auth/site-auth";
import { isSignInRateLimited, SIGN_IN_RATE_LIMITED_CODE } from "@/lib/auth/sign-in-limit";
import { isVoxLocale, type VoxLocale } from "@/components/vox/locales";
import { voxHref } from "@/components/vox/routes";
import { checkInboxPath, signupLandsOnInbox } from "@/lib/auth/check-inbox";
import type { Site } from "@/lib/sites";
import type { SignupOutcome } from "@/lib/verification-limits/signup";

export type VoxAuthDeps = {
  site(): Promise<Site>;
  /** Auth.js credentials sign-in, redirect: false. Throws an AuthError on a refusal. */
  signIn(email: string, password: string): Promise<unknown>;
  /** The error's Auth.js type when it is an AuthError, else null (rethrown). */
  authErrorType(e: unknown): string | null;
  redirect(path: string): never;
};

// Neutral sign-up (VP): the sign-up signs NOBODY in, so it needs no Auth.js.
export type VoxSignUpDeps = Pick<VoxAuthDeps, "site" | "redirect"> & {
  /** Neutral sign-up (VP): the e-mail only; the password is chosen after the code. */
  signup(input: { email: unknown; locale: string; ip: string }): Promise<SignupOutcome>;
  ip(): Promise<string>;
};

/** A bound locale comes back from the browser: anything but fr / en is fr. */
export function voxLocaleOf(raw: unknown): VoxLocale {
  return typeof raw === "string" && isVoxLocale(raw) ? raw : "fr";
}

const emailOf = (fd: FormData) => String(fd.get("email") ?? "").trim().toLowerCase();

/**
 * A server refusal in the { ok: false, error: "<code>" } shape (returned or
 * thrown), whatever wraps it; null otherwise. Read defensively: the exact
 * carrier of "auth_unavailable" is the server's.
 */

/** Did Auth.js answer with an error URL instead of throwing (redirect: false)? */
const isErrorUrl = (r: unknown) => typeof r === "string" && /[?&]error=/.test(r);
const isRateLimitedUrl = (r: unknown) =>
  typeof r === "string" && new URLSearchParams(r.split("?")[1] ?? "").get("code") === SIGN_IN_RATE_LIMITED_CODE;

export async function voxSignIn(rawLocale: unknown, fd: FormData, deps: VoxAuthDeps): Promise<VoxSignInState> {
  const locale = voxLocaleOf(rawLocale);
  const email = emailOf(fd);
  const password = String(fd.get("password") ?? "");
  if ((await deps.site()) !== "vox") return { error: "generic", email };
  if (!email || !password) return { error: "missing", email };
  try {
    const r = await deps.signIn(email, password);
    if (isAuthUnavailable(r)) return { error: AUTH_UNAVAILABLE, email };
    if (isErrorUrl(r)) return { error: isRateLimitedUrl(r) ? "rate_limited" : "credentials", email };
  } catch (e) {
    if (isAuthUnavailable(e)) return { error: AUTH_UNAVAILABLE, email };
    // Guess limit reached or limiter unavailable (lib/auth/sign-in-limit.ts):
    // one neutral "try again in a few minutes", the same for every address.
    if (isSignInRateLimited(e)) return { error: "rate_limited", email };
    const type = deps.authErrorType(e);
    if (type === null) throw e;
    // CredentialsSignin (and any other refusal of the credentials) is ONE
    // sentence: the same for an unknown address, a wrong password, a
    // Google-only account or another site's account.
    return { error: type === "CredentialsSignin" ? "credentials" : "generic", email };
  }
  // The page's callbackUrl, re-checked here (it came back from the browser).
  return deps.redirect(safeVoxCallback(fd.get("callbackUrl"), voxHref(locale, "agents")));
}

/**
 * Neutral sign-up (VP): a new address and one that already has an account
 * (password or Google) get the SAME answer, a redirect to the check-inbox
 * page with the address the visitor TYPED, and no session. Only errors that
 * never looked the address up stay on the form (invalid input, the per-IP
 * cap, sign-ups closed: signup_unavailable / auth_unavailable).
 */
export async function voxSignUp(rawLocale: unknown, fd: FormData, deps: VoxSignUpDeps): Promise<VoxSignUpState> {
  const locale = voxLocaleOf(rawLocale);
  const email = emailOf(fd);
  if ((await deps.site()) !== "vox") return { error: "generic", email };
  const outcome = await deps.signup({ email: fd.get("email"), locale, ip: await deps.ip() });
  if (signupLandsOnInbox(outcome)) return deps.redirect(checkInboxPath("vox", locale, email));
  // A string, so the codes type-check whatever SignupError lists.
  const e: string = outcome.ok ? "generic" : outcome.error;
  if (e === SIGNUP_UNAVAILABLE || e === AUTH_UNAVAILABLE) return { error: e, email };
  return { error: e === "invalid" || e === "rate_limited" ? e : "generic", email };
}

export async function voxSignOut(rawLocale: unknown, deps: { signOut(): Promise<unknown>; redirect(path: string): never }): Promise<never> {
  const locale = voxLocaleOf(rawLocale);
  await deps.signOut();
  return deps.redirect(voxHref(locale, "home"));
}
