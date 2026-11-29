"use client";

// The client side of the Vox namespace. A client module, so "next-intl"
// resolves to the plain provider: it reads nothing from the request config
// (i18n/request.ts belongs to today's site).
import { NextIntlClientProvider } from "next-intl";

import type { VoxMessages } from "./i18n";
import type { VoxLocale } from "./locales";

export function VoxIntlProvider({
  locale,
  messages,
  children,
}: {
  locale: VoxLocale;
  messages: VoxMessages;
  children: React.ReactNode;
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Europe/Paris">
      {children}
    </NextIntlClientProvider>
  );
}
