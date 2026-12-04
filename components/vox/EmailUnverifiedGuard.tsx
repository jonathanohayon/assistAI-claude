"use client";

// The vox twin of components/EmailUnverifiedGuard (the vox tree imports
// nothing from today's components/, see scripts/tests/lib/vox-import-guard).
// Same logic, all of it in lib/: #537's client backstop, an API 403
// email_unverified sends the browser to /<locale>/verification. Mounted by the
// customer space layout (app/vox-site/[locale]/compte/layout.tsx) only.
// Renders nothing, so it has no class.
import { useEffect } from "react";

import { verifyEmailHref } from "@/lib/email-unverified-client";
import { mountEmailUnverifiedRedirect } from "@/lib/email-unverified-guard";

export function EmailUnverifiedGuard({ site, locale, email }: { site: "vox"; locale: string; email?: string | null }) {
  useEffect(
    () => mountEmailUnverifiedRedirect(window, verifyEmailHref({ site, locale, email })),
    [site, locale, email],
  );
  return null;
}
