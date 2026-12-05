"use client";

// The client side of the Vox namespace. A client module, so "next-intl"
// resolves to the plain provider: it reads nothing from the request config
// (i18n/request.ts belongs to today's site).
//
// F4: `timeZone` is the ACCOUNT's display zone, resolved on the server (the
// vox root layout: app/vox-site/[locale]/display-zone.ts) and passed down;
// this file names no zone. A nested provider (MessagesScope) omits it and
// inherits the enclosing one (use-intl: `timeZone || prevContext.timeZone`).
import { NextIntlClientProvider } from "next-intl";

import type { VoxClientMessages } from "./client-messages";
import type { VoxLocale } from "./locales";

export function VoxIntlProvider({
  locale,
  messages,
  timeZone,
  children,
}: {
  locale: VoxLocale;
  /** One scope's namespaces (client-messages.ts); the full catalogue in tests only. */
  messages: VoxClientMessages;
  /** The account's display zone (IANA), from the server. Omitted = the enclosing provider's. */
  timeZone?: string;
  children: React.ReactNode;
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={timeZone}>
      {children}
    </NextIntlClientProvider>
  );
}
