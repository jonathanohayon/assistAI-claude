"use client";

import { useTranslations } from "next-intl";

import { supportHref } from "@/components/marketing/SupportFab";

/**
 * The trial banner's button while the plan checkout is closed: the WhatsApp
 * support link, labelled like the other closed-checkout screens (gate and
 * billing page). A client component because supportHref lives in a client
 * module; the server layout only decides whether to render it.
 */
export function TrialSupportLink({ className }: { className?: string }) {
  const tSupport = useTranslations("Support");
  return (
    <a
      href={supportHref(tSupport("waGreeting"))}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {tSupport("waLabel")}
    </a>
  );
}
