import { cookies, headers } from "next/headers";

import { routing, type Locale } from "./routing";

// The locale of a reception page that has NO locale prefix (the password-reset
// page: the e-mail link is /reset-password#token=…, served as is, never
// redirected). The same order as the /login alias (app/login/page.tsx):
//   1. the NEXT_LOCALE cookie (set by next-intl on navigation);
//   2. Accept-Language (the first supported tag);
//   3. routing.defaultLocale (fr).

const isLocale = (v: string | null | undefined): v is Locale => !!v && (routing.locales as readonly string[]).includes(v);

/** Pure: the locale for a cookie value and an Accept-Language header. */
export function pickRequestLocale(cookieLocale: string | null | undefined, acceptLanguage: string | null | undefined): Locale {
  if (isLocale(cookieLocale)) return cookieLocale;
  for (const part of (acceptLanguage ?? "").split(",")) {
    const tag = part.split(";")[0]?.trim().split("-")[0]?.toLowerCase();
    if (isLocale(tag)) return tag;
  }
  return routing.defaultLocale;
}

/** The locale of the current request (reads cookies and headers: the page is dynamic). */
export async function requestLocale(): Promise<Locale> {
  const cookieLocale = (await cookies()).get("NEXT_LOCALE")?.value;
  return pickRequestLocale(cookieLocale, (await headers()).get("accept-language"));
}
