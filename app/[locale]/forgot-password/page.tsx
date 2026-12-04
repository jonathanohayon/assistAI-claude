import type { Metadata } from "next";
import { getMessages, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";

import { ForgotPasswordView, passwordResetMetadata } from "@/components/password-reset/views";
import { routing, type Locale } from "@/i18n/routing";
import { RESET_TOKEN_TTL_MINUTES } from "@/lib/password-reset/policy";

// Reception's "Mot de passe oublié ?" page: /<locale>/forgot-password
// (lib/auth/sign-in-path.ts FORGOT_PASSWORD_PATH, linked from /<locale>/login
// and from the reset page's invalid-link state). It calls SITE7's
// POST /api/auth/password-reset/request from the browser. Leads uses it too.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!routing.locales.includes(locale as Locale)) return {};
  return passwordResetMetadata(locale, await getMessages({ locale }), "forgot");
}

export default async function ForgotPasswordPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!routing.locales.includes(locale as Locale)) notFound();
  setRequestLocale(locale as Locale);
  return <ForgotPasswordView locale={locale} minutes={RESET_TOKEN_TTL_MINUTES} />;
}
