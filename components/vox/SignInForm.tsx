"use client";

// V4: the vox sign-in form. The server action (auth-actions.ts) signs in
// with the vox site's credentials (an account of another site is refused by
// lib/auth/credentials-authorize.ts) and redirects to "Mes agents"; on a
// refusal it hands back ONE sentence, the same whether or not the address
// has an account.
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { AuthNotice } from "./AuthPanel";
import { AUTH_UNAVAILABLE, type VoxFormAction, type VoxSignInNotice, type VoxSignInState } from "./auth-state";
import { Button } from "./Button";
import { Field, Input } from "./Field";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export function SignInForm({
  locale,
  action,
  notice,
  authError = false,
  callbackUrl,
  initial = {},
}: {
  locale: VoxLocale;
  action: VoxFormAction<VoxSignInState>;
  notice: VoxSignInNotice | null;
  /** ?error= was present (any Auth.js code): one neutral sentence, the code never shown. */
  authError?: boolean;
  /** Already checked by safeVoxCallback (and checked again by the action). */
  callbackUrl: string;
  /** The form's starting state (the action's answers replace it; tests render a given state). */
  initial?: VoxSignInState;
}) {
  const t = useTranslations("Vox");
  const [state, formAction, pending] = useActionState(action, initial);
  // Sign-in not open yet (the server's "auth_unavailable"): a calm info line.
  const closed = state.error === AUTH_UNAVAILABLE;
  const error =
    state.error && !closed ? t(`auth.signIn.errors.${state.error}`) : !state.error && authError ? t("auth.signIn.authError") : null;
  return (
    <form action={formAction} className="vx-auth__form">
      {notice && !error ? <AuthNotice tone="info">{t(`auth.signIn.notices.${notice}`)}</AuthNotice> : null}
      {closed ? <AuthNotice tone="info">{t("auth.signIn.unavailable")}</AuthNotice> : null}
      {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <Field id="vx-signin-email" label={t("auth.fields.email")}>
        <Input name="email" type="email" autoComplete="email" required defaultValue={state.email ?? ""} />
      </Field>
      <Field id="vx-signin-password" label={t("auth.fields.password")}>
        <Input name="password" type="password" autoComplete="current-password" required />
      </Field>
      <p className="vx-auth__line">
        <Link className="vx-lnk" href={voxHref(locale, "forgot")}>
          {t("auth.signIn.forgot")}
        </Link>
      </p>
      <Button type="submit" className="vx-auth__wide" disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("auth.signIn.pending") : t("auth.signIn.submit")}
      </Button>
    </form>
  );
}
