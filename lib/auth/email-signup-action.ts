// The e-mail sign-up server action (app/[locale]/signup/page.tsx),
// with its I/O injected so every redirect it can take is unit-tested.
// The door (lib/door.ts) comes from the form's hidden "door" field, is parsed
// server-side, stored at account creation, and kept on every bounce back to
// the sign-up page so a retry still signs up through the same door.
//
// Neutral sign-up (VP): the action signs NOBODY in. A new address and one
// that already has an account (password or Google) take the SAME redirect to
// the check-inbox page (lib/auth/check-inbox.ts), with no session cookie.

import { checkInboxPath, signupLandsOnInbox } from "@/lib/auth/check-inbox";
import { parseDoor, withDoor } from "@/lib/door";
import type { Door } from "@/lib/door-values";
import type { SignupError, SignupOutcome } from "@/lib/verification-limits/signup";
import { normaliseEmail } from "@/lib/verification-limits/policy";

/** /<locale>/signup?error=<code>, plus &door=<door> unless it is "reception". */
export function signupErrorPath(locale: string, error: SignupError, door: Door): string {
  return withDoor(`/${locale}/signup?error=${error}`, door);
}

export interface EmailSignupActionDeps {
  /** Neutral sign-up (VP): the e-mail only; the password is chosen after the code. */
  signup(input: { email: unknown; locale: string; ip: string; door: Door }): Promise<SignupOutcome>;
  redirect(url: string): never;
}

export async function emailSignupAction(
  formData: FormData,
  ctx: { locale: string; ip: string },
  deps: EmailSignupActionDeps,
): Promise<void> {
  const door = parseDoor(formData.get("door"));
  const outcome = await deps.signup({
    email: formData.get("email"),
    locale: ctx.locale,
    ip: ctx.ip,
    door,
  });
  // SITE11: a moved door → that site's sign-up, no account here.
  if (!outcome.ok && outcome.error === "door_moved") return deps.redirect(outcome.redirect);
  // Errors that never looked the address up bounce back to the form.
  if (!outcome.ok && !signupLandsOnInbox(outcome)) return deps.redirect(signupErrorPath(ctx.locale, outcome.error, door));
  // Every other outcome: the check-inbox page, with the address the visitor
  // TYPED (normalised), never one read from an account, so the redirect is
  // the same string whatever the database holds.
  return deps.redirect(checkInboxPath("reception", ctx.locale, normaliseEmail(formData.get("email"))));
}
