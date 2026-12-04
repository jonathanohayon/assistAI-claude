import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";

import { RootHtml } from "../_root/root-html";
import { PASSWORD_RESET_NAMESPACES, passwordResetMetadata } from "@/components/password-reset/views";
import { pickNamespaces } from "@/i18n/public-namespaces";
import { resolveRequestLocale } from "@/lib/request-locale";

// Root layout of reception's password-reset page. The e-mail link is
// <site>/<this folder>#token=… with NO locale prefix (lib/password-reset/
// policy.ts RESET_PASSWORD_PATH.reception; leads: the same path on its own
// origin), and the page answers it AS IS (200, never a redirect): the locale
// comes from the NEXT_LOCALE cookie, then Accept-Language, then fr
// (lib/request-locale.ts, the /login alias's order), and sets
// <html lang dir> (he → rtl). Reading the request makes the page dynamic:
// never cached (the proxy also sends Cache-Control: no-store).
export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolveRequestLocale();
  return passwordResetMetadata(locale, await getMessages({ locale }), "reset");
}

export default async function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  const locale = await resolveRequestLocale();
  const messages = pickNamespaces(await getMessages({ locale }), PASSWORD_RESET_NAMESPACES);
  return (
    <RootHtml locale={locale} site="reception">
      <NextIntlClientProvider locale={locale} messages={messages}>
        {children}
      </NextIntlClientProvider>
    </RootHtml>
  );
}
