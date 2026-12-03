"use client";

// V4: the vox sign-up form. The server action creates the account ON THE VOX
// SITE (lib/verification-limits/signup.ts within currentSite(): users.site =
// 'vox'), signs it in, and sends it to the code check. The password rule is
// the server's (lib/auth/password-rules.ts MIN_PASSWORD_LENGTH), never retyped.
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";

import { AuthNotice } from "./AuthPanel";
import { SIGNUP_UNAVAILABLE, type VoxFormAction, type VoxSignUpState } from "./auth-state";
import { Button } from "./Button";
import { Field, Input } from "./Field";

/** `unavailable`: the page came back from Google with ?notice=signup_unavailable. */
export function SignUpForm({ action, unavailable = false }: { action: VoxFormAction<VoxSignUpState>; unavailable?: boolean }) {
  const t = useTranslations("Vox");
  const [state, formAction, pending] = useActionState(action, {});
  // Sign-ups closed: a calm info line above the form (never the red error
  // style); the form stays, nothing resubmits on its own.
  const closed = unavailable || state.error === SIGNUP_UNAVAILABLE;
  const error =
    state.error && state.error !== SIGNUP_UNAVAILABLE ? t(`auth.signUp.errors.${state.error}`, { min: MIN_PASSWORD_LENGTH }) : null;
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
