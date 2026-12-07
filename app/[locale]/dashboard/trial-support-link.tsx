"use client";

import { useTranslations } from "next-intl";

/**
 * The trial banner's button while the plan checkout is closed: the WhatsApp
 * support link, labelled like the other closed-checkout screens (gate and
 * billing page). `href` is built on the server by the layout
 * (lib/support-contact.ts); null → no button.
 */
export function TrialSupportLink({ className, href }: { className?: string; href: string | null }) {
  const tSupport = useTranslations("Support");
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {tSupport("waLabel")}
    </a>
  );
}
