import type { Metadata } from "next";

import { leadsDir } from "@/components/leads/locales";
import { LEADS_MAIN_ID, LeadsHeader, LeadsSkipLink } from "@/components/leads/Shell";

import { requireLeads } from "./guard";

import "../leads.css";

// The leads site's OWN root layout (there is no app/layout.tsx, see
// app/_root/root-html.tsx). It shares nothing with today's site nor with the
// vox site: its own tokens (../leads.css, imported here only), its own copy
// (messages/leads), its own components (components/leads). No web font yet:
// the token sheet uses system stacks until the leads design.

// noindex until launch.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function LeadsRootLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = await requireLeads((await params).locale);
  return (
    <html lang={locale} dir={leadsDir(locale)} data-site="leads">
      <body>
        <LeadsSkipLink locale={locale} />
        <LeadsHeader locale={locale} />
        <main id={LEADS_MAIN_ID}>{children}</main>
      </body>
    </html>
  );
}
