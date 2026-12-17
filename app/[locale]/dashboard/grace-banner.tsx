import NextLink from "next/link";

import type { GraceAction } from "@/lib/grace-banner";

// The grace banner (VP 18/12): an expired PAID subscription whose assistant still answers incoming calls
// until {date}. Presentational: the layout resolves the sentence (graceEndsLabel, the account's zone) and
// the action (graceAction: renew online when this account may pay, else the support contact, else none),
// its href already localized (/<locale>/dashboard/billing).
export function GraceBanner({ text, action, renewLabel, contactLabel }: { text: string; action: GraceAction; renewLabel: string; contactLabel: string }) {
  return (
    <div className="relative z-10 mx-auto w-full max-w-5xl px-6 pt-4 text-amber-700">
      <div role="status" data-grace-banner className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs sm:text-sm">
        <span>{text}</span>
        {action?.kind === "renew" ? (
          <NextLink href={action.href} data-grace-action="renew" className="font-semibold underline underline-offset-2">
            {renewLabel}
          </NextLink>
        ) : action?.kind === "contact" ? (
          <a href={action.href} target="_blank" rel="noopener noreferrer" data-grace-action="contact" className="font-semibold underline underline-offset-2">
            {contactLabel}
          </a>
        ) : null}
      </div>
    </div>
  );
}
