"use client";

// V4: the vox sign-up form. The server action creates the account ON THE VOX
// SITE (lib/verification-limits/signup.ts within currentSite(): users.site =
// 'vox'), signs it in, and sends it to the code check. The password rule is
// the server's (lib/auth/password-rules.ts MIN_PASSWORD_LENGTH), never retyped.
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";

import { AuthNotice } from "./AuthPanel";
import { AUTH_UNAVAILABLE, SIGNUP_UNAVAILABLE, type VoxFormAction, type VoxSignUpState } from "./auth-state";
import { Button } from "./Button";
import { Field, Input } from "./Field";

/** `unavailable`: the page came back from Google with ?notice=signup_unavailable. */
/** `initial`: the form's starting state (the action's answers replace it; tests render a given state). */
export function SignUpForm({
  action,
  unavailable = false,
  initial = {},
}: {
  action: VoxFormAction<VoxSignUpState>;
  unavailable?: boolean;
  initial?: VoxSignUpState;
}) {
  const t = useTranslations("Vox");
  const [state, formAction, pending] = useActionState(action, initial);
  // Sign-ups closed: a calm info line above the form (never the red error
  // style); the form stays, nothing resubmits on its own.
  const stateClosed = state.error === SIGNUP_UNAVAILABLE || state.error === AUTH_UNAVAILABLE;
  const closed = unavailable || stateClosed;
  const error =
    state.error && !stateClosed ? t(`auth.signUp.errors.${state.error}`, { min: MIN_PASSWORD_LENGTH }) : null;
  return (
    <form action={formAction} className="vx-auth__form">
      {closed ? <AuthNotice tone="info">{t("auth.signUp.unavailable")}</AuthNotice> : null}
      {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}
      <Field id="vx-signup-email" label={t("auth.fields.email")}>
        <Input name="email" type="email" autoComplete="email" required defaultValue={state.email ?? ""} />
      </Field>
      <Field id="vx-signup-password" label={t("auth.fields.password")} help={t("auth.fields.passwordHelp", { min: MIN_PASSWORD_LENGTH })}>
        <Input name="password" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} />
      </Field>
      <Button type="submit" className="vx-auth__wide" disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("auth.signUp.pending") : t("auth.signUp.submit")}
      </Button>
    </form>
  );
}
