"use client";

// The verified gate's client backstop, mounted once per signed-in tree (the
// reception dashboard layout, onboarding, the vox customer space layout): a
// same-origin /api/ answer 403 { error: "email_unverified" } sends the
// browser to the verification page. Site, locale and e-mail come from the
// server as props; nothing here reads the env. Renders nothing.
import { useEffect } from "react";

import { verifyEmailHref } from "@/lib/email-unverified-client";
import { mountEmailUnverifiedRedirect } from "@/lib/email-unverified-guard";

export function EmailUnverifiedGuard({
  site,
  locale,
  email,
}: {
  site: "reception" | "vox";
  locale: string;
  email?: string | null;
}) {
  useEffect(
    () => mountEmailUnverifiedRedirect(window, verifyEmailHref({ site, locale, email })),
    [site, locale, email],
  );
  return null;
}
