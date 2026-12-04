"use client";

// Reception's "Mot de passe oublié ?" form. POST /api/auth/password-reset/request
// answers the same 200 whether or not the address has an account (SITE7), so
// the page ALWAYS shows ONE neutral sentence after a send, never "unknown
// address". invalid_email is a field error; 429 a calm "try later".
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { requestReset, type ForgotOutcome } from "@/lib/password-reset/client";

import { INPUT_CLASS, LINK_CLASS, Notice, SUBMIT_CLASS } from "./AuthCard";

export function ForgotPasswordForm({ minutes, signInHref }: { minutes: number; signInHref: string }) {
  const t = useTranslations("PasswordReset.forgot");
  const [outcome, setOutcome] = useState<ForgotOutcome | null>(null);
  const [pending, setPending] = useState(false);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setPending(true);
    setOutcome(await requestReset(email, { fetch: (u, i) => fetch(u, i) }));
    setPending(false);
  };

  const back = (
    <p className="text-center text-xs">
      <Link href={signInHref} className={LINK_CLASS}>
        {t("back")}
      </Link>
    </p>
  );

  if (outcome === "sent") {
    return (
      <>
        <Notice tone="info">{t("sent", { minutes })}</Notice>
        {back}
      </>
    );
  }
  const emailError = outcome === "invalid_email";
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {outcome === "rate_limited" ? <Notice tone="calm">{t("rateLimited")}</Notice> : null}
      {outcome === "generic" ? <Notice tone="error">{t("generic")}</Notice> : null}
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-[var(--color-foreground)]">{t("emailLabel")}</span>
        <input
          name="email"
          type="email"
          required
          autoFocus
          autoComplete="email"
          aria-invalid={emailError || undefined}
          aria-describedby={emailError ? "forgot-email-error" : undefined}
          className={INPUT_CLASS}
        />
        {emailError ? (
          <span id="forgot-email-error" className="text-xs text-red-700">
            {t("invalidEmail")}
          </span>
        ) : null}
      </label>
      <button type="submit" className={SUBMIT_CLASS} disabled={pending} aria-busy={pending || undefined}>
        {pending ? t("pending") : t("submit")}
      </button>
      {back}
    </form>
  );
}
