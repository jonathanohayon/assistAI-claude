import type { Metadata } from "next";
import Link from "next/link";

import { leadsT } from "@/components/leads/i18n";
import { leadsHref } from "@/components/leads/routes";

import { requireLeads } from "../guard";
import { leadsPageMetadata } from "../page-metadata";

// H: the leads sign-in, a TODO page. V4's vox account components
// (components/vox/SignInForm.tsx, AuthPanel, auth-state, and
// app/vox-site/[locale]/auth-core.ts / auth-actions.ts) are vox-specific
// (vx- classes, the "Vox" namespace, VoxLocale, voxHref, a hard-coded "vox"
// site check): they are not forked here. Once made site-neutral, this page
// renders the same form bound to the leads site.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireLeads((await params).locale);
  const t = leadsT(locale);
  return leadsPageMetadata(t("login.title"), t("meta.description"));
}

export default async function LeadsSignIn({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await requireLeads((await params).locale);
  const t = leadsT(locale);
  return (
    <section className="ld-wrap ld-hero">
      <h1 className="ld-h1">{t("login.title")}</h1>
      <p className="ld-lede">{t("login.soon")}</p>
      <Link className="ld-link" href={leadsHref(locale, "home")}>
        {t("login.back")}
      </Link>
    </section>
  );
}
