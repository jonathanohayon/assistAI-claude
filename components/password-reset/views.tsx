// The two pages of reception's password reset, as views over the locale (no
// request read here: the routes resolve the locale, the views render it).
//   - ForgotPasswordView: /<locale>/forgot-password (FORGOT_PASSWORD_PATH);
//   - ResetPasswordView:  RESET_PASSWORD_PATH.reception, no locale prefix (the
//     e-mail link), the locale from the NEXT_LOCALE cookie / Accept-Language.
// Server-safe (useTranslations works in Server Components); the forms are the
// client parts. Neither page loads anything from a third party.
import type { Metadata } from "next";
import { createTranslator, useTranslations } from "next-intl";

import { FORGOT_PASSWORD_PATH, SIGN_IN_PATH } from "@/lib/auth/sign-in-path";

import { AuthCard } from "./AuthCard";
import { ForgotPasswordForm } from "./ForgotPasswordForm";
import { ResetPasswordForm } from "./ResetPasswordForm";

/** The PasswordReset messages a page ships to the browser (nothing else). */
export const PASSWORD_RESET_NAMESPACES = ["PasswordReset"] as const;

/** The page's <title> and robots: never indexed. */
export function passwordResetMetadata(
  locale: string,
  messages: Record<string, unknown>,
  page: "forgot" | "reset",
): Metadata {
  const t = createTranslator({ locale, messages, namespace: "PasswordReset" } as Parameters<typeof createTranslator>[0]) as (key: string) => string;
  return { title: t(`${page}.metaTitle`), robots: { index: false, follow: false } };
}

export function ForgotPasswordView({ locale, minutes }: { locale: string; minutes: number }) {
  const t = useTranslations("PasswordReset.forgot");
  return (
    <AuthCard homeHref={`/${locale}`} title={t("title")} lede={t("lede", { minutes })}>
      <ForgotPasswordForm minutes={minutes} signInHref={SIGN_IN_PATH.reception(locale)} />
    </AuthCard>
  );
}

/**
 * `path`: lib/password-reset/policy.ts RESET_PASSWORD_PATH.reception (the page's own public path).
 * `messages`: the locale's catalogue, read by the route. This route has NO locale segment, so a
 * server-side useTranslations() would read next-intl's request config and fall back to fr (a he
 * visitor got a French heading over a Hebrew form): the view translates with the locale it is given.
 */
export function ResetPasswordView({ locale, path, messages }: { locale: string; path: string; messages: Record<string, unknown> }) {
  const t = createTranslator({ locale, messages, namespace: "PasswordReset.reset" } as Parameters<typeof createTranslator>[0]) as (key: string) => string;
  return (
    <AuthCard homeHref={`/${locale}`} title={t("title")} lede={t("lede")}>
      <ResetPasswordForm
        path={path}
        signInHref={SIGN_IN_PATH.reception(locale)}
        forgotHref={FORGOT_PASSWORD_PATH.reception(locale)}
      />
    </AuthCard>
  );
}
