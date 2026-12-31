"use client";

// V4 + neutral sign-up (VP): the vox sign-up form, ONE field (the e-mail).
// The server action signs nobody in and sends every address to the code page
// (/verification); the password is chosen there, AFTER the code
// (lib/auth/signup-flow.ts).
import { useTranslations } from "next-intl";
import { useActionState } from "react";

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
  const error = state.error && !stateClosed ? t(`auth.signUp.errors.${state.error}`) : null;
  return (
    <form action={formAction} className="vx-auth__form">
      {closed ? <AuthNotice tone="info">{t("auth.signUp.unavailable")}</AuthNotice> : null}
      {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}
      <Field id="vx-signup-email" label={t("auth.fields.email")}>
        <Input name="email" type="email" autoComplete="email" required defaultValue={state.email ?? ""} />
      </Field>
      <Button type="submit" className="vx-auth__wide" disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("auth.signUp.pending") : t("auth.signUp.submit")}
      </Button>
    </form>
  );
}
