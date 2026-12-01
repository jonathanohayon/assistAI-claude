"use client";

// V4: "Mot de passe oublié". POST /api/auth/password-reset/request answers
// the same 200 whether or not the address has an account (SITE7), so the
// page ALWAYS says "Si un compte existe pour cette adresse, un lien vous a été
// envoyé." and never "unknown address".
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";

import { AuthNotice } from "./AuthPanel";
import { requestReset, type ForgotOutcome } from "./auth-client";
import { Button } from "./Button";
import { Field, Input } from "./Field";
import type { VoxLocale } from "./locales";

export function ForgotPasswordForm({ locale, minutes }: { locale: VoxLocale; minutes: number }) {
  const t = useTranslations("Vox");
  const [outcome, setOutcome] = useState<ForgotOutcome | null>(null);
  const [pending, setPending] = useState(false);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "");
    setPending(true);
    setOutcome(await requestReset(email, { fetch: (u, i) => fetch(u, i) }));
    setPending(false);
  };
  if (outcome === "sent") {
    return (
      <div className="vx-auth__form">
        <AuthNotice tone="info">{t("auth.forgot.sent")}</AuthNotice>
        <p className="vx-note">{t("auth.forgot.sentHelp", { minutes })}</p>
        <p className="vx-auth__line">
          <Link className="vx-lnk" href={SIGN_IN_PATH.vox(locale)}>
            {t("auth.forgot.back")}
          </Link>
        </p>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="vx-auth__form">
      {outcome ? <AuthNotice tone="error">{t(`auth.forgot.errors.${outcome}`)}</AuthNotice> : null}
      <Field id="vx-forgot-email" label={t("auth.fields.email")}>
        <Input name="email" type="email" autoComplete="email" required />
      </Field>
      <Button type="submit" className="vx-auth__wide" disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("auth.forgot.pending") : t("auth.forgot.submit")}
      </Button>
      <p className="vx-auth__line">
        <Link className="vx-lnk" href={SIGN_IN_PATH.vox(locale)}>
          {t("auth.forgot.back")}
        </Link>
      </p>
    </form>
  );
}
