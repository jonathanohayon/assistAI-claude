"use client";

import { useTranslations } from "next-intl";

import { supportHref } from "@/lib/support-href";

/**
 * The trial banner's button while the plan checkout is closed: the WhatsApp
 * support link, labelled like the other closed-checkout screens (gate and
 * billing page). `phone` is read on the server by the layout
 * (lib/support-whatsapp.ts); null → no button.
 */
export function TrialSupportLink({ className, phone }: { className?: string; phone: string | null }) {
  const tSupport = useTranslations("Support");
  const href = supportHref(tSupport("waGreeting"), phone);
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
