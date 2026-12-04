// Neutral sign-up (VP): sign-up never says whether an address has an account.
// After an e-mail sign-up NOBODY is signed in, and every address (new,
// existing, Google-created) lands on the SAME "check your inbox" page with
// the SAME redirect: that site's code page, the typed address in ?email=.
// That page works without a session (lib/auth/signup-code-client.ts): the
// code, then the password (lib/auth/signup-flow.ts); only the password step's
// answer signs the visitor in.
//
//   reception (and leads, which uses reception's pages): /<locale>/verify-email
//   vox: /<fr|en>/verification
//
// SERVER side (the reset path's module reads node:crypto). The pages pass the
// links and the code shape to their client forms as props.
import { voxHref } from "@/components/vox/routes";
import { SIGN_IN_PATH, voxSignInLocale } from "@/lib/auth/sign-in-path";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";
import { RESET_PASSWORD_PATH } from "@/lib/password-reset/policy";
import type { Site } from "@/lib/sites";
import { CODE_LENGTH, CODE_TTL_MINUTES } from "@/lib/verify-code";

/** The sign-up code as the pages show it: its digits and its validity (lib/verify-code.ts). */
export const SIGNUP_CODE = { digits: CODE_LENGTH, minutes: CODE_TTL_MINUTES } as const;

// SEAM(tamaraVlad): the validity, in minutes, of the step-2 token `setup`
// (POST /api/auth/verify-code → POST /api/auth/set-password). His
// SETUP_TTL_MINUTES export is not on the branch yet: replace this constant by
// an import of it (the pages show it: « Vous avez {minutes} minutes … »).
// TODO(tamaraVlad): import { SETUP_TTL_MINUTES } from "<his module>".
export const SETUP_TTL_MINUTES_SEAM = 15;

/** The longest address the page accepts from the query (RFC 5321 path limit). */
const MAX_EMAIL = 254;

/** ?email= → the pre-filled address: one string, trimmed, bounded; anything else is "". */
export function emailFromQuery(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const email = raw.trim();
  return email.length > 0 && email.length <= MAX_EMAIL ? email : "";
}

/** The check-inbox (code) page for `site` in `locale`, the address in ?email= (empty: none). */
export function checkInboxPath(site: Site, locale: string, email: string): string {
  const base = site === "vox" ? voxHref(voxSignInLocale(locale), "verify") : `/${locale}/verify-email`;
  return email ? `${base}?email=${encodeURIComponent(email)}` : base;
}

/**
 * The two links the check-inbox page always shows: « Vous avez déjà un
 * compte ? Se connecter » and « Mot de passe oublié ? », on the site's own
 * paths. Sign-in: SIGN_IN_PATH. Forgotten password: vox's request page (the
 * one its sign-in page links; RESET_PASSWORD_PATH.vox is the e-mail link's
 * token page, a dead end without #token); reception and leads:
 * RESET_PASSWORD_PATH.reception.
 */
export function checkInboxLinks(site: Site, locale: string): { signIn: string; forgot: string } {
  if (site === "vox") {
    const l = voxSignInLocale(locale);
    return { signIn: SIGN_IN_PATH.vox(l), forgot: voxHref(l, "forgot") };
  }
  // TODO(reception forgot-password page): RESET_PASSWORD_PATH.reception has
  // no page on reception yet; this link lands there once it exists.
  return { signIn: SIGN_IN_PATH.reception(locale), forgot: RESET_PASSWORD_PATH.reception };
}

/**
 * Does this sign-up outcome land on the check-inbox page? Yes for a created
 * account AND for an address that already has one (password or Google): the
 * visitor cannot tell them apart. Only errors that never looked the address
 * up (invalid input, the per-IP cap, a closed site, an unconfigured sender)
 * bounce back to the form.
 *
 * signupWithEmail answers { ok: true, next: "check_inbox", email } for every
 * address it looked up; "exists" / "exists_google" are no longer returned
 * (still read here as strings, harmlessly, for an outcome of an older shape).
 */
export function signupLandsOnInbox(outcome: { ok: boolean; error?: string; next?: string }): boolean {
  if (outcome.ok || outcome.next === "check_inbox") return true;
  const e: string = outcome.error ?? "";
  return e === "exists" || e === "exists_google";
}

/** What a check-inbox page renders: the same for every address and every session state. */
export type CheckInboxProps = {
  /** The pre-filled (editable) address, from ?email=; "" when absent. */
  email: string;
  digits: number;
  minutes: number;
  signInHref: string;
  forgotHref: string;
  /** Step 2: the password's minimum (lib/auth/password-rules.ts) and the token's validity. */
  minPassword: number;
  setupMinutes: number;
};

/** The check-inbox page's props for `site` in `locale` (the page reads no session, no account). */
export function checkInboxPageProps(site: Site, locale: string, rawEmail: unknown): CheckInboxProps {
  const links = checkInboxLinks(site, locale);
  return {
    email: emailFromQuery(rawEmail),
    digits: SIGNUP_CODE.digits,
    minutes: SIGNUP_CODE.minutes,
    signInHref: links.signIn,
    forgotHref: links.forgot,
    minPassword: MIN_PASSWORD_LENGTH,
    setupMinutes: SETUP_TTL_MINUTES_SEAM,
  };
}
